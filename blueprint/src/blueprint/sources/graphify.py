"""Graphify behind a thin, version-pinned shim."""

from __future__ import annotations

import importlib.metadata
import json
import re
import subprocess
from collections.abc import Callable, Sequence
from pathlib import Path

from ..paths import DEFAULT_EXCLUDES, is_code, is_test
from ..snapshot import CodeFile, CodeFileLink, CodeGraph, CodeLink, CodeSymbol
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


def _nodes_and_edges(graph: dict) -> tuple[list, list]:
    try:
        nodes, edges = graph["nodes"], graph["edges"]
    except (KeyError, TypeError) as exc:
        raise GraphFormatError(
            f"not a Graphify graph: missing {exc} (expected 'nodes' and 'edges')"
        ) from exc
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise GraphFormatError("not a Graphify graph: 'nodes' and 'edges' must be lists")
    return nodes, edges


def collapse(graph: dict, exclude: Sequence[str] = DEFAULT_EXCLUDES) -> FileGraph:
    """Collapse Graphify's symbol graph to a weighted file graph.

    Graphify's contract as observed (0.9.132): `nodes` and `edges`; code nodes
    carry `source_file` and `source_location`; external packages and bare
    modules are nodes marked `external`. Ids are path-derived and change on a
    rename, so nothing here keeps them.
    """
    nodes, edges = _nodes_and_edges(graph)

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


# What a symbol is declared inside; `contains` is a function inside another one.
_PARENT_RELATIONS = frozenset({"method", "contains"})
# Kept between symbols: calls, what a class is built on, and what it uses of another.
_SYMBOL_RELATIONS = _CALL_RELATIONS | {"inherits", "extends", "uses"}
_LINE = re.compile(r"L(\d+)\Z")
_MAX_DEPTH = 16  # names are read up through what declares them; this stops a cycle


def _name(label: str) -> str:
    """Graphify writes a method as `.decide()` and a function as `decide()`."""
    return label.strip().removeprefix(".").removesuffix("()")


def _line_number(value: object) -> int | None:
    match = _LINE.fullmatch(str(value or ""))
    return int(match.group(1)) if match else None


def _sites(edge: dict) -> list[int]:
    """Every line the edge was seen on, the first and the ones in `also_seen`."""
    found = [_line_number(edge.get("source_location"))]
    found += [_line_number(seen.get("source_location")) for seen in edge.get("also_seen") or []]
    return sorted({line for line in found if line})


def _line_count(path: Path) -> int:
    try:
        return len(path.read_bytes().splitlines())
    except OSError:
        return 0


def _confidence(edge: dict) -> float:
    """1.0 when read from the code; what Graphify gave it when it was inferred."""
    if edge.get("confidence", "EXTRACTED") == "EXTRACTED":
        return 1.0
    return edge.get("confidence_score") or INFERRED_DEFAULT


