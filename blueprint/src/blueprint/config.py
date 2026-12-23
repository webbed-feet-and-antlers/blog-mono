"""Where Blueprint reads and writes: the repository, and its scratch directory."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

SCRATCH_DIR = ".blueprint"


class NotARepository(RuntimeError):
    """No `.git` found at or above the starting directory."""


def find_repo_root(start: Path) -> Path:
    """Walk up to the nearest `.git` (a directory, or a file inside a worktree)."""
    for candidate in (start, *start.resolve().parents):
        if (candidate / ".git").exists():
            return candidate
    raise NotARepository(f"{start} is not inside a git repository; pass --repo")


@dataclass(frozen=True)
class Config:
    repo_root: Path
    scratch: Path

    @classmethod
    def discover(cls, start: Path | None = None) -> "Config":
        root = find_repo_root(start or Path.cwd())
        return cls(repo_root=root, scratch=root / SCRATCH_DIR)
