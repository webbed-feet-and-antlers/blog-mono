"""Shared fixtures: real throwaway git repositories and source trees."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest


def git(*args: str, cwd: Path) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout.strip()


def write_tree(root: Path, files: dict[str, str | None]) -> None:
    """Create or overwrite files; a None body deletes the file."""
    for rel, body in files.items():
        path = root / rel
        if body is None:
            path.unlink(missing_ok=True)
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body)


@pytest.fixture
def make_repo(tmp_path: Path):
    """Build a real git repository from a list of commits ({path: body})."""

    def _make(commits: list[dict[str, str | None]], remote: str | None = None) -> tuple[Path, list[str]]:
        root = tmp_path / f"repo{len(list(tmp_path.glob('repo*'))) + 1}"
        root.mkdir()
        git("init", "-q", "-b", "main", cwd=root)
        git("config", "user.email", "test@example.com", cwd=root)
        git("config", "user.name", "Test", cwd=root)
        if remote:
            git("remote", "add", "origin", remote, cwd=root)
        shas = []
        for n, files in enumerate(commits, start=1):
            write_tree(root, files)
            git("add", "-A", cwd=root)
            git("commit", "-q", "-m", f"commit {n}", cwd=root)
            shas.append(git("rev-parse", "HEAD", cwd=root))
        return root, shas

    return _make


@pytest.fixture
def make_tree(tmp_path: Path):
    """Build a plain directory tree from {path: body} (no git)."""

    def _make(files: dict[str, str]) -> Path:
        root = tmp_path / "tree"
        root.mkdir()
        write_tree(root, files)
        return root

    return _make
