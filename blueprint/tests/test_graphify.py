"""GraphifyShim: run Graphify in code-only mode, collapse its symbol graph to files."""

import json
import subprocess
from pathlib import Path

import pytest

from blueprint.sources.graphify import GraphFormatError, GraphifyError, GraphifyShim, collapse

FIXTURE = Path(__file__).parent / "fixtures" / "graph.sample.json"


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
    assert graph.symbols == {"app/routes/activity.py": 2}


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


def test_shim_surfaces_graphify_stderr_when_the_run_fails(tree, tmp_path):
    fake = FakeGraphify(load(), returncode=2, stderr="unrecognised flag")

    with pytest.raises(GraphifyError, match="unrecognised flag"):
        GraphifyShim(out_dir=tmp_path / "out", runner=fake).file_graph(tree)
