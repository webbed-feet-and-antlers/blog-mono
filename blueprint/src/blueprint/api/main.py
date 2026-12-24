"""The local API. One process serves the API and, once built, the SPA."""

from __future__ import annotations

import asyncio
from collections import Counter
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import __version__
from ..config import Config
from ..git import GitError, GitRepo, RefNotFound
from ..model.manifest import MANIFEST_PATH
from ..pipeline import diff_refs, fresh_snapshot, take_snapshot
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
