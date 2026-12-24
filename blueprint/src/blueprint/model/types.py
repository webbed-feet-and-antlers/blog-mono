"""Model: from files and facts to boxes with stable identity and evidence."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Badge:
    """A note on a box: a cluster disagreement, a hub, a missing deploy."""

    kind: str  # suggests-split | suggests-merge | misplaced | hub | ...
    text: str
