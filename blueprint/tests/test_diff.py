"""diff(): what changed between two snapshots, box by box, matched by identity."""

from blueprint.diff import diff_snapshots
from blueprint.model.assemble import build_snapshot
from blueprint.model.manifest import Manifest
from blueprint.adapters.base import Fact
from blueprint.extract import Extraction
from test_model_assemble import FACTS, API_FILES, EDGES, FILES, extraction, node, deployed, used
from repos import file_graph, ring


def states(result, kind):
    return sorted((c.id, c.state) for c in result.nodes.values() if c.id.startswith(kind))


def test_identical_snapshots_have_no_changes():
    snapshot = build_snapshot(extraction())

    result = diff_snapshots(snapshot, snapshot)

    assert {c.state for c in result.nodes.values()} == {"unchanged"}
    assert {c.state for c in result.edges.values()} == {"unchanged"}
    assert result.code_only == []


def test_a_folder_renamed_in_git_is_a_renamed_component_not_a_delete_and_an_add():
    base = build_snapshot(extraction())
    renamed = {f: f.replace("app/agent/", "app/engine/") for f in API_FILES[:4]}
    files = sorted(renamed.get(f, f) for f in FILES)
    edges = [(renamed.get(a, a), renamed.get(b, b), w) for a, b, w in EDGES]
    head = build_snapshot(Extraction("demo", "main", "d" * 40, files, file_graph(files, edges), FACTS, [], "stub", "0"))

    result = diff_snapshots(base, head, renames=renamed)

    assert states(result, "cmp-api-engine") == [("cmp-api-engine", "renamed")]
    change = result.nodes["cmp-api-engine"]
    assert (change.old_id, change.detail) == ("cmp-api-agent", "folder agent -> engine")
    assert not any(c.state == "removed" and c.id == "cmp-api-agent" for c in result.nodes.values())


def test_a_component_that_disappeared_is_removed_with_its_edges():
    base = build_snapshot(extraction())
    files = [f for f in FILES if not f.startswith("web/src/api/")]
    head = build_snapshot(Extraction("demo", "main", "d" * 40, files, file_graph(files, EDGES), FACTS, [], "stub", "0"))

    result = diff_snapshots(base, head)

    assert states(result, "cmp-web-src-api") == [("cmp-web-src-api", "removed")]
    http = next(c for key, c in result.edges.items() if key.endswith("-http"))
    assert http.state == "removed"


def test_a_renamed_box_is_changed_with_the_field_that_moved():
    base = build_snapshot(extraction())
    head = build_snapshot(extraction(), manifest=Manifest.from_yaml("containers:\n  ctr-api: {name: Study API}\n"))

    result = diff_snapshots(base, head)

    assert result.nodes["ctr-api"].state == "changed"
    assert "name" in result.nodes["ctr-api"].detail


def test_a_whole_system_on_one_side_only_is_added_or_removed():
    base = build_snapshot(extraction())
    files = sorted(FILES + ["kg/main.py", "kg/parse.py"])
    edges = EDGES + [("kg/main.py", "kg/parse.py", 1.0)]
    facts = FACTS + [deployed("kg", "kg/Dockerfile", "service", ["kg"], "Python", "Fly.io")]
    head = build_snapshot(Extraction("demo", "kg", "d" * 40, files, file_graph(files, edges), facts, [], "stub", "0"))
    assert any(n.id == "sys-kg" for n in head.nodes), "the fixture adds a system"

    forward = diff_snapshots(base, head)

    assert states(forward, "sys-kg") == [("sys-kg", "added")]
    assert states(forward, "ctr-kg") == [("ctr-kg", "added")]
    # Every box on either side is accounted for, so nothing is silently missing.
    assert {n.id for n in head.nodes} | {n.id for n in base.nodes} <= set(forward.nodes)

    backward = diff_snapshots(head, base)

    assert states(backward, "sys-kg") == [("sys-kg", "removed")]
    assert {n.id for n in head.nodes} | {n.id for n in base.nodes} <= set(backward.nodes)


def test_a_new_route_on_an_existing_edge_changes_the_edge():
    base = build_snapshot(extraction())
    facts = FACTS + [
        Fact("route", "DELETE /api/items/{}", "app/routes.py", {}, 30),
        Fact("outbound_call", "DELETE /api/items/{}", "web/src/api/c2.ts", {}, 9),
    ]
    head = build_snapshot(Extraction("demo", "main", "d" * 40, sorted(FILES), file_graph(sorted(FILES), EDGES), facts, [], "stub", "0"))

    result = diff_snapshots(base, head)

    edge = result.edges["e-cmp-web-src-api-cmp-api-core-http"]
    assert (edge.state, edge.detail) == ("changed", "routes +1, calls 2 -> 3")
    assert result.nodes["cmp-web-src-api"].state == "changed"


def test_files_changed_without_structural_effect_are_listed_as_code_only():
    snapshot = build_snapshot(extraction())

    result = diff_snapshots(snapshot, snapshot, changed_files=[("M", "app/agent/a0.py"), ("A", "app/agent/new.py")])

    assert [(c.component, c.files) for c in result.code_only] == [
        ("cmp-api-agent", [("M", "app/agent/a0.py")])
    ]
