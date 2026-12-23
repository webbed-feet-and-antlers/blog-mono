"""assemble(): an extraction becomes a tree of boxes with edges, coverage and evidence."""

from blueprint.adapters.base import Fact
from blueprint.extract import Extraction
from blueprint.model.assemble import build_snapshot
from blueprint.model.manifest import Manifest, freeze
from repos import file_graph, ring

AGENT = [f"app/agent/a{i}.py" for i in range(4)]
API_FILES = AGENT + ["app/routes.py", "app/main.py", "app/models.py"]
WEB_API = [f"web/src/api/c{i}.ts" for i in range(3)]
FILES = API_FILES + WEB_API + ["web/src/pages/Home.tsx", "app/tests/test_x.py", "tool/orphan.py"]
EDGES = ring(AGENT) + [(f, "app/models.py", 1.0) for f in API_FILES if f != "app/models.py"]
EDGES += [("web/src/pages/Home.tsx", f, 1.0) for f in WEB_API]


def deployed(key, file, role, roots, tech, platform=None):
    return Fact("deployable", key, file, {"role": role, "code_roots": roots, "tech": tech, "platform": platform}, 1)


def used(external, file, via, evidence, line=None):
    return Fact("external_use", external, file, {"name": external.title(), "via": via, "evidence": evidence}, line)


FACTS = [
    deployed("api", "app/Dockerfile", "service", ["app"], "Python", "Fly.io"),
    deployed("web", "web/Dockerfile", "web_app", ["web"], "JavaScript"),
    Fact("package_root", "app", "app/pyproject.toml", {"name": "app", "ecosystem": "python", "kind": "library", "dependencies": []}),
    Fact("package_root", "web", "web/package.json", {"name": "web", "ecosystem": "node", "kind": "library", "dependencies": []}),
    Fact("route", "GET /api/items/{}", "app/routes.py", {}, 10),
    Fact("route", "POST /api/items", "app/routes.py", {}, 20),
    Fact("outbound_call", "GET /api/items/{}", "web/src/api/c0.ts", {}, 3),
    Fact("outbound_call", "POST /api/items", "web/src/api/c1.ts", {}, 7),
    used("clerk", "app/.env.example", "env", "CLERK_SECRET_KEY", 2),
    used("clerk", "web/src/pages/Home.tsx", "package", "@clerk/clerk-react", 1),
]


def extraction() -> Extraction:
    return Extraction("demo", "main", "c" * 40, sorted(FILES), file_graph(sorted(FILES), EDGES), FACTS, [], "stub", "0")


def node(snapshot, node_id):
    return next(n for n in snapshot.nodes if n.id == node_id)


def test_boxes_nest_repo_system_container_component_and_every_parent_exists():
    snapshot = build_snapshot(extraction())

    ids = {n.id for n in snapshot.nodes}
    assert all(n.parent in ids for n in snapshot.nodes if n.parent)
    assert node(snapshot, "sys-app").parent == "repo"
    assert node(snapshot, "ctr-api").parent == "sys-app"
    assert node(snapshot, "cmp-api-agent").parent == "ctr-api"
    assert node(snapshot, "cmp-api-core").files == ["app/main.py", "app/models.py", "app/routes.py"]
    assert node(snapshot, "cmp-api-agent").badges == []


def test_a_client_call_joined_to_its_route_is_one_http_edge():
    snapshot = build_snapshot(extraction())

    edge = next(e for e in snapshot.edges if e.kind == "http")
    assert (edge.src, edge.dst, edge.count) == ("cmp-web-src-api", "cmp-api-core", 2)
    assert sorted(edge.routes) == ["GET /api/items/{}", "POST /api/items"]
    assert ("web/src/api/c0.ts", 3) in [(ev.file, ev.line) for ev in edge.evidence]


def test_externals_are_reached_from_the_smallest_box_that_uses_them():
    snapshot = build_snapshot(extraction())

    externals = sorted((e.src, e.dst) for e in snapshot.edges if e.kind == "external")
    assert externals == [("cmp-web-core", "ext-clerk"), ("ctr-api", "ext-clerk")]


def test_a_unit_deployed_to_a_platform_points_at_it():
    snapshot = build_snapshot(extraction())

    deploys = sorted((e.src, e.dst) for e in snapshot.edges if e.kind == "deploy")
    assert deploys == [("ctr-api", "ext-fly-io")]


def test_coverage_counts_what_was_assigned_and_lists_what_was_not():
    snapshot = build_snapshot(extraction())

    assert (snapshot.coverage.code_files, snapshot.coverage.tests, snapshot.coverage.assigned) == (13, 1, 11)
    assert snapshot.unassigned == {"tool": ["tool/orphan.py"]}
    assert "app/tests/test_x.py" not in [f for n in snapshot.nodes for f in n.files]


def test_the_same_extraction_gives_the_same_snapshot_twice():
    first = build_snapshot(extraction()).model_dump()
    second = build_snapshot(extraction()).model_dump()
    first.pop("generated_at"), second.pop("generated_at")

    assert first == second


