"""Package roots: the manifests that make a directory a buildable unit."""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

from ..paths import is_excluded
from .base import AdapterResult, Fact

# "uvicorn[standard]>=0.29" -> "uvicorn"; "@clerk/clerk-react" stays whole.
_VERSION_SPEC = re.compile(r"[\s;\[<>=!~]")


def dependency_name(spec: str) -> str:
    return _VERSION_SPEC.split(spec.strip(), maxsplit=1)[0]


class PackagesAdapter:
    id = "packages"

    def extract(self, tree: Path) -> AdapterResult:
        facts = []
        for name in ("pyproject.toml", "package.json"):
            for manifest in sorted(tree.rglob(name)):
                rel = manifest.relative_to(tree).as_posix()
                if is_excluded(rel):
                    continue
                fact = self._read(manifest, rel)
                if fact:
                    facts.append(fact)
        return AdapterResult(facts)

    def _read(self, manifest: Path, rel: str) -> Fact | None:
        if manifest.name == "pyproject.toml":
            try:
                project = tomllib.loads(manifest.read_text()).get("project", {})
            except tomllib.TOMLDecodeError:
                return None
            kind = "cli" if project.get("scripts") or project.get("gui-scripts") else "library"
            deps = sorted({dependency_name(d) for d in project.get("dependencies", [])})
        else:
            try:
                data = json.loads(manifest.read_text())
            except json.JSONDecodeError:
                return None
            if not isinstance(data, dict) or not data.get("name"):
                return None  # tooling-only manifest (e.g. a lone CLI devDependency)
            project = data
            kind = "cli" if data.get("bin") else "library"
            deps = sorted(
                set().union(
                    *(data.get(section) or {} for section in ("dependencies", "devDependencies", "peerDependencies"))
                )
            )
        if not project.get("name"):
            return None
        return Fact(
            kind="package_root",
            key=Path(rel).parent.as_posix(),
            file=rel,
            attrs={
                "name": project["name"],
                "ecosystem": "python" if manifest.name == "pyproject.toml" else "node",
                "kind": kind,
                "dependencies": deps,
                "scripts": sorted((project.get("scripts") or {}).keys()),
            },
            source=self.id,
        )
