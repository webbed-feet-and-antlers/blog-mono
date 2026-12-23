"""The whole pipeline for one ref: extract, model, store."""

from __future__ import annotations

from pathlib import Path

from .extract import extract
from .git import GitRepo
from .model.assemble import build_snapshot
from .model.manifest import MANIFEST_PATH, Manifest, freeze
from .model.params import Params
from .snapshot import Snapshot
from .sources.types import FileGraphSource
from .store import SnapshotStore


def take_snapshot(
    repo: GitRepo, ref: str, scratch: Path, manifest_path: Path | None = None,
    params: Params | None = None, source: FileGraphSource | None = None,
) -> Snapshot:
    """The manifest named by `manifest_path` is applied even when the ref's own
    tree has none, so pins and names hold across branches."""
    manifest = Manifest.load(manifest_path) if manifest_path else None
    extraction = extract(repo, ref, scratch, source)
    snapshot = build_snapshot(extraction, params, manifest)
    return SnapshotStore(scratch).save(snapshot)


def write_manifest(
    repo: GitRepo, ref: str, scratch: Path, manifest_path: Path,
    params: Params | None = None, source: FileGraphSource | None = None,
) -> Manifest:
    """`blueprint freeze`: write down the identity of every box in the map."""
    previous = Manifest.load(manifest_path)
    snapshot = take_snapshot(repo, ref, scratch, manifest_path, params, source)
    manifest = freeze(snapshot, previous)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(manifest.to_yaml())
    return manifest


__all__ = ["MANIFEST_PATH", "take_snapshot", "write_manifest"]
