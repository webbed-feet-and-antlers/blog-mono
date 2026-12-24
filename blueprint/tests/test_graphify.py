"""GraphifyShim: run Graphify in code-only mode, collapse its symbol graph to files."""

import json
import subprocess
from pathlib import Path

import pytest

from blueprint.snapshot import CodeFileLink
from blueprint.sources.graphify import (
    GraphFormatError, GraphifyError, GraphifyShim, collapse, file_facts, file_links, symbol_graph,
)

FIXTURE = Path(__file__).parent / "fixtures" / "graph.sample.json"

DOMAIN = "app/events/domain.py"
TRACKER = f"{DOMAIN}#Tracker"


def load() -> dict:
    return json.loads(FIXTURE.read_text())


# --- collapse: symbol graph -> file graph ---------------------------------


def test_a_call_between_symbols_in_two_files_becomes_one_call_weighted_file_edge():
    edge = collapse(load()).edges[("app/routes/activity.py", "app/events/domain.py")]
    assert (edge.calls, edge.imports, edge.weight) == (1, 0, 3.0)


def test_imports_between_the_same_two_files_accumulate():
    edge = collapse(load()).edges[("app/routes/__init__.py", "app/schemas.py")]
    assert (edge.calls, edge.imports, edge.weight) == (0, 2, 2.0)


def test_inferred_edges_are_discounted_by_their_confidence_score():
    edge = collapse(load()).edges[("app/routes/activity.py", "app/schemas.py")]
    assert (edge.imports, edge.weight) == (1, 0.85)


def test_external_package_imports_are_recorded_per_file_not_as_file_edges():
    graph = collapse(load())
    assert graph.external_imports == {
        "app/routes/activity.py": {"json"},
        "app/routes/__init__.py": {"@clerk/clerk-react"},
        "frontend/src/components/Auth.tsx": {"@clerk/clerk-react"},
    }
    assert "frontend/package.json" not in graph.files


def test_intra_file_edges_are_dropped():
    graph = collapse(load())
    assert not any(src == dst for src, dst in graph.edges)


def test_contains_edges_count_the_symbols_a_file_declares():
    graph = collapse(load())
    assert graph.symbols == {"app/routes/activity.py": 2, "app/events/domain.py": 1}  # a function inside another counts


def test_excluded_prefixes_drop_their_nodes_and_edges_but_keep_the_rest():
    graph = collapse(load(), exclude=(".agents/",))
    assert not any(f.startswith(".agents/") for f in graph.files)
    assert not any(src.startswith(".agents/") for src, _ in graph.edges)
    assert ("app/routes/__init__.py", "app/schemas.py") in graph.edges


def test_manifests_graphify_reads_as_code_are_not_source_files():
    # Graphify parses JSON with its own grammar and files it under "code".
    graph = collapse(load())
    assert "frontend/package.json" not in graph.files
    assert "frontend/src/components/Auth.tsx" in graph.files


def test_a_graph_without_nodes_is_rejected_with_a_readable_error():
    with pytest.raises(GraphFormatError, match="nodes"):
        collapse({"edges": []})


# --- symbol_graph: what collapse() folds away, kept for the code levels -------


def link(code, src, dst):
    return next(
        link for link in code.links
        if link.src == src and link.dst == dst and not link.external
    )


def test_a_symbol_says_its_file_its_name_its_kind_its_line_and_the_class_it_is_in():
    by_id = {s.id: s for s in symbol_graph(load()).symbols}

    run = by_id[f"{TRACKER}.run"]
    assert (run.file, run.name, run.kind, run.line) == (DOMAIN, "run", "method", 24)
    assert run.owner == TRACKER
    assert (by_id[TRACKER].kind, by_id[TRACKER].owner, by_id[TRACKER].line) == ("class", None, 20)
    assert by_id[f"{DOMAIN}#ActivityEntry"].kind == "class"
    assert by_id["app/routes/activity.py#track_activities"].kind == "function"
    assert by_id["frontend/src/components/Auth.tsx#useAuth"].kind == "function", "TypeScript as well"


def test_the_node_that_stands_for_a_file_is_not_a_symbol():
    code = symbol_graph(load())

    assert sorted(s.name for s in code.symbols if s.file == DOMAIN) == [
        "ActivityEntry", "Tracker", "_flush", "run", "save",
    ]
    assert not any(s.id.startswith("frontend/package.json") for s in code.symbols), "read as code, but not source"


