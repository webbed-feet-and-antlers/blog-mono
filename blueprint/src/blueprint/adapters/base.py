"""Adapters: deterministic readers that turn a source tree into facts."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Fact:
    """One thing an adapter observed. DESIGN.md section 12: facts share a
    single schema with provenance, and the model step only joins them."""

    kind: str  # "deployable" | "package_root" | "route" | "outbound_call" | "external_use"
    key: str  # join key, e.g. "GET /notes/{}"
    file: str  # repo-relative file that is the evidence
    attrs: dict = field(default_factory=dict)
    line: int | None = None
    source: str = ""  # adapter id
    confidence: float = 1.0


@dataclass(frozen=True)
class Gap:
    """Something an adapter could not decide. Shown as a coverage gap, never
    silently dropped."""

    adapter: str
    reason: str
    files: tuple[str, ...] = ()


@dataclass(frozen=True)
class AdapterResult:
    facts: list[Fact] = field(default_factory=list)
    gaps: list[Gap] = field(default_factory=list)