def symbol_graph(
    graph: dict, exclude: Sequence[str] = DEFAULT_EXCLUDES, lines: Callable[[str], int] | None = None
) -> CodeGraph:
    """What the files hold, read from the graph before `collapse()` folds it.

    Every function and class is kept with its line, the class or function it is
    declared in, and the calls between them, the ones inside one file included,
    each with the lines it is made on. A call to something outside the tree is
    kept as a name. Graphify follows a call written as a plain name or `self.x()`;
    one made through a variable is not in the graph at all, so it is not here.

    `lines` says how long a file is; the archived tree is gone by the time a
    snapshot is assembled, so the count is taken while it is still there.
    """
    nodes, edges = _nodes_and_edges(graph)
    by_id = {n["id"]: n for n in nodes if isinstance(n, dict) and "id" in n}

    def source_path(node: dict) -> str | None:
        path = _source_file(node)
        if (
            node.get("file_type") != "code"
            or not path
            or _is_external(node)
            or not is_code(path)
            or is_test(path)
            or any(path.startswith(prefix) for prefix in exclude)
        ):
            return None
        return path

    symbol_of: dict[str, str] = {}  # node id -> file, for the functions and classes
    module_of: dict[str, str] = {}  # node id -> file, for the node that stands for a file
    for node in nodes:
        path = source_path(node)
        if not path:
            continue
        if node.get("_callable"):
            symbol_of[node["id"]] = path
        # The node that stands for a file is at line 1 and declares nothing callable. Its label
        # is its basename, or a path, or its whole path: not something to recognise it by.
        elif node.get("source_location") == "L1":
            module_of[node["id"]] = path

    parent_of: dict[str, str] = {}
    for edge in edges:
        if edge.get("relation") in _PARENT_RELATIONS:
            outer, inner = edge.get("source"), edge.get("target")
            if outer in symbol_of and inner in symbol_of and outer != inner:
                parent_of[inner] = outer

    names = {node_id: _name(by_id[node_id].get("label") or node_id) for node_id in symbol_of}

    def qualified(node_id: str) -> str:
        chain = [node_id]
        while chain[-1] in parent_of and len(chain) < _MAX_DEPTH:
            chain.append(parent_of[chain[-1]])
        return ".".join(names[step] for step in reversed(chain))

    # "<file>#<name>": the name runs through what it is declared in, "Engine.decide".
    ids = {node_id: f"{path}#{qualified(node_id)}" for node_id, path in symbol_of.items()}

    docs: dict[str, str] = {}  # node id -> the docstring, as Graphify summarised it
    for edge in edges:
        if edge.get("relation") == "rationale_for" and edge.get("target") not in docs:
            summary = by_id.get(edge.get("source"), {}).get("label")
            if summary:
                docs[edge.get("target")] = summary

    def symbol(node_id: str, path: str) -> CodeSymbol:
        outer = parent_of.get(node_id)
        return CodeSymbol(
            id=ids[node_id], file=path, name=names[node_id], line=_line_number(by_id[node_id].get("source_location")) or 0,
            kind=(
                "method" if outer and by_id[outer].get("_callable_class")
                else "class" if by_id[node_id].get("_callable_class")
                else "function"
            ),
            owner=ids[outer] if outer else None,
            doc=docs.get(node_id, ""),
        )

    held = set(module_of.values()) | set(symbol_of.values())
    doc_of = {path: docs[module_id] for module_id, path in module_of.items() if module_id in docs}
    files = [
        CodeFile(path=path, lines=lines(path) if lines else 0, doc=doc_of.get(path, ""))
        for path in sorted(held)
    ]

    def endpoint(node_id: object) -> tuple[str, bool] | None:
        """A symbol id or a file path, and whether it is outside the tree: None to drop the link."""
        if node_id in ids:
            return ids[node_id], False
        node = by_id.get(node_id)
        if node is None:
            return None
        path = _source_file(node)
        if _is_external(node) or not path:
            return node.get("label") or str(node_id), True
        return (path, False) if path in held else None

    links: dict[tuple[str, str, str], CodeLink] = {}
    for edge in edges:
        if edge.get("relation") not in _SYMBOL_RELATIONS:
            continue
        src = ids.get(edge.get("source")) or module_of.get(edge.get("source"))
        dst = endpoint(edge.get("target"))
        if src and dst is not None:
            links.setdefault(
                (src, *dst, edge["relation"]),
                CodeLink(
                    src=src, dst=dst[0], relation=edge["relation"], external=dst[1],
                    lines=_sites(edge), context=edge.get("context") or "", confidence=_confidence(edge),
                ),
            )

    # By id: a name declared twice, as an overload is, is one symbol, at its first line.
    symbols: dict[str, CodeSymbol] = {}
    declared = sorted(
        (symbol(node_id, path) for node_id, path in symbol_of.items()), key=lambda s: (s.file, s.line, s.name)
    )
    for item in declared:
        symbols.setdefault(item.id, item)

    return CodeGraph(
        files=files,
        symbols=list(symbols.values()),
        links=sorted(links.values(), key=lambda link: (link.src, link.dst, link.relation)),
    )


def file_links(graph: FileGraph) -> list[CodeFileLink]:
    """The imports and calls between the files, as the file graph already counts them."""
    return [
        CodeFileLink(src=src, dst=dst, calls=edge.calls, imports=edge.imports)
        for (src, dst), edge in sorted(graph.edges.items())
        if not is_test(src) and not is_test(dst)
    ]


def file_facts(code: CodeGraph, files: FileGraph) -> CodeGraph:
    """The code graph completed from the file graph: what each file imports from
    outside the tree, and the imports and calls between files."""
    packages = {path: sorted(names) for path, names in files.external_imports.items()}
    return code.model_copy(
        update={
            "files": [file.model_copy(update={"packages": packages.get(file.path, [])}) for file in code.files],
            "file_links": file_links(files),
        }
    )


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
        out = collapse(graph, self._exclude)
        out.code = file_facts(
            symbol_graph(graph, self._exclude, lines=lambda rel: _line_count(tree / rel)), out
        )
        return out
