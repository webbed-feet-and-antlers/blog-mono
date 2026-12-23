"""The `blueprint` command line."""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

import uvicorn

from .api.main import create_app
from .config import SCRATCH_DIR, Config
from .extract import extract
from .git import GitError, GitRepo
from .model.manifest import MANIFEST_PATH
from .model.params import Params
from .paths import is_test
from .pipeline import diff_refs, take_snapshot, write_manifest
from .sources.graphify import GraphifyError
from .sources.types import FileGraphSource
from .store import SnapshotStore

FACT_KINDS = ("deployable", "package_root", "route", "outbound_call", "external_use")


def _ref_args(parser: argparse.ArgumentParser, manifest: bool = False) -> None:
    parser.add_argument("--ref", default="HEAD", help="branch, tag or commit (default: HEAD)")
    parser.add_argument("--repo", type=Path, help="repository root (default: discovered from cwd)")
    parser.add_argument("--scratch", type=Path, help=f"scratch directory (default: <repo>/{SCRATCH_DIR})")
    if manifest:
        parser.add_argument("--manifest", type=Path, help=f"declared model (default: <repo>/{MANIFEST_PATH})")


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


def _print_summary(snapshot, config: Config, path: Path | None = None) -> None:
    counts = Counter(node.kind for node in snapshot.nodes)
    coverage = snapshot.coverage
    print(
        f"{snapshot.repo} @ {snapshot.ref} ({snapshot.commit[:8]}) · "
        f"{counts['system']} systems · {counts['container']} containers · "
        f"{counts['component']} components · {counts['external']} externals · "
        f"{len(snapshot.edges)} edges"
    )
    print(
        f"coverage: {coverage.assigned} of {coverage.code_files} code files assigned "
        f"({coverage.tests} tests, {len(coverage.unparsed)} unparsed) · "
        f"{sum(len(f) for f in snapshot.unassigned.values())} unassigned"
    )
    for gap in snapshot.gaps:
        print(f"gap · {gap['adapter']}: {gap['reason']} ({', '.join(gap['files'][:5])})")
    if path is not None:
        print(f"snapshot: {path}")


def _snapshot(args: argparse.Namespace, source: FileGraphSource | None) -> int:
    config = _config(args)
    manifest = args.manifest or config.repo_root / MANIFEST_PATH
    snapshot = take_snapshot(GitRepo(config.repo_root), args.ref, config.scratch, manifest, source=source)
    _print_summary(snapshot, config, SnapshotStore(config.scratch).path(snapshot.commit))
    return 0


def _freeze(args: argparse.Namespace, source: FileGraphSource | None) -> int:
    config = _config(args)
    manifest_path = args.manifest or config.repo_root / MANIFEST_PATH
    write_manifest(GitRepo(config.repo_root), args.ref, config.scratch, manifest_path, source=source)
    print(f"manifest: {manifest_path}")
    return 0


def _diff(args: argparse.Namespace, source: FileGraphSource | None) -> int:
    config = _config(args)
    manifest = args.manifest or config.repo_root / MANIFEST_PATH
    result = diff_refs(
        GitRepo(config.repo_root), args.base, args.head, config.scratch, manifest,
        merge_base=args.merge_base, source=source,
    )
    order = {"changed": "~", "renamed": ">", "moved": ">", "added": "+", "removed": "-"}
    print(f"{result.base_commit[:8]} -> {result.head_commit[:8]}  ({result.base_ref} -> {result.head_ref})")
    for label, changes in (("nodes", result.nodes.values()), ("edges", result.edges.values())):
        counted = Counter(c.state for c in changes)
        print(
            f"{label}: " + " · ".join(
                f"{order[state]}{counted[state]} {state}" for state in order if counted[state]
            ) + f"  ({len(changes)} compared)"
        )
    code_only = sum(len(c.files) for c in result.code_only)
    print(f"code-only: {code_only} files in {len(result.code_only)} unchanged components")
    for change in sorted(result.nodes.values(), key=lambda c: (c.state != "removed", c.id)):
        if change.state in order:
            print(f"  {order[change.state]} {change.id} {change.state} {change.detail}".rstrip())
    return 0


def _serve(args: argparse.Namespace, _source: FileGraphSource | None) -> int:
    config = _config(args)
    print(f"blueprint: serving {config.repo_root.name} on http://{args.host}:{args.port}")
    uvicorn.run(create_app(config), host=args.host, port=args.port, log_level="warning")
    return 0


def main(argv: list[str] | None = None, source: FileGraphSource | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="blueprint", description="Read-only architecture maps of a git ref."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    _ref_args(commands.add_parser("facts", help="extract one ref and print what was found"))
    _ref_args(commands.add_parser("snapshot", help="map one ref and store the snapshot"), manifest=True)
    _ref_args(commands.add_parser("freeze", help="write the identity of every box to the manifest"), manifest=True)
    differ = commands.add_parser("diff", help="what changed between two refs")
    differ.add_argument("--base", required=True, help="base ref")
    differ.add_argument("--head", required=True, help="head ref")
    differ.add_argument("--merge-base", action="store_true", help="compare from where head left base")
    differ.add_argument("--repo", type=Path)
    differ.add_argument("--scratch", type=Path)
    differ.add_argument("--manifest", type=Path)
    serve = commands.add_parser("serve", help="serve the API (and the built web app) locally")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8001)
    serve.add_argument("--repo", type=Path)
    serve.add_argument("--scratch", type=Path)
    args = parser.parse_args(argv)
    try:
        return {"facts": _facts, "snapshot": _snapshot, "freeze": _freeze, "diff": _diff, "serve": _serve}[
            args.command
        ](args, source)
    except (GitError, GraphifyError) as exc:
        print(f"blueprint: {exc}", file=sys.stderr)
        return 2
