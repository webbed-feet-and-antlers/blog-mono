"""One pass over a commit: archive it, read it with every adapter, report gaps."""

from __future__ import annotations

import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from .adapters.base import Fact, Gap
from .adapters.deploy import DeployAdapter
from .adapters.externals import ExternalsAdapter
from .adapters.http_clients import ClientsAdapter
from .adapters.http_routes import RoutesAdapter
from .adapters.packages import PackagesAdapter
from .git import GitRepo
from .paths import is_test, walk_all, walk_code
from .sources.graphify import GraphifyShim
from .sources.types import FileGraph, FileGraphSource

_SHA = re.compile(r"[0-9a-f]{40}\Z")


@dataclass
class Extraction:
    """Everything read from one commit, before any of it becomes boxes."""

    repo: str
    ref: str
    commit: str
    code_files: list[str]  # repo-relative, tests included
    file_graph: FileGraph
    facts: list[Fact]
    gaps: list[Gap]
    source: str
    source_version: str
    # Every file the commit holds, prose included: a manifest may cite any of them.
    tree_files: list[str] = field(default_factory=list)


def extract(
    repo: GitRepo, ref: str, scratch: Path, source: FileGraphSource | None = None
) -> Extraction:
    """Work on a throwaway `git archive` copy of the commit, never the checkout."""
    sha = repo.rev_parse(ref)
    if not _SHA.fullmatch(sha):
        raise ValueError(f"not a commit id: {sha!r}")
    tree = scratch / "trees" / sha
    if tree.exists():
        shutil.rmtree(tree)
    repo.archive(sha, tree)
    try:
        code_files = walk_code(tree)
        tree_files = walk_all(tree)
        shim = source or GraphifyShim(out_dir=scratch / "graphify" / sha)
        graph = shim.file_graph(tree)
        facts = [
            *DeployAdapter().extract(tree).facts,
            *PackagesAdapter().extract(tree).facts,
            *RoutesAdapter().extract(tree).facts,
            *ClientsAdapter().extract(tree).facts,
        ]
        facts.extend(ExternalsAdapter.default().extract(tree, graph.external_imports).facts)
        gaps = _gaps(code_files, graph, facts)
    finally:
        shutil.rmtree(tree, ignore_errors=True)
    return Extraction(
        repo.name(), ref, sha, code_files, graph, facts, gaps, shim.name, shim.version, tree_files
    )


def _gaps(code_files: list[str], graph: FileGraph, facts: list[Fact]) -> list[Gap]:
    """What could not be read. A gap is shown, never a failed run."""
    gaps: list[Gap] = []
    unparsed = [f for f in code_files if not is_test(f) and f not in graph.files]
    if unparsed:
        gaps.append(
            Gap("graphify", f"{len(unparsed)} code file(s) with no symbols parsed", tuple(unparsed))
        )
    routes = {f.key for f in facts if f.kind == "route"}
    orphan_calls = [f for f in facts if f.kind == "outbound_call" and f.key not in routes]
    if orphan_calls:
        files = tuple(sorted({f.file for f in orphan_calls}))
        gaps.append(
            Gap("http", f"{len(orphan_calls)} client call(s) with no matching route", files)
        )
    return gaps
