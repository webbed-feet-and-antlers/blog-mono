"""Graphify behind a thin, version-pinned shim."""

from __future__ import annotations

import importlib.metadata
import json
import subprocess
from collections.abc import Callable, Sequence
from pathlib import Path

from ..paths import DEFAULT_EXCLUDES, is_code
from .types import CALL_WEIGHT, IMPORT_WEIGHT, INFERRED_DEFAULT, FileEdge, FileGraph, FileGraphSource

# Symbol relations that link two files once their endpoints are collapsed.
_CALL_RELATIONS = frozenset({"calls", "indirect_call", "invokes"})
_IMPORT_RELATIONS = frozenset(
    {"imports", "imports_from", "dynamic_import", "re_exports", "inherits", "extends", "uses"}
)


class GraphifyError(RuntimeError):
    """Graphify could not be run or produced something we cannot read."""


class GraphFormatError(GraphifyError):
    """The graph file does not have the shape the shim was written against."""


def run_graphify(tree: Path, out_dir: Path) -> subprocess.CompletedProcess:
    """Run Graphify's CLI (it is on PATH inside `uv run`).

    `--code-only` is not optional: without it Graphify sends documents to an
    LLM whenever a provider key is in the environment.
    """
    try:
        return subprocess.run(
            ["graphify", "extract", str(tree), "--code-only", "--no-cluster", "--out", str(out_dir)],
            capture_output=True,
            text=True,
            shell=False,
        )
    except FileNotFoundError as exc:
        raise GraphifyError("the graphify CLI is not on PATH; run Blueprint through `uv run`") from exc


Runner = Callable[[Path, Path], subprocess.CompletedProcess]


def _is_external(node: dict | None) -> bool:
    return bool(node) and (node.get("external") is True or str(node.get("id", "")).startswith("ref_"))


def _source_file(node: dict | None) -> str | None:
    value = (node or {}).get("source_file")
    return value if isinstance(value, str) and value else None


def collapse(graph: dict, exclude: Sequence[str] = DEFAULT_EXCLUDES) -> FileGraph:
    """Collapse Graphify's symbol graph to a weighted file graph.

    Graphify's contract as observed (0.9.132): `nodes` and `edges`; code nodes
    carry `source_file` and `source_location`; external packages and bare
    modules are nodes marked `external`. Ids are path-derived and change on a
    rename, so nothing here keeps them.
    """
    try:
        nodes, edges = graph["nodes"], graph["edges"]
    except (KeyError, TypeError) as exc:
        raise GraphFormatError(
            f"not a Graphify graph: missing {exc} (expected 'nodes' and 'edges')"
        ) from exc
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise GraphFormatError("not a Graphify graph: 'nodes' and 'edges' must be lists")

    by_id = {n["id"]: n for n in nodes if isinstance(n, dict) and "id" in n}
    out = FileGraph()
    for node in nodes:
        path = _source_file(node)
        if node.get("file_type") != "code" or not path or _is_external(node):
            continue
        # Graphify calls JSON "code" too; Blueprint's own definition decides.
        if is_code(path) and not any(path.startswith(prefix) for prefix in exclude):
            out.files.add(path)

    for edge in edges:
        src = by_id.get(edge.get("source"))
        src_file = _source_file(src)
        if not src_file or src_file not in out.files:
            continue
        relation = edge.get("relation")
        target_id = edge.get("target")
        if relation == "contains":
            out.symbols[src_file] = out.symbols.get(src_file, 0) + 1
            continue
        if relation not in _CALL_RELATIONS and relation not in _IMPORT_RELATIONS:
            continue
        target = by_id.get(target_id)
        if _is_external(target):
            package = target.get("label") or str(target_id)[4:]
            out.external_imports.setdefault(src_file, set()).add(package)
            continue
        dst_file = _source_file(target)
        if not dst_file or dst_file not in out.files or dst_file == src_file:
            continue
        score = 1.0
        if edge.get("confidence", "EXTRACTED") != "EXTRACTED":
            score = edge.get("confidence_score") or INFERRED_DEFAULT
        file_edge = out.edges.setdefault((src_file, dst_file), FileEdge(src_file, dst_file))
        if relation in _CALL_RELATIONS:
            file_edge.calls += 1
            file_edge.weight += CALL_WEIGHT * score
        else:
            file_edge.imports += 1
            file_edge.weight += IMPORT_WEIGHT * score
    return out


class GraphifyShim(FileGraphSource):
    """Run Graphify and read back a file graph.

    `tree` must be a throwaway copy (we write a `.graphifyignore` into it) and
    `out_dir` a scratch directory: Graphify writes `graphify-out/`, cache
    included, there.
    """

    name = "graphify"

    def __init__(
        self,
        out_dir: Path,
        runner: Runner | None = None,
        exclude: Sequence[str] = DEFAULT_EXCLUDES,
    ) -> None:
        self.out_dir = out_dir
        self._runner = runner or run_graphify
        self._exclude = tuple(exclude)
        self.version = importlib.metadata.version("graphifyy")

    def file_graph(self, tree: Path) -> FileGraph:
        (tree / ".graphifyignore").write_text("".join(f"{p}\n" for p in self._exclude))
        proc = self._runner(tree, self.out_dir)
        if proc.returncode != 0:
            raise GraphifyError(
                f"graphify extract failed (exit {proc.returncode}): {proc.stderr.strip()}"
            )
        path = self.out_dir / "graphify-out" / "graph.json"
        try:
            graph = json.loads(path.read_text())
        except FileNotFoundError as exc:
            raise GraphifyError(f"graphify wrote no graph.json at {path}") from exc
        return collapse(graph, self._exclude)
