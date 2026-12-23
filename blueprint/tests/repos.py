"""A tiny repository and a Graphify stand-in shared by several test modules."""

from pathlib import Path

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