def test_a_function_declared_inside_another_is_named_by_its_path_through_it():
    flush = next(s for s in symbol_graph(load()).symbols if s.name == "_flush")

    assert (flush.id, flush.kind, flush.owner) == (
        f"{TRACKER}.save._flush", "function", f"{TRACKER}.save",
    )


def test_a_call_between_two_functions_of_one_file_is_kept_with_every_line_it_is_made_on():
    calls = link(symbol_graph(load()), f"{TRACKER}.run", f"{TRACKER}.save")

    assert (calls.relation, calls.lines, calls.external, calls.confidence) == ("calls", [27, 29], False, 1.0)


def test_a_function_passed_as_an_argument_is_an_indirect_call_saying_so():
    passed = link(symbol_graph(load()), f"{TRACKER}.save", f"{TRACKER}.save._flush")

    assert (passed.relation, passed.context, passed.lines) == ("indirect_call", "argument", [42])


def test_a_use_that_was_inferred_keeps_its_lower_confidence():
    uses = link(symbol_graph(load()), "app/routes/activity.py#track_activities", "app/schemas.py#ActivityBatchIn")

    assert (uses.relation, uses.confidence, uses.lines) == ("uses", 0.85, [44])


def test_a_class_remembers_the_class_it_extends_and_what_it_is_from_outside_the_tree():
    code = symbol_graph(load())
    base = next(
        link for link in code.links
        if link.src == TRACKER and link.relation == "inherits" and link.external
    )

    assert (link(code, f"{DOMAIN}#ActivityEntry", TRACKER).relation, base.dst, base.lines) == (
        "inherits", "BaseModel", [20],
    )


def test_a_call_to_a_package_names_the_package():
    calls = next(
        link for link in symbol_graph(load()).links
        if link.src == "app/routes/activity.py#track_activities" and link.external
    )

    assert (calls.relation, calls.dst, calls.lines) == ("calls", "json", [45])


def test_a_call_made_at_the_top_level_of_a_module_comes_from_the_file_itself():
    calls = link(symbol_graph(load()), DOMAIN, f"{TRACKER}.run")

    assert (calls.relation, calls.lines) == ("calls", [45])


def test_a_call_to_a_name_a_file_declares_without_a_function_points_at_that_file():
    calls = link(symbol_graph(load()), f"{TRACKER}.run", "app/routes/activity.py")

    assert (calls.relation, calls.lines) == ("calls", [30])


def test_an_edge_to_a_node_that_is_not_in_the_graph_is_dropped():
    code = symbol_graph(load())

    assert not any(link.dst == "nowhere_at_all" for link in code.links)


def test_tests_and_excluded_trees_are_left_out():
    code = symbol_graph(load())

    assert not any(f.path.startswith(("app/tests/", ".agents/")) for f in code.files)
    assert not any(s.file.startswith(("app/tests/", ".agents/")) for s in code.symbols)
    assert not any(link.src.startswith(("app/tests/", ".agents/")) for link in code.links)
    assert not any(link.dst.startswith(("app/tests/", ".agents/")) for link in code.links)


def test_each_file_says_how_long_it_is_and_summarises_its_docstring():
    code = symbol_graph(load(), lines=lambda path: {DOMAIN: 51}.get(path, 12))
    domain = next(f for f in code.files if f.path == DOMAIN)
    tracker = next(s for s in code.symbols if s.id == TRACKER)

    assert (domain.lines, domain.doc) == (51, "What the app knows about a study session.")
    assert tracker.doc == "Keeps count of what happened in a session."
    assert all(f.lines > 0 for f in code.files)


def test_a_file_with_nothing_declared_in_it_is_still_a_file():
    # Graphify names such a file's node by a path rather than a basename; line 1 is what identifies it.
    code = symbol_graph(load(), lines=lambda path: 3)

    init = next(f for f in code.files if f.path == "app/events/__init__.py")
    assert init.lines == 3
    assert not any(s.file == "app/events/__init__.py" for s in code.symbols)


