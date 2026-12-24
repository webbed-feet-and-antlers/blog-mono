"""How files are classified: code, tests, and what is skipped entirely."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

CODE_EXTS = frozenset(
    {".py", ".pyi", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".astro", ".vue", ".svelte",
     ".sh", ".sql", ".tf"}
)

# Tooling, prose, vendored and generated trees: not part of the architecture.
DEFAULT_EXCLUDES = (
    ".agents/", ".claude/", ".zcode/", ".mimosa/", ".github/", "docs/",
    "node_modules/", ".venv/", "venv/", "dist/", "build/", ".astro/",
)

_TEST_IN_NAME = ("test_", ".test.", ".spec.", "_test.py", "conftest.py")
_TEST_DIRS = ("tests/", "__tests__/", "evals/", "test/", "e2e/", "__pycache__/")


def is_code(path: str) -> bool:
    return Path(path).suffix in CODE_EXTS


def is_test(path: str) -> bool:
    name = Path(path).name
    return any(marker in name for marker in _TEST_IN_NAME) or any(
        f"/{d}" in f"/{path}" for d in _TEST_DIRS
    )


def is_excluded(path: str, prefixes: Sequence[str] = DEFAULT_EXCLUDES) -> bool:
    slashed = f"/{path}"
    return any(f"/{prefix}" in slashed for prefix in prefixes)


def walk_code(tree: Path) -> list[str]:
    """Repo-relative code files, sorted, with excluded trees left out. Tests are
    included here and flagged separately by `is_test`."""
    return _walk(tree, is_code)


def walk_all(tree: Path) -> list[str]:
    """Every file the tree holds, sorted, with excluded trees left out."""
    return _walk(tree, None)


def _walk(tree: Path, keep) -> list[str]:
    out = []
    for path in sorted(tree.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(tree).as_posix()
        if not is_excluded(rel) and (keep is None or keep(rel)):
            out.append(rel)
    return out
