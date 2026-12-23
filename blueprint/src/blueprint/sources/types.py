"""The file-level graph every model step works from, whichever source built it."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from ..snapshot import CodeGraph

# Calls say more about structure than imports do (DESIGN.md section 13).
CALL_WEIGHT = 3.0
IMPORT_WEIGHT = 1.0
INFERRED_DEFAULT = 0.85


@dataclass
class FileEdge:
    src: str
    dst: str
    calls: int = 0
    imports: int = 0
    weight: float = 0.0


@dataclass
class FileGraph:
    """Repo-relative source files and the weighted edges between them."""

    files: set[str] = field(default_factory=set)
    edges: dict[tuple[str, str], FileEdge] = field(default_factory=dict)
    external_imports: dict[str, set[str]] = field(default_factory=dict)  # file -> packages
    symbols: dict[str, int] = field(default_factory=dict)  # file -> symbols declared
    # What the files hold (functions, classes, calls), when the source read that far.
    code: CodeGraph | None = None


class FileGraphSource(Protocol):
    """Anything that can turn a source tree into a FileGraph."""

    name: str
    version: str

    def file_graph(self, tree: Path) -> FileGraph: ...
