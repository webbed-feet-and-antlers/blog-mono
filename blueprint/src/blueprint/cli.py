"""The `blueprint` command line."""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

from .config import SCRATCH_DIR, Config
from .extract import extract
from .git import GitError, GitRepo
from .paths import is_test
from .sources.graphify import GraphifyError
from .sources.types import FileGraphSource

FACT_KINDS = ("deployable", "package_root", "route", "outbound_call", "external_use")


def _ref_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--ref", default="HEAD", help="branch, tag or commit (default: HEAD)")
    parser.add_argument("--repo", type=Path, help="repository root (default: discovered from cwd)")
    parser.add_argument("--scratch", type=Path, help="scratch directory (default: <repo>/.blueprint)")


def _config(args: argparse.Namespace) -> Config:
    if args.repo:
        return Config(args.repo, args.scratch or args.repo / SCRATCH_DIR)
    base = Config.discover()
    return Config(base.repo_root, args.scratch or base.scratch)


def _facts(args: argparse.Namespace, source: FileGraphSource | None) -> int:
    config = _config(args)
    result = extract(GitRepo(config.repo_root), args.ref, config.scratch, source)
    tests = sum(1 for f in result.code_files if is_test(f))
    counts = Counter(f.kind for f in result.facts)
    print(
        f"{result.repo} @ {result.ref} ({result.commit[:8]}) · "
        f"source {result.source} {result.source_version}"
    )
    print(
        f"code files: {len(result.code_files)} ({tests} tests) · "
        f"file edges: {len(result.file_graph.edges)} · "
        f"external imports: {len(result.file_graph.external_imports)}"
    )
    print(" · ".join(f"{kind} {counts[kind]}" for kind in FACT_KINDS if counts[kind]) or "no facts")
    if result.gaps:
        print("gaps:")
        for gap in result.gaps:
            print(f"  {gap.adapter}: {gap.reason} ({', '.join(gap.files)})")
    else:
        print("gaps: none")
    return 0


def main(argv: list[str] | None = None, source: FileGraphSource | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="blueprint", description="Read-only architecture maps of a git ref."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    _ref_args(commands.add_parser("facts", help="extract one ref and print what was found"))
    args = parser.parse_args(argv)
    try:
        return {"facts": _facts}[args.command](args, source)
    except (GitError, GraphifyError) as exc:
        print(f"blueprint: {exc}", file=sys.stderr)
        return 2
