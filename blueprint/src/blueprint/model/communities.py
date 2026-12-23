"""Communities per unit, by Leiden with a fixed seed.

We run Leiden ourselves rather than reading Graphify's: DESIGN.md wants a
warm start from the previous partition (`initial_membership`) and the ability
to freeze pinned files (`is_membership_fixed`), and Graphify's clustering
offers neither. The LLM never decides membership, and neither does this
module on its own: communities only score and annotate folders.
"""

from __future__ import annotations

import math
from collections import defaultdict

import igraph as ig
import leidenalg

from ..sources.types import FileGraph
from .params import Params


def target_parts(files: int, params: Params) -> int:
    """About sqrt(n/2) parts, kept inside [min_parts, max_parts]."""
    return min(max(round(math.sqrt(files / 2)), params.min_parts), params.max_parts)


def undirected_weights(files: frozenset[str], graph: FileGraph) -> dict[tuple[str, str], float]:
    """Symmetric weights among `files`, merging the two directions of an edge."""
    weights: dict[tuple[str, str], float] = defaultdict(float)
    for (src, dst), edge in graph.edges.items():
        if src in files and dst in files and src != dst:
            weights[tuple(sorted((src, dst)))] += edge.weight
    return dict(weights)


def find_hubs(files: frozenset[str], graph: FileGraph, params: Params) -> frozenset[str]:
    """High fan-in files are shared libraries: badges, not arrows (DESIGN.md 13.1)."""
    fan_in: dict[str, set[str]] = defaultdict(set)
    for (src, dst) in graph.edges:
        if src in files and dst in files and src != dst:
            fan_in[dst].add(src)
    threshold = max(params.hub_min_fan_in, params.hub_share * len(files))
    return frozenset(f for f, sources in fan_in.items() if len(sources) >= threshold)


def _leiden(
    nodes: list[str], weights: dict[tuple[str, str], float], resolution: float, params: Params,
    initial: dict[str, int] | None, fixed: frozenset[str],
) -> list[int]:
    index = {file: i for i, file in enumerate(nodes)}
    keys = sorted(weights)
    graph = ig.Graph(n=len(nodes), edges=[(index[a], index[b]) for a, b in keys], directed=False)
    graph.es["weight"] = [weights[key] for key in keys]
    membership = None
    if initial is not None:
        # The partition constructor wants contiguous labels.
        remap = {label: i for i, label in enumerate(sorted({initial.get(file, 0) for file in nodes}))}
        membership = [remap[initial.get(file, 0)] for file in nodes]
    partition = leidenalg.CPMVertexPartition(
        graph, weights="weight", resolution_parameter=resolution, initial_membership=membership
    )
    optimiser = leidenalg.Optimiser()
    optimiser.set_rng_seed(params.seed)
    # Only optimise_partition honours fixed membership; find_partition does not.
    optimiser.optimise_partition(
        partition, n_iterations=-1,
        is_membership_fixed=[file in fixed for file in nodes] if fixed else None,
    )
    return list(partition.membership)


def _resolution(nodes: list[str], weights: dict[tuple[str, str], float], params: Params,
                initial: dict[str, int] | None, fixed: frozenset[str]) -> float:
    """The middle of the resolution range that yields the target number of parts."""
    target = target_parts(len(nodes), params)
    step = (params.resolution_high / params.resolution_low) ** (1 / max(params.resolution_points - 1, 1))
    grid = [params.resolution_low * step**i for i in range(params.resolution_points)]
    counts = [(len(set(_leiden(nodes, weights, r, params, initial, fixed))), r) for r in grid]
    best_count = min(counts, key=lambda pair: (abs(pair[0] - target), pair[0] < target))[0]
    candidates = [r for count, r in counts if count == best_count]
    return candidates[len(candidates) // 2]


def cluster_files(
    files: frozenset[str], graph: FileGraph, params: Params, hubs: frozenset[str],
    initial: dict[str, int] | None = None, fixed: frozenset[str] = frozenset(),
) -> dict[str, int]:
    """Community label per file. A small unit is one community (0); hubs and
    files with no connections stay unclustered (-1)."""
    inner = sorted(files - hubs)
    weights = undirected_weights(frozenset(inner), graph)
    connected = sorted({file for key in weights for file in key})
    if not connected or len(connected) < params.small_unit_files:
        return {file: 0 for file in files}
    resolution = _resolution(connected, weights, params, initial, fixed)
    membership = _leiden(connected, weights, resolution, params, initial, fixed)
    labels = {file: -1 for file in files}
    labels.update(zip(connected, membership))
    return labels
