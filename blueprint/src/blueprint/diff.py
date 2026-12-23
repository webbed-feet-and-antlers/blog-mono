"""What changed between two snapshots.

Boxes are matched by ID, then by the files they hold with git's renames
applied, so a renamed folder is a rename and never a delete plus an add
(DESIGN.md section 8). Files that changed without any structural effect are
listed honestly as code to read; nothing here summarises them.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

import numpy as np
from scipy.optimize import linear_sum_assignment

from .model.units import slug
from .snapshot import Node, Snapshot

MATCH = 0.5  # file overlap that makes two boxes the same box
PART = 0.3  # file overlap that makes a box part of a split or a merge


class Change(BaseModel):
    id: str
    state: str  # added | removed | renamed | moved | changed | unchanged
    old_id: str | None = None
    detail: str = ""


class CodeOnly(BaseModel):
    component: str
    files: list[tuple[str, str]] = Field(default_factory=list)  # (git status, path)


class Diff(BaseModel):
    base_commit: str
    head_commit: str
    base_ref: str
    head_ref: str
    nodes: dict[str, Change]
    edges: dict[str, Change]
    code_only: list[CodeOnly]
    summary: dict[str, int]


def _signature(node: Node) -> dict:
    """What makes a box itself, apart from its folder (renames are handled
    through file overlap)."""
    return {
        "name": node.name,
        "kind": node.kind,
        "tech": node.tech,
        "files": sorted(node.files),
        "routes": (node.routes_exposed, node.routes_called),
        "badges": sorted(badge.kind for badge in node.badges),
        "attrs": {k: v for k, v in node.attrs.items() if k in ("role", "platform")},
    }


def _overlap(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a or b else 0.0


def edge_id(src: str, dst: str, kind: str) -> str:
    return f"e-{slug(src)}-{slug(dst)}-{kind}"


def diff_snapshots(
    base: Snapshot, head: Snapshot, renames: dict[str, str] | None = None,
    changed_files: list[tuple[str, str]] | None = None,
) -> Diff:
    renames = renames or {}
    base_nodes = {n.id: n for n in base.nodes}
    head_nodes = {n.id: n for n in head.nodes}
    changes: dict[str, Change] = {}
    id_map: dict[str, str] = {}

    for node_id, after in head_nodes.items():
        before = base_nodes.get(node_id)
        if before is None:
            continue
        id_map[node_id] = node_id
        first, second = _signature(before), _signature(after)
        if first == second:
            changes[node_id] = Change(id=node_id, state="unchanged")
            continue
        moved = [field for field in first if first[field] != second[field]]
        detail = ", ".join(moved)
        if "files" in moved:
            detail += f" ({len(first['files'])} -> {len(second['files'])})"
        changes[node_id] = Change(id=node_id, state="changed", detail=detail)

    def carried(node: Node) -> set[str]:
        """The node's files as they are named in the head commit."""
        return {renames.get(f, f) for f in node.files}

    removed = [n for i, n in base_nodes.items() if i not in head_nodes and n.kind in ("component", "container")]
    added = [n for i, n in head_nodes.items() if i not in base_nodes and n.kind in ("component", "container")]
    unmatched_removed, unmatched_added = list(removed), list(added)
    if removed and added:
        matrix = np.array([[_overlap(carried(r), set(a.files)) for a in added] for r in removed])
        for r_index, a_index in zip(*linear_sum_assignment(-matrix)):
            before, after = removed[r_index], added[a_index]
            if matrix[r_index, a_index] < MATCH:
                continue
            state = "renamed" if before.parent == after.parent else "moved"
            id_map[before.id] = after.id
            changes[after.id] = Change(
                id=after.id, state=state, old_id=before.id,
                detail=f"folder {before.attrs.get('folder', '')} -> {after.attrs.get('folder', '')}",
            )
            unmatched_removed.remove(before)
            unmatched_added.remove(after)
    # What no single box accounts for: a split or a merge, said plainly.
    for after in unmatched_added:
        sources = [r for r in unmatched_removed if _overlap(carried(r), set(after.files)) >= PART]
        if len(sources) >= 2:
            changes[after.id] = Change(id=after.id, state="added", detail="merges " + ", ".join(sorted(r.id for r in sources)))
    for before in unmatched_removed:
        targets = [a for a in unmatched_added if _overlap(carried(before), set(a.files)) >= PART]
        for after in targets:
            if len(targets) >= 2 and after.id not in changes:
                changes[after.id] = Change(id=after.id, state="added", detail=f"split from {before.id}")
    for after in unmatched_added:
        changes.setdefault(after.id, Change(id=after.id, state="added"))
    for before in unmatched_removed:
        changes[before.id] = Change(id=before.id, state="removed", detail=f"{len(before.files)} files")
    # Boxes with no files to match by (systems, externals, actors) that exist on
    # one side only are plainly added or removed. A renamed box's old id is not
    # a removal: it lives on under a new id.
    renamed_away = {before for before, after in id_map.items() if before != after}
    for node_id, after in head_nodes.items():
        if node_id not in base_nodes:
            changes.setdefault(node_id, Change(id=node_id, state="added"))
    for node_id, before in base_nodes.items():
        if node_id not in head_nodes and node_id not in renamed_away:
            changes.setdefault(node_id, Change(id=node_id, state="removed", detail=f"{len(before.files)} files"))

    base_edges = {edge_id(id_map.get(e.src, e.src), id_map.get(e.dst, e.dst), e.kind): e for e in base.edges}
    head_edges = {e.id: e for e in head.edges}
    edge_changes: dict[str, Change] = {}
    for edge_key, after in head_edges.items():
        before = base_edges.get(edge_key)
        if before is None:
            edge_changes[edge_key] = Change(id=edge_key, state="added", detail=f"calls {after.count}")
        elif (before.count, sorted(before.routes)) == (after.count, sorted(after.routes)):
            edge_changes[edge_key] = Change(id=edge_key, state="unchanged")
        else:
            gained = len(set(after.routes) - set(before.routes))
            detail = f"routes +{gained}, " if gained else ""
            edge_changes[edge_key] = Change(id=edge_key, state="changed", detail=f"{detail}calls {before.count} -> {after.count}")
    for edge_key in sorted(set(base_edges) - set(head_edges)):
        edge_changes[edge_key] = Change(id=edge_key, state="removed", detail=f"calls {base_edges[edge_key].count}")

    # Changed files whose box did not change: code to read, not structure.
    code_only: dict[str, list[tuple[str, str]]] = {}
    for status, path in changed_files or []:
        owner = next(
            (n for n in sorted(head.nodes, key=lambda n: n.id) if n.kind == "component" and path in n.files),
            None,
        ) or next(
            (base_nodes[id_map[n.id]] for n in sorted(base.nodes, key=lambda n: n.id)
             if n.kind == "component" and path in n.files and id_map.get(n.id) in changes
             and changes[id_map[n.id]].state == "unchanged"),
            None,
        )
        if owner is not None and changes.get(owner.id) is not None and changes[owner.id].state == "unchanged":
            code_only.setdefault(owner.id, []).append((status, path))

    summary: dict[str, int] = {}
    for change in list(changes.values()) + list(edge_changes.values()):
        summary[change.state] = summary.get(change.state, 0) + 1
    return Diff(
        base_commit=base.commit, head_commit=head.commit, base_ref=base.ref, head_ref=head.ref,
        nodes=changes, edges=edge_changes,
        code_only=[CodeOnly(component=k, files=v) for k, v in sorted(code_only.items())],
        summary=summary,
    )