def test_two_declarations_of_one_name_are_one_symbol_and_the_first_line_is_kept():
    # TypeScript overloads, or a name defined twice: the viewer keys a symbol by its id.
    graph = load()
    graph["nodes"].append(
        {"id": "app_schemas_activitybatchin_again", "label": "ActivityBatchIn()", "file_type": "code",
         "source_file": "app/schemas.py", "source_location": "L41", "_callable": True, "_origin": "ast"}
    )

    symbols = [s for s in symbol_graph(graph).symbols if s.id == "app/schemas.py#ActivityBatchIn"]

    assert [(s.kind, s.line) for s in symbols] == [("class", 40)]


def test_two_reads_of_one_graph_give_the_same_code_graph():
    assert symbol_graph(load()) == symbol_graph(load())


def test_a_graph_without_nodes_is_rejected_for_the_code_graph_too():
    with pytest.raises(GraphFormatError, match="nodes"):
        symbol_graph({"edges": []})


# --- file_links: the file graph, for the level under a component --------------


def test_a_file_lists_the_packages_it_imports():
    code = file_facts(symbol_graph(load()), collapse(load()))
    files = {f.path: f.packages for f in code.files}

    assert files["app/routes/activity.py"] == ["json"]
    assert files["frontend/src/components/Auth.tsx"] == ["@clerk/clerk-react"]
    assert files["app/events/domain.py"] == []


def test_file_links_are_the_imports_and_calls_between_files():
    assert [f for f in file_links(collapse(load())) if f.src == "app/routes/activity.py"] == [
        CodeFileLink(src="app/routes/activity.py", dst="app/events/domain.py", calls=1, imports=0),
        CodeFileLink(src="app/routes/activity.py", dst="app/schemas.py", calls=0, imports=1),
    ]


# --- the CLI contract: flags, output path, failures -----------------------


class FakeGraphify:
    """Stands in for the graphify CLI: records its arguments, writes a canned graph.json."""

    def __init__(self, graph: dict, returncode: int = 0, stderr: str = "") -> None:
        self.graph, self.returncode, self.stderr = graph, returncode, stderr
        self.calls: list[tuple[Path, Path]] = []

    def __call__(self, tree: Path, out_dir: Path) -> subprocess.CompletedProcess:
        self.calls.append((tree, out_dir))
        if self.returncode == 0:
            (out_dir / "graphify-out").mkdir(parents=True)
            (out_dir / "graphify-out" / "graph.json").write_text(json.dumps(self.graph))
        return subprocess.CompletedProcess([], self.returncode, "", self.stderr)


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    (tmp_path / "tree").mkdir()
    return tmp_path / "tree"


def test_shim_reads_the_graph_the_runner_writes_under_its_out_dir(tree, tmp_path):
    fake = FakeGraphify(load())
    shim = GraphifyShim(out_dir=tmp_path / "out", runner=fake)

    graph = shim.file_graph(tree)

    assert fake.calls == [(tree, tmp_path / "out")]
    assert ("app/routes/activity.py", "app/events/domain.py") in graph.edges


def test_shim_tells_graphify_to_skip_tooling_directories_in_its_own_copy(tree, tmp_path):
    fake = FakeGraphify(load())

    GraphifyShim(out_dir=tmp_path / "out", runner=fake).file_graph(tree)

    assert ".agents/\n" in (tree / ".graphifyignore").read_text()


def test_shim_keeps_the_code_graph_and_says_how_long_each_file_is(tree, tmp_path):
    (tree / "app" / "events").mkdir(parents=True)
    (tree / "app" / "events" / "domain.py").write_text("class Tracker:\n    pass\n")
    shim = GraphifyShim(out_dir=tmp_path / "out", runner=FakeGraphify(load()))

    graph = shim.file_graph(tree)

    assert graph.code is not None
    domain = next(f for f in graph.code.files if f.path == DOMAIN)
    assert domain.lines == 2
    assert any(f"{TRACKER}.run" in (link.src, link.dst) for link in graph.code.links)
    assert next(f for f in graph.code.files if f.path == "app/routes/activity.py").packages == ["json"]
    init = next(f for f in graph.code.file_links if f.src == "app/routes/__init__.py")
    assert (init.dst, init.imports) == ("app/schemas.py", 2)


def test_shim_surfaces_graphify_stderr_when_the_run_fails(tree, tmp_path):
    fake = FakeGraphify(load(), returncode=2, stderr="unrecognised flag")

    with pytest.raises(GraphifyError, match="unrecognised flag"):
        GraphifyShim(out_dir=tmp_path / "out", runner=fake).file_graph(tree)
