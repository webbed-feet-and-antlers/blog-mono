"""A tiny repository and a Graphify stand-in shared by several test modules."""

from pathlib import Path

from blueprint.snapshot import CodeGraph
from blueprint.sources.types import FileGraph
REPO = {
    "svc/Dockerfile": "FROM python:3.13-slim\nWORKDIR /app\nCOPY src ./src\n",
    "svc/src/main.py": (
        "from fastapi import APIRouter\n"
        'router = APIRouter(prefix="/api/items")\n'
        "\n\n"
        '@router.get("/{item_id}")\n'
        "def get_item(): ...\n"
    ),
    "web/client.ts": (
        "export const get = (id) => request(`/api/items/${id}`);\n"
        'export const nope = () => request("/api/missing");\n'
    ),
    "web/package.json": '{"name": "web"}\n',
    "README.md": "hi\n",
}


class EmptySource:
    """Stands in for Graphify having parsed nothing."""

    name, version = "stub", "0"

    def file_graph(self, tree: Path) -> FileGraph:
        return FileGraph()


class SourceWithCode:
    """Stands in for Graphify having read the files down to what they declare."""

    name, version = "stub", "0"

    def __init__(self, code: CodeGraph) -> None:
        self.code = code

    def file_graph(self, tree: Path) -> FileGraph:
        return FileGraph(code=self.code)


def file_graph(files: list[str], edges: list[tuple[str, str, float]]) -> FileGraph:
    """A FileGraph built by hand: each edge is (source, target, weight)."""
    from blueprint.sources.types import FileEdge

    graph = FileGraph(files=set(files))
    for src, dst, weight in edges:
        graph.edges[(src, dst)] = FileEdge(src, dst, calls=1, weight=weight)
    return graph


ALPHA = [f"alpha/a{i}.py" for i in range(6)]
BETA = [f"beta/b{i}.py" for i in range(6)]


def ring(files: list[str], weight: float = 3.0) -> list[tuple[str, str, float]]:
    return [(files[i], files[(i + 1) % len(files)], weight) for i in range(len(files))]
