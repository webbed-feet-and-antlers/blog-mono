"""assemble(): an extraction becomes the tree of boxes.

repo > system (top-level directory) > container (deployable or package) >
component (a folder, scored with its cluster), plus externals and actors.
Every box carries where it came from and the evidence for it.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from statistics import mean

from .. import __version__
from ..adapters.base import Fact
from ..extract import Extraction
from ..paths import is_test
from ..snapshot import Badge, CodeGraph, Coverage, Edge, Evidence, Node, Snapshot, UnitCoverage
from .cut import Component, choose_components
from .manifest import MANIFEST_PATH, Manifest, component_id, humanize, slug
from .params import Params
from .units import Unit, build_units


def _under(path: str, folder: str) -> bool:
    return not folder or folder == "." or path == folder or path.startswith(folder + "/")


def _relative(folder: str, root: str) -> str:
    if root and folder.startswith(root + "/"):
        return folder[len(root) + 1 :]
    return folder


def _in_tree(path: str, held: set[str]) -> bool:
    """Whether a cited path is in the tree: the file itself, or anything under it when it names a folder."""
    if path in held:
        return True
    folder = path.rstrip("/") + "/"
    return any(file.startswith(folder) for file in held)


def _longest_root(path: str, roots: tuple[str, ...]) -> str:
    return max((r for r in roots if _under(path, r)), key=len, default="")


def build_snapshot(
    extraction: Extraction, params: Params | None = None, manifest: Manifest | None = None
) -> Snapshot:
    params = params or Params()
    manifest = manifest or Manifest()
    facts = extraction.facts
    units = build_units(facts)
    graph = extraction.file_graph
    non_test = [f for f in extraction.code_files if not is_test(f)]
    tests = [f for f in extraction.code_files if is_test(f)]

    # Which unit owns each file; files no unit claims are listed, never hidden.
    owner_unit: dict[str, Unit] = {}
    unassigned: list[str] = []
    for file in non_test:
        unit = next((u for u in units if any(_under(file, r) for r in u.code_roots)), None)
        if unit:
            owner_unit[file] = unit
        else:
            unassigned.append(file)

    # Components: one folder cut per unit.
    comp_of: dict[str, str] = {}
    parts: list[tuple[Unit, Component, str]] = []  # unit, component, folder relative to its code root
    pinned = manifest.pinned_folders()
    for unit in units:
        files = sorted(f for f, u in owner_unit.items() if u.id == unit.id)
        if not files:
            continue
        forced = frozenset(folder for cid, folder in pinned if cid == unit.id)
        for component in choose_components(
            frozenset(files), graph, params, forced=forced, roots=frozenset(unit.code_roots)
        ):
            root = _longest_root(component.files[0], unit.code_roots)
            rel = _relative(component.folder, root)
            parts.append((unit, component, rel))
            cid = component_id(unit.id, rel)
            comp_of.update({file: cid for file in component.files})

    routes_by_key: dict[str, list[Fact]] = defaultdict(list)
    for fact in facts:
        if fact.kind == "route":
            routes_by_key[fact.key].append(fact)

    # A box is "declared" only when the manifest changed it: a name it would not
    # have had, or a pin. `freeze` lists every box; listing alone declares nothing.
    nodes: list[Node] = [Node(id="repo", kind="repo", name=extraction.repo, source="declared")]
    for system in sorted({u.system for u in units}):
        sid = f"sys-{slug(system)}"
        default = humanize(system)
        nodes.append(
            Node(
                id=sid, parent="repo", kind="system",
                name=manifest.systems.get(sid, {}).get("name", default),
                source="declared" if manifest.systems.get(sid, {}).get("name") not in (None, default) else "auto",
                evidence=[
                    Evidence(file=file, line=line)
                    for u in units if u.system == system for file, line in u.evidence
                ],
                attrs={"directory": system},
            )
        )
    for unit in units:
        declared = manifest.containers.get(unit.id, {})
        nodes.append(
            Node(
                id=unit.id, parent=f"sys-{slug(unit.system)}", kind="container",
                name=declared.get("name", unit.name), tech=unit.tech,
                source="declared" if declared.get("name") not in (None, unit.name) else "extracted",
                files=list(unit.code_roots),
                evidence=[Evidence(file=file, line=line) for file, line in unit.evidence],
                attrs={"role": unit.kind, "platform": unit.platform},
            )
        )
    for unit, component, rel in parts:
        cid = component_id(unit.id, rel)
        declared = manifest.components.get(cid, {})
        root = _longest_root(component.files[0], unit.code_roots)
        exposed = sorted({f.key for f in facts if f.kind == "route" and f.file in component.files})
        called = sorted({f.key for f in facts if f.kind == "outbound_call" and f.file in component.files})
        nodes.append(
            Node(
                id=cid, parent=unit.id, kind="component",
                name=declared.get("name") or humanize(rel),
                source="declared" if declared.get("pinned") or declared.get("name") not in (None, humanize(rel)) else "auto",
                files=list(component.files), file_count=len(component.files),
                fit=round(mean(component.fit.values()), 3) if component.fit else None,
                badges=[Badge(kind=b.kind, text=b.text) for b in component.badges],
                routes_exposed=exposed, routes_called=called,
                evidence=[Evidence(file=file) for file in component.files[:3]],
                attrs={"folder": rel, "folder_repo": _under(rel, root) and rel or f"{root}/{rel}".strip("/")},
            )
        )

    def owner_of(file: str) -> str | None:
        """The smallest box that contains a file: a component, else its container."""
        if file in comp_of:
            return comp_of[file]
        unit = next((u for u in units if any(_under(file, r) for r in u.code_roots)), None)
        if unit is None:  # e.g. an .env.example beside a package manifest
            roots = [f.key for f in facts if f.kind == "package_root"]
            package = max((r for r in roots if file == r or file.startswith(r + "/")), key=len, default="")
            unit = next((u for u in units if package and any(_under(r, package) or _under(package, r) for r in u.code_roots)), None)
        return unit.id if unit else None

    code = _held_by(extraction.file_graph.code, owner_of)

    externals: dict[str, list[Evidence]] = defaultdict(list)
    external_names: dict[str, str] = {}
    for fact in facts:
        if fact.kind == "external_use":
            externals[fact.key].append(Evidence(file=fact.file, line=fact.line, note=fact.attrs.get("evidence", "")))
            external_names[fact.key] = fact.attrs.get("name", fact.key)
    for unit in units:
        if unit.platform:
            externals[unit.platform].append(Evidence(file=unit.evidence[0][0], line=unit.evidence[0][1]))
            external_names.setdefault(unit.platform, unit.platform)
    for key in sorted(externals):
        nodes.append(
            Node(
                id=f"ext-{slug(key)}", parent="repo", kind="external",
                name=external_names[key], evidence=externals[key][:12],
                attrs={"role": "platform" if key in {u.platform for u in units} else "service"},
            )
        )
    # The manifest is the checkout's, so it names the people of every branch. An
    # actor is on a map when the tree has a file the manifest cites as showing
    # it; one with nothing cited is on every map.
    held = set(extraction.tree_files or extraction.code_files)
    shown = [
        actor for actor in manifest.actors
        if not actor.get("evidence") or any(_in_tree(path, held) for path in actor["evidence"])
    ]
    for actor in shown:
        nodes.append(
            Node(
                id=actor["id"], parent="repo", kind="actor", name=actor.get("name", actor["id"]),
                source="declared", evidence=[Evidence(file=f) for f in actor.get("evidence", [])],
            )
        )

    # Edges, aggregated between boxes.
    buckets: dict[tuple[str, str, str], dict] = {}

    def add(src: str, dst: str, kind: str, evidence: Evidence, weight: float = 0.0, route: str | None = None) -> None:
        bucket = buckets.setdefault((src, dst, kind), {"count": 0, "weight": 0.0, "evidence": [], "routes": []})
        bucket["count"] += 1
        bucket["weight"] += weight
        if len(bucket["evidence"]) < 3:
            bucket["evidence"].append(evidence)
        if route and route not in bucket["routes"]:
            bucket["routes"].append(route)

    for (src, dst), file_edge in sorted(graph.edges.items()):
        if src in comp_of and dst in comp_of and comp_of[src] != comp_of[dst]:
            add(comp_of[src], comp_of[dst], "code", Evidence(file=src, note=dst), file_edge.weight)
    for call in facts:
        if call.kind != "outbound_call" or call.file not in comp_of:
            continue
        for route in routes_by_key.get(call.key, []):
            if route.file in comp_of:
                add(comp_of[call.file], comp_of[route.file], "http",
                    Evidence(file=call.file, line=call.line, note=route.file), route=call.key)
    for use in facts:
        if use.kind == "external_use":
            src = owner_of(use.file)
            if src:
                add(src, f"ext-{slug(use.key)}", "external",
                    Evidence(file=use.file, line=use.line, note=use.attrs.get("evidence", "")))
    for unit in units:
        if unit.platform:
            file, line = unit.evidence[0]
            add(unit.id, f"ext-{slug(unit.platform)}", "deploy", Evidence(file=file, line=line))
    # An actor reaches the boxes the manifest says it uses. That is declared,
    # not read from code, so the evidence says so.
    known = {n.id for n in nodes}
    for actor in shown:
        for target in actor.get("uses", []):
            if target in known:
                add(actor["id"], target, "http", Evidence(file=MANIFEST_PATH, note="declared in the manifest"))

    edges = [
        Edge(
            id=f"e-{slug(src)}-{slug(dst)}-{kind}", src=src, dst=dst, kind=kind,
            type={"code": "call", "http": "call", "external": "call", "deploy": "deploy"}[kind],
            count=b["count"], weight=round(b["weight"], 3), routes=sorted(b["routes"]), evidence=b["evidence"],
        )
        for (src, dst, kind), b in sorted(buckets.items())
    ]

    unparsed = sorted(
        {file for gap in extraction.gaps if gap.adapter == "graphify" for file in gap.files} & set(non_test)
    )
    unit_coverage = {}
    for unit in units:
        files = [f for f in non_test if f in owner_unit and owner_unit[f].id == unit.id]
        unit_coverage[unit.id] = UnitCoverage(
            code_files=len(files),
            tests=sum(1 for f in tests if any(_under(f, r) for r in unit.code_roots)),
            unparsed=sum(1 for f in files if f in unparsed),
            components=sum(1 for u, _, _ in parts if u.id == unit.id),
        )
    by_dir: dict[str, list[str]] = defaultdict(list)
    for file in unassigned:
        by_dir[file.split("/", 1)[0]].append(file)

    return Snapshot(
        repo=extraction.repo, ref=extraction.ref, commit=extraction.commit,
        generated_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        tool={"blueprint": __version__, "source": extraction.source, "source_version": extraction.source_version},
        params=params.as_dict(),
        nodes=nodes, edges=edges,
        coverage=Coverage(
            code_files=len(extraction.code_files), tests=len(tests), assigned=len(comp_of),
            unparsed=unparsed, units=unit_coverage,
        ),
        unassigned={d: sorted(files) for d, files in sorted(by_dir.items())},
        gaps=[{"adapter": g.adapter, "reason": g.reason, "files": list(g.files)} for g in extraction.gaps],
        code=code,
    )


def _held_by(code: CodeGraph | None, owner_of) -> CodeGraph | None:
    """The code graph with every file stamped by the box that holds it, so a box
    can be opened to its files. The extraction's own copy is left as it is."""
    if code is None:
        return None
    return code.model_copy(
        update={"files": [file.model_copy(update={"owner": owner_of(file.path)}) for file in code.files]}
    )
