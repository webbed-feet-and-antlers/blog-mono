"""One snapshot per commit, written as JSON. Layout is not part of it."""

from __future__ import annotations

import json
import re
from pathlib import Path

from .snapshot import Snapshot

_SHA = re.compile(r"[0-9a-f]{40}\Z")


class SnapshotNotFound(LookupError):
    """No snapshot has been taken for that commit."""


class SnapshotStore:
    def __init__(self, scratch: Path) -> None:
        self.dir = scratch / "snapshots"

    def path(self, commit: str) -> Path:
        # The commit may come off a URL: only a commit id may name a file, so nothing can point out of the store.
        if not _SHA.fullmatch(commit):
            raise SnapshotNotFound(f"not a commit id: {commit!r}")
        return self.dir / f"{commit}.json"

    def save(self, snapshot: Snapshot) -> Snapshot:
        self.dir.mkdir(parents=True, exist_ok=True)
        target = self.path(snapshot.commit)
        # Write beside, then swap in, so a reader never sees a half-written file.
        temporary = target.with_suffix(".json.tmp")
        temporary.write_text(snapshot.model_dump_json())
        temporary.replace(target)
        return snapshot

    def load(self, commit: str) -> Snapshot:
        path = self.path(commit)
        if not path.is_file():
            raise SnapshotNotFound(f"no snapshot for commit {commit}")
        return Snapshot.model_validate(json.loads(path.read_text()))

    def list(self) -> list[Snapshot]:
        if not self.dir.is_dir():
            return []
        return [Snapshot.model_validate_json(path.read_text()) for path in sorted(self.dir.glob("*.json"))]
