"""The local API. One process serves the API and, once built, the SPA."""

from __future__ import annotations

import asyncio
from collections import Counter
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import __version__
from ..config import Config
from ..git import GitError, GitRepo, RefNotFound
from ..model.manifest import MANIFEST_PATH
from ..pipeline import diff_refs, fresh_snapshot, take_snapshot
from ..read import declared_at
from ..snapshot import Snapshot
from ..sources.graphify import GraphifyError
from ..sources.types import FileGraphSource
from ..store import SnapshotNotFound, SnapshotStore
from .state import State


class ExtractRequest(BaseModel):
    ref: str = "HEAD"


class StateIn(BaseModel):
    last_seen: dict[str, str] = {}


# src/blueprint/api/main.py → <project>/frontend/dist, where `npm run build` puts the SPA.
FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"
# Lines of a file served at once: as much as the inspector shows before it asks for more.
SOURCE_LINES = 200


def summary(snapshot: Snapshot) -> dict:
    """What the ref picker and the snapshot list need, without the whole map."""
    return {
        "commit": snapshot.commit,
        "ref": snapshot.ref,
        "repo": snapshot.repo,
        "generated_at": snapshot.generated_at,
        "counts": dict(Counter(node.kind for node in snapshot.nodes)),
        "edges": len(snapshot.edges),
        "coverage": {
            "code_files": snapshot.coverage.code_files,
            "tests": snapshot.coverage.tests,
            "assigned": snapshot.coverage.assigned,
            "unparsed": len(snapshot.coverage.unparsed),
            "unassigned": sum(len(files) for files in snapshot.unassigned.values()),
        },
        "gaps": snapshot.gaps,
    }


def create_app(
    config: Config, source: FileGraphSource | None = None, frontend_dist: Path | None = None
) -> FastAPI:
    repo = GitRepo(config.repo_root)
    manifest = config.repo_root / MANIFEST_PATH
    store = SnapshotStore(config.scratch)
    state = State(config.scratch / "state.json")
    dist = frontend_dist if frontend_dist is not None else FRONTEND_DIST

    app = FastAPI(title="Blueprint", version=__version__)
    app.state.config = config

    @app.get("/api/health")
    async def health() -> dict:
        return {"status": "ok"}

    @app.get("/api/repo")
    async def repo_info() -> dict:
        return {
            "name": repo.name(), "root": str(config.repo_root),
            "head_ref": repo.head_ref(), "head": repo.rev_parse("HEAD"),
            "manifest": manifest.is_file(),
        }

    @app.get("/api/refs")
    async def refs(query: str = "") -> list[dict]:
        return [
            {"name": ref.name, "sha": ref.sha, "date": ref.date}
            for ref in repo.list_refs() if query.lower() in ref.name.lower()
        ][:300]

    @app.get("/api/snapshots")
    async def snapshots() -> list[dict]:
        return [summary(snapshot) for snapshot in store.list()]

    @app.post("/api/extract")
    async def extract(request: ExtractRequest) -> dict:
        # Extraction takes seconds and blocks; keep the event loop free.
        snapshot = await asyncio.to_thread(
            take_snapshot, repo, request.ref, config.scratch, manifest, None, source
        )
        return summary(snapshot)

    @app.get("/api/snapshots/{commit}")
    async def snapshot(commit: str) -> Snapshot:
        # A stored map made by an earlier pipeline is taken again here, which takes seconds.
        return await asyncio.to_thread(fresh_snapshot, repo, commit, config.scratch, manifest, None, source)

    @app.get("/api/diff")
    async def diff(base: str, head: str, merge_base: bool = False):
        base_ref = base
        if base == "last_seen":
            base_ref = state.last_seen(repo.name())
            if not base_ref:
                raise HTTPException(status_code=409, detail="nothing has been marked seen yet")
        return await asyncio.to_thread(
            diff_refs, repo, base_ref, head, config.scratch, manifest, merge_base, None, source
        )

    @app.get("/api/state")
    async def get_state() -> dict:
        return {"last_seen": state.all()}

    def code_file(commit: str, path: str) -> Snapshot:
        """The map of `commit`, having checked that `path` is one of its code files.

        That is what keeps the two reads below to the map: nothing outside its
        files can be asked for, and the content comes from the commit, never
        from the working copy.
        """
        snapshot = store.load(commit)
        if not snapshot.code or path not in {file.path for file in snapshot.code.files}:
            raise HTTPException(status_code=404, detail=f"{path!r} is not a code file of this map")
        return snapshot

    @app.get("/api/snapshots/{commit}/source")
    async def file_source(
        commit: str, path: str, start: int = Query(1, ge=1), end: int | None = Query(None, ge=1)
    ) -> dict:
        """Lines of a file of the commit, numbered from 1, at most SOURCE_LINES at a time."""
        if end is not None and end < start:
            raise HTTPException(status_code=422, detail="`end` comes before `start`")
        snapshot = await asyncio.to_thread(code_file, commit, path)
        text = await asyncio.to_thread(repo.show, snapshot.commit, path)
        lines = text.splitlines()
        first = min(start, max(len(lines), 1))
        last = min(end if end is not None else len(lines), len(lines), first + SOURCE_LINES - 1)
        return {
            "path": path, "commit": snapshot.commit, "from": first, "to": last, "total": len(lines),
            "lines": lines[first - 1 : last],
        }

    @app.get("/api/snapshots/{commit}/symbol")
    async def symbol(commit: str, path: str, line: int = Query(1, ge=1)) -> dict:
        """The function or class that starts on a line: its whole docstring, and where it ends."""
        snapshot = await asyncio.to_thread(code_file, commit, path)
        text = await asyncio.to_thread(repo.show, snapshot.commit, path)
        found = declared_at(path, text, line)
        if found is None:
            raise HTTPException(status_code=404, detail=f"no function or class starts at {path}:{line}")
        following = [s.line for s in snapshot.code.symbols if s.file == path and s.line > line] if snapshot.code else []
        # Where the language does not say, it ends where the next declaration begins.
        end = found.end_line if found.end_line is not None else (min(following) - 1 if following else len(text.splitlines()))
        return {"path": path, "line": line, "kind": found.kind, "doc": found.doc, "end_line": max(end, line)}

    @app.put("/api/state")
    async def put_state(body: StateIn) -> dict:
        state.set(body.last_seen)
        return {"last_seen": state.all()}

    # The built SPA, once `npm run build` has produced it (mirrors study-app).
    if dist.is_dir():
        index = dist / "index.html"
        assets = dist / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=assets), name="assets")

        @app.get("/{spa_path:path}", include_in_schema=False)
        async def serve_spa(spa_path: str):
            if spa_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            candidate = dist / spa_path
            if spa_path and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(index)

    # Errors as readable JSON: the most specific registered class wins.
    def _error(status: int):
        async def handler(_request, exc: Exception):
            return JSONResponse(status_code=status, content={"detail": str(exc)})
        return handler

    app.add_exception_handler(RefNotFound, _error(404))
    app.add_exception_handler(SnapshotNotFound, _error(404))
    app.add_exception_handler(GitError, _error(500))
    app.add_exception_handler(GraphifyError, _error(500))

    return app
