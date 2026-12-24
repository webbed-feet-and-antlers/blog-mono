"""Read-only git queries. Nothing here writes to a repository."""

from __future__ import annotations

import re
import subprocess
import tarfile
from dataclasses import dataclass
from pathlib import Path

_SHA = re.compile(r"[0-9a-f]{40}\Z")


class GitError(RuntimeError):
    """A git command failed."""


class RefNotFound(GitError):
    """A ref that does not resolve to a commit in this repository."""


@dataclass(frozen=True)
class FileChange:
    status: str  # A added, M modified, D deleted, R renamed
    path: str
    old_path: str | None = None


@dataclass(frozen=True)
class Commit:
    sha: str
    files: tuple[str, ...]


@dataclass(frozen=True)
class Ref:
    name: str
    sha: str
    date: str


class GitRepo:
    def __init__(self, root: Path) -> None:
        self.root = root

    def run(self, *args: str) -> str:
        proc = subprocess.run(
            ["git", "-C", str(self.root), *args], capture_output=True, text=True
        )
        if proc.returncode != 0:
            raise GitError(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
        return proc.stdout

    def rev_parse(self, ref: str) -> str:
        proc = subprocess.run(
            ["git", "-C", str(self.root), "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise RefNotFound(
                f"unknown ref {ref!r}; run `git fetch` if it is a remote branch"
            )
        return proc.stdout.strip()

    def name(self) -> str:
        """Repository name: the origin remote's last path segment, else the directory."""
        proc = subprocess.run(
            ["git", "-C", str(self.root), "remote", "get-url", "origin"],
            capture_output=True,
            text=True,
        )
        url = proc.stdout.strip()
        if url:
            name = url.rsplit("/", 1)[-1].removesuffix(".git")
            if name:
                return name
        return self.root.name

    def archive(self, sha: str, dest: Path) -> None:
        """Unpack the committed tree of `sha` into `dest` (never the working copy)."""
        dest.mkdir(parents=True, exist_ok=True)
        proc = subprocess.Popen(
            ["git", "-C", str(self.root), "archive", "--format=tar", sha],
            stdout=subprocess.PIPE,
        )
        # filter="data" rejects absolute paths, "..", links out and device nodes.
        with tarfile.open(fileobj=proc.stdout, mode="r|") as tar:
            tar.extractall(dest, filter="data")
        proc.stdout.close()
        if proc.wait() != 0:
            raise GitError(f"git archive {sha} failed")

    def show(self, sha: str, path: str) -> str:
        """The content of one file as it was committed in `sha`, never the working copy's."""
        if not _SHA.fullmatch(sha):
            raise GitError(f"not a commit id: {sha!r}")
        return self.run("show", f"{sha}:{path}")

    def head_ref(self) -> str:
        """The checked-out branch, or HEAD when detached."""
        proc = subprocess.run(
            ["git", "-C", str(self.root), "symbolic-ref", "--quiet", "--short", "HEAD"],
            capture_output=True, text=True,
        )
        return proc.stdout.strip() if proc.returncode == 0 else "HEAD"

    def list_refs(self) -> list[Ref]:
        """Branches (local and remote) and tags, by name."""
        out = self.run(
            "for-each-ref",
            "--format=%(refname:short)%09%(objectname)%09%(committerdate:iso8601)",
            "refs/heads", "refs/remotes", "refs/tags",
        )
        refs = []
        for line in out.splitlines():
            name, sha, date = (line.split("\t") + ["", ""])[:3]
            if not name.endswith("/HEAD"):
                refs.append(Ref(name, sha, date))
        return sorted(refs, key=lambda ref: ref.name)

    def merge_base(self, a: str, b: str) -> str:
        return self.run("merge-base", a, b).strip()

    def changed_files(self, base: str, head: str) -> list[FileChange]:
        """Paths that differ between two commits, with renames detected."""
        changes = []
        for line in self.run("diff", "--name-status", "-M", base, head).splitlines():
            parts = line.split("\t")
            if parts[0][:1] in ("R", "C"):
                changes.append(FileChange(parts[0][0], parts[2], parts[1]))
            else:
                changes.append(FileChange(parts[0], parts[1]))
        return changes

    def recent_commits(self, n: int) -> list[Commit]:
        """The last `n` commits, newest first, each with the files it touched."""
        commits: list[Commit] = []
        sha: str | None = None
        files: list[str] = []
        for line in self.run("log", "-n", str(n), "--name-only", "--format=%H").splitlines():
            if _SHA.fullmatch(line):
                if sha and files:
                    commits.append(Commit(sha, tuple(sorted(files))))
                sha, files = line, []
            elif line:
                files.append(line)
        if sha and files:
            commits.append(Commit(sha, tuple(sorted(files))))
        return commits
