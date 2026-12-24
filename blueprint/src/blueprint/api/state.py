"""Local, uncommitted state: which commit the user last looked at, per repository."""

from __future__ import annotations

import json
from pathlib import Path


class State:
    def __init__(self, path: Path) -> None:
        self.path = path

    def all(self) -> dict[str, str]:
        if not self.path.is_file():
            return {}
        return json.loads(self.path.read_text()).get("last_seen", {})

    def last_seen(self, repo: str) -> str | None:
        return self.all().get(repo)

    def set(self, last_seen: dict[str, str]) -> None:
        merged = {**self.all(), **last_seen}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({"last_seen": merged}, indent=2) + "\n")
