"""The folder cut: which folders become components.

DESIGN.md 13.4: communities correct folders only as proposals (split, merge,
misplaced file); folders win ties because people recognise folder names. So a
folder earns its place by existing, cluster agreement adds to its score, and
the objective is evaluated exactly for a whole cut while a deterministic local
search tries dropping and adding folders until nothing improves.

Files that fall under no chosen folder form the remainder ("core"), because
files at a unit's root cannot belong to a subfolder.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass

from ..sources.types import FileGraph
from .communities import cluster_files, find_hubs, undirected_weights
from .params import Params
from .types import Badge

_INTERFACE = ("__init__.py", "__init__.ts", "index.ts", "index.tsx", "index.js", "mod.ts")


@dataclass(frozen=True)
class Component:
    folder: str  # relative to the unit root; "" is the remainder
    files: tuple[str, ...]
    fit: dict[str, float]  # share of a file's connections that stay inside
    badges: tuple[Badge, ...] = ()


def _parent(folder: str) -> str:
    return folder.rsplit("/", 1)[0] if "/" in folder else ""


def _is_under(path: str, folder: str) -> bool:
    return not folder or path == folder or path.startswith(folder + "/")


def _members_by_folder(files: list[str]) -> dict[str, tuple[str, ...]]:
    """Every ancestor folder of every file, with all files beneath it."""
    members: dict[str, list[str]] = defaultdict(list)
    for file in files:
        parts = file.split("/")[:-1]
        for depth in range(len(parts) + 1):
            members["/".join(parts[:depth])].append(file)
    return {folder: tuple(sorted(found)) for folder, found in members.items()}


def _is_interface(file: str) -> bool:
    name = file.rsplit("/", 1)[-1]
    if name in _INTERFACE:
        return True
    folder = file.rsplit("/", 1)[0] if "/" in file else ""
    return name.rsplit(".", 1)[0] == folder.rsplit("/", 1)[-1] and folder != ""


class _Scorer:
    def __init__(self, files: list[str], weights: dict[tuple[str, str], float],
                 labels: dict[str, int], params: Params, hubs: frozenset[str]) -> None:
        # Edges through hubs are not evidence of structure: hubs are badges, not arrows.
        self.weights = {k: w for k, w in weights.items() if k[0] not in hubs and k[1] not in hubs}
        self.labels, self.params, self.size = labels, params, len(files)

    def score(self, members: frozenset[str]) -> float:
        p = self.params
        internal = cut = via_interface = 0.0
        interface = {f for f in members if _is_interface(f)}
        for (a, b), weight in self.weights.items():
            in_a, in_b = a in members, b in members
            if in_a and in_b:
                internal += weight
            elif in_a or in_b:
                cut += weight
                if (a if in_a else b) in interface:
                    via_interface += weight
        total = internal + cut
        cohesion = internal / total if total else p.isolated_cohesion
        clustered = Counter(self.labels[f] for f in members if self.labels.get(f, -1) >= 0)
        agreement = 1.0
        if len(clustered) > 1:
            share = sum(count / sum(clustered.values()) * math.log(sum(clustered.values()) / count)
                        for count in clustered.values())
            agreement = 1 - share / math.log(len(clustered))
        narrowness = via_interface / cut if cut else 1.0
        penalty = 0.0
        if len(members) < p.min_component_files or len(members) > max(p.max_component_share * self.size, p.min_component_files):
            penalty = p.size_penalty
        return cohesion + agreement + p.narrowness_weight * narrowness + p.folder_bonus - penalty


def _badges(members: frozenset[str], siblings: list[tuple[str, frozenset[str]]],
            labels: dict[str, int], p: Params) -> tuple[Badge, ...]:
    clustered = [f for f in members if labels.get(f, -1) >= 0]
    if len(clustered) < p.badge_min_files:
        return ()
    counts = Counter(labels[f] for f in clustered)
    total = len(clustered)
    top, top_count = counts.most_common(1)[0]
    badges: list[Badge] = []
    minority = sum(count for label, count in counts.items() if label != top and count / total >= p.split_minority_share)
    if top_count / total < p.split_top_share and minority:
        badges.append(Badge("suggests-split", f"{minority} of {total} files form separate clusters"))
    for folder, other in siblings:
        other_counts = Counter(labels[f] for f in other if labels.get(f, -1) >= 0)
        if other_counts and counts.get(other_counts.most_common(1)[0][0], 0) / total >= p.merge_share:
            badges.append(Badge("suggests-merge", f"clusters with {folder}"))
    stray = total - top_count
    if stray and not any(badge.kind == "suggests-split" for badge in badges):
        badges.append(Badge("misplaced", f"{stray} file{'s' if stray != 1 else ''} clusters elsewhere"))
    return tuple(badges)


def choose_components(
    files: frozenset[str], graph: FileGraph, params: Params,
    labels: dict[str, int] | None = None, hubs: frozenset[str] | None = None,
    forced: frozenset[str] = frozenset(), roots: frozenset[str] = frozenset(),
) -> list[Component]:
    """Every file belongs to its nearest chosen folder, so a folder and a
    subfolder can both be components. `roots` (the unit's code roots) are never
    components: what is left over is the remainder. `forced` folders are pinned
    in the manifest: always components, however small, with their files fixed
    in communities of their own."""
    files = sorted(files)
    forced = frozenset(forced)
    hubs = find_hubs(frozenset(files), graph, params) if hubs is None else frozenset(hubs)
    members = _members_by_folder(files)
    if labels is None:
        initial = {
            file: i for i, folder in enumerate(sorted(forced), start=1) for file in members[folder]
        }
        labels = cluster_files(frozenset(files), graph, params, hubs, initial=initial or None, fixed=frozenset(initial))
    # A folder earns its place with files of its own; a pass-through folder collapses.
    direct: dict[str, list[str]] = defaultdict(list)
    for file in files:
        direct[file.rsplit("/", 1)[0] if "/" in file else ""].append(file)
    eligible = sorted(
        f for f in members
        if f and f not in roots and (len(direct[f]) >= params.min_component_files or f in forced)
    )
    scorer = _Scorer(files, undirected_weights(frozenset(files), graph), labels, params, hubs)

    def parts_of(cut: frozenset[str]) -> list[tuple[str, frozenset[str]]]:
        chosen = sorted(cut, key=len, reverse=True)
        grouped: dict[str, list[str]] = defaultdict(list)
        for file in files:
            grouped[next((c for c in chosen if _is_under(file, c)), "")].append(file)
        rest = grouped.pop("", [])
        return ([("", frozenset(rest))] if rest else []) + [(f, frozenset(grouped[f])) for f in sorted(grouped)]

    def objective(cut: frozenset[str]) -> float:
        return sum(scorer.score(found) for _, found in parts_of(cut))

    # Start from the most granular cut the file budget allows, then let scores merge.
    cut: frozenset[str] = frozenset(eligible)
    best = objective(cut)
    for _ in range(len(eligible) ** 2 + len(eligible) + 1):
        candidates = [cut - {folder} for folder in cut if folder not in forced]
        candidates += [cut | {folder} for folder in eligible if folder not in cut]
        step = max(((objective(c), c) for c in candidates if c != cut), key=lambda pair: pair[0], default=None)
        if step is None or step[0] <= best + 1e-9:
            break
        best, cut = step

    all_weights = undirected_weights(frozenset(files), graph)
    components = []
    parts = parts_of(cut)
    for folder, found in parts:
        fit = {}
        for file in found:
            touching = [(a, b, w) for (a, b), w in all_weights.items() if file in (a, b)]
            inside = sum(w for a, b, w in touching if a in found and b in found)
            fit[file] = inside / sum(w for _, _, w in touching) if touching else 1.0
        siblings = [] if not folder else [
            other for other in parts if other[0] and other[0] != folder and _parent(other[0]) == _parent(folder)
        ]
        components.append(Component(folder, tuple(sorted(found)), fit, _badges(found, siblings, labels, params)))
    return components
