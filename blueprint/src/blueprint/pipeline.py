"""The whole pipeline for one ref: extract, model, store."""

from __future__ import annotations

from pathlib import Path

from .diff import Diff, diff_snapshots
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


def ensure_snapshot(
    repo: GitRepo, ref: str, scratch: Path, manifest_path: Path | None = None,
    params: Params | None = None, source: FileGraphSource | None = None,
) -> Snapshot:
    """Take the snapshot for `ref` unless this commit already has one."""
    sha = repo.rev_parse(ref)
    store = SnapshotStore(scratch)
    if store.path(sha).is_file():
        return store.load(sha)
    return take_snapshot(repo, ref, scratch, manifest_path, params, source)


def diff_refs(
    repo: GitRepo, base_ref: str, head_ref: str, scratch: Path, manifest_path: Path | None = None,
    merge_base: bool = False, params: Params | None = None, source: FileGraphSource | None = None,
) -> Diff:
    """With `merge_base`, the comparison starts where the head ref left the
    base ref, so whatever the base ref gained since is not shown as a change."""
    head_sha = repo.rev_parse(head_ref)
    base_sha = repo.merge_base(base_ref, head_sha) if merge_base else repo.rev_parse(base_ref)
    base = ensure_snapshot(repo, base_sha, scratch, manifest_path, params, source)
    head = ensure_snapshot(repo, head_sha, scratch, manifest_path, params, source)
    changes = repo.changed_files(base_sha, head_sha)
    renames = {c.old_path: c.path for c in changes if c.old_path}
    result = diff_snapshots(base, head, renames, [(c.status, c.path) for c in changes])
    # Say the refs the user named, not the commits they resolved to.
    result.base_ref = f"merge-base({base_ref}, {head_ref})" if merge_base else base_ref
    result.head_ref = head_ref
    return result


__all__ = ["MANIFEST_PATH", "diff_refs", "take_snapshot", "write_manifest"]
