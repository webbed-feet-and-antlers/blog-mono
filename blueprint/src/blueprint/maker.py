"""What makes a snapshot, so two of them can be compared.

A map is the result of this package's code and of the manifest it was made
with. Either can change while a map sits in the store, and a map made the old
way next to one made the new way shows the difference between the two ways as
if it were a change in the repository: a comparison of `kg` against `main`
once showed Reader and Student removed, because the stored map of `kg` predated
their declaration. So every snapshot carries the mark of what made it, and one
whose mark no longer matches is taken again before it is used.
"""

from __future__ import annotations

import hashlib
from functools import cache
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
_SHIPPED = {".py", ".yaml", ".yml"}


def _digest(parts: list[bytes]) -> str:
    mark = hashlib.sha256()
    for part in parts:
        # Length-first, so one file's end cannot be read as the next one's start.
        mark.update(len(part).to_bytes(8, "big"))
        mark.update(part)
    return mark.hexdigest()[:16]


@cache
def code_mark() -> str:
    """The pipeline's own source, and the catalogues it ships with."""
    files = sorted(
        path for path in PACKAGE.rglob("*")
        if path.is_file() and path.suffix in _SHIPPED and "__pycache__" not in path.parts
    )
    return _digest([str(path.relative_to(PACKAGE)).encode() + b"\0" + path.read_bytes() for path in files])


def maker(manifest_path: Path | None) -> str:
    """Identifies the pipeline and the manifest a snapshot is made with. Having
    no manifest is a state of its own, not the same as any particular one."""
    manifest = manifest_path.read_bytes() if manifest_path is not None and manifest_path.is_file() else b""
    return _digest([code_mark().encode(), b"\0", manifest])