def test_a_manifest_names_boxes_pins_a_small_folder_and_declares_an_actor():
    manifest = Manifest.from_yaml(
        "version: 1\n"
        "containers:\n  ctr-api: {name: Study API}\n"
        "components:\n"
        "  cmp-web-src-pages: {container: ctr-web, folder: web/src/pages, name: Pages, pinned: true}\n"
        "actors:\n  - {id: actor-student, name: Student, evidence: [web/src/pages/Home.tsx]}\n"
    )

    snapshot = build_snapshot(extraction(), manifest=manifest)

    assert node(snapshot, "ctr-api").name == "Study API"
    pages = node(snapshot, "cmp-web-src-pages")
    assert (pages.files, pages.source) == (["web/src/pages/Home.tsx"], "declared")
    student = node(snapshot, "actor-student")
    assert (student.kind, student.parent, student.evidence[0].file) == ("actor", "repo", "web/src/pages/Home.tsx")


def test_an_actor_points_at_the_boxes_the_manifest_says_it_uses():
    manifest = Manifest.from_yaml(
        "actors:\n"
        "  - {id: actor-student, name: Student, evidence: [web/src/pages/Home.tsx], uses: [ctr-web]}\n"
        "  - {id: actor-ghost, name: Ghost, uses: [ctr-nothing]}\n"
    )

    snapshot = build_snapshot(extraction(), manifest=manifest)

    arrows = {(e.src, e.dst, e.kind) for e in snapshot.edges}
    assert ("actor-student", "ctr-web", "http") in arrows
    arrow = next(e for e in snapshot.edges if e.src == "actor-student")
    assert arrow.evidence[0].file == "architecture/manifest.yaml"
    assert not any(e.src == "actor-ghost" for e in snapshot.edges), "a box that does not exist gets no arrow"


def test_an_actor_is_on_a_map_only_when_the_tree_has_a_file_that_shows_it():
    # The manifest is the checkout's, so it names the people of every branch: on
    # a commit without the site, its reader is not in the picture.
    manifest = Manifest.from_yaml(
        "actors:\n"
        "  - {id: actor-student, name: Student, evidence: [web/src/pages/Home.tsx], uses: [ctr-web]}\n"
        "  - {id: actor-reader, name: Reader, evidence: [site/src/pages/index.astro], uses: [sys-web]}\n"
        "  - {id: actor-anyone, name: Anyone, uses: [sys-web]}\n"
    )

    snapshot = build_snapshot(extraction(), manifest=manifest)

    ids = {n.id for n in snapshot.nodes}
    assert "actor-student" in ids
    assert "actor-reader" not in ids, "nothing in this tree shows a reader"
    assert not any(e.src == "actor-reader" for e in snapshot.edges)
    assert "actor-anyone" in ids, "an actor with nothing cited is on every map"


def test_a_folder_cited_as_evidence_counts_when_the_tree_has_anything_in_it():
    here = Manifest.from_yaml(
        "actors:\n  - {id: actor-student, name: Student, evidence: [web/src/pages], uses: [ctr-web]}\n"
    )
    elsewhere = Manifest.from_yaml(
        "actors:\n  - {id: actor-student, name: Student, evidence: [site/src/pages], uses: [ctr-web]}\n"
    )

    assert "actor-student" in {n.id for n in build_snapshot(extraction(), manifest=here).nodes}
    assert "actor-student" not in {n.id for n in build_snapshot(extraction(), manifest=elsewhere).nodes}


def test_each_code_file_is_stamped_with_the_box_that_holds_it():
    from dataclasses import replace

    from blueprint.snapshot import CodeFile, CodeGraph

    code = CodeGraph(files=[CodeFile(path=p) for p in ("app/agent/a0.py", "app/main.py", "tool/orphan.py")])
    held = extraction()
    held = replace(held, file_graph=replace(held.file_graph, code=code))

    snapshot = build_snapshot(held)

    assert snapshot.code is not None
    assert {f.path: f.owner for f in snapshot.code.files} == {
        "app/agent/a0.py": "cmp-api-agent",  # a component
        "app/main.py": "cmp-api-core",  # another component
        "tool/orphan.py": None,  # in no box
    }
    assert code.files[0].owner is None, "the extraction is stamped on a copy"


def test_a_box_is_declared_only_when_the_manifest_changes_something():
    # What `freeze` writes down, read back as the pipeline would: every box
    # listed with the name the map already gave it.
    frozen = Manifest.from_yaml(freeze(build_snapshot(extraction())).to_yaml())
    frozen.components["cmp-api-agent"]["pinned"] = True

    snapshot = build_snapshot(extraction(), manifest=frozen)

    assert node(snapshot, "sys-app").source == "auto", "listed, but unchanged"
    assert node(snapshot, "ctr-api").source == "extracted", "listed, but unchanged"
    assert node(snapshot, "cmp-api-core").source == "auto", "listed, but unchanged"
    assert node(snapshot, "cmp-api-agent").source == "declared", "pinned"

    frozen.containers["ctr-api"]["name"] = "Study API"
    frozen.components["cmp-api-core"]["name"] = "API core"
    snapshot = build_snapshot(extraction(), manifest=frozen)

    assert node(snapshot, "ctr-api").source == "declared", "renamed by hand"
    assert node(snapshot, "cmp-api-core").source == "declared", "renamed by hand"
