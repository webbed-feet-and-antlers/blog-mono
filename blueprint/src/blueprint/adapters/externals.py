"""External systems the code talks to, matched against an editable catalogue.

Four sources, strongest first: environment variable names (they name the
service outright), dependency names, hardcoded hosts, and file paths. The
default catalogue describes this repository; `architecture/manifest.yaml`
may point at another.
"""

from __future__ import annotations

import fnmatch
import json
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from ..paths import is_excluded, is_test, walk_code
from .base import AdapterResult, Fact
from .packages import dependency_name

_ENV_REF = re.compile(
    r"""os\.environ\.get\(\s*["']([A-Z][A-Z0-9_]*)["']
      | os\.environ\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]
      | os\.getenv\(\s*["']([A-Z][A-Z0-9_]*)["']
      | process\.env\.([A-Z][A-Z0-9_]*)
      | import\.meta\.env\.([A-Z][A-Z0-9_]*)""",
    re.VERBOSE,
)
_HOST = re.compile(r"""["'`](?:https?:)?//([A-Za-z0-9.-]+\.[A-Za-z]{2,})""")
_ENV_LINE = re.compile(r"\s*([A-Z][A-Z0-9_]*)\s*=")
_LOCAL = ("localhost", "127.0.0.1", "0.0.0.0")


@dataclass(frozen=True)
class External:
    id: str
    name: str
    env: tuple[str, ...] = ()
    packages: tuple[str, ...] = ()
    hosts: tuple[str, ...] = ()
    paths: tuple[str, ...] = ()


@dataclass
class _Uses:
    seen: set[tuple[str, str, str, str]] = field(default_factory=set)
    facts: list[Fact] = field(default_factory=list)

    def add(self, key: str, name: str, file: str, via: str, evidence: str, line: int | None) -> None:
        marker = (key, file, via, evidence)
        if marker in self.seen:
            return
        self.seen.add(marker)
        self.facts.append(
            Fact(kind="external_use", key=key, file=file, line=line,
                 attrs={"name": name, "via": via, "evidence": evidence}, source="externals")
        )


def _normalize_package(name: str) -> str:
    return re.sub(r"[-_]+", "-", name.lower())


def _path_match(path: str, pattern: str) -> bool:
    """Match the pattern against the path or any directory-boundary suffix."""
    suffixes = [path]
    while "/" in path:
        path = path.split("/", 1)[1]
        suffixes.append(path)
    return any(fnmatch.fnmatch(suffix, pattern) for suffix in suffixes)


class ExternalsAdapter:
    id = "externals"

    def __init__(self, catalogue: list[External]) -> None:
        self._catalogue = catalogue

    @classmethod
    def from_yaml(cls, text: str) -> "ExternalsAdapter":
        catalogue = []
        for entry in yaml.safe_load(text) or []:
            catalogue.append(
                External(
                    str(entry["id"]),
                    str(entry.get("name", entry["id"])),
                    *(tuple(entry.get(key) or ()) for key in ("env", "packages", "hosts", "paths")),
                )
            )
        return cls(catalogue)

    @classmethod
    def default(cls) -> "ExternalsAdapter":
        return cls.from_yaml((Path(__file__).parent / "externals.default.yaml").read_text())

    def _by_env(self, name: str) -> External | None:
        return next((e for e in self._catalogue if any(fnmatch.fnmatchcase(name, p) for p in e.env)), None)

    def _by_package(self, name: str) -> External | None:
        # Python module names use underscores where package names use dashes.
        lowered = _normalize_package(name)
        return next(
            (e for e in self._catalogue
             if any(fnmatch.fnmatch(lowered, _normalize_package(p)) for p in e.packages)),
            None,
        )

    def _by_host(self, host: str) -> External | None:
        host = host.lower()
        return next(
            (e for e in self._catalogue if any(host == h or host.endswith("." + h) for h in e.hosts)), None
        )

    def extract(self, tree: Path, external_imports: dict[str, set[str]] | None = None) -> AdapterResult:
        uses = _Uses()

        for example in sorted(tree.rglob(".env*.example")):
            rel = example.relative_to(tree).as_posix()
            if is_excluded(rel):
                continue
            for number, line in enumerate(example.read_text().splitlines(), start=1):
                if match := _ENV_LINE.match(line):
                    if external := self._by_env(match.group(1)):
                        uses.add(external.id, external.name, rel, "env", match.group(1), number)

        for rel in walk_code(tree):
            if is_test(rel):
                continue
            text = (tree / rel).read_text()
            for match in _ENV_REF.finditer(text):
                name = next(group for group in match.groups() if group)
                if external := self._by_env(name):
                    uses.add(external.id, external.name, rel, "env", name, text.count("\n", 0, match.start()) + 1)
            for match in _HOST.finditer(text):
                host = match.group(1).lower()
                if host in _LOCAL:
                    continue
                if external := self._by_host(host):
                    uses.add(external.id, external.name, rel, "host", host, text.count("\n", 0, match.start()) + 1)

        for manifest in sorted([*tree.rglob("pyproject.toml"), *tree.rglob("package.json")]):
            rel = manifest.relative_to(tree).as_posix()
            if is_excluded(rel):
                continue
            for name in self._dependencies(manifest):
                if external := self._by_package(name):
                    uses.add(external.id, external.name, rel, "package", name, None)

        for file, packages in (external_imports or {}).items():
            for name in sorted(packages):
                if external := self._by_package(name):
                    uses.add(external.id, external.name, file, "package", name, None)

        for external in self._catalogue:
            for pattern in external.paths:
                for path in sorted(tree.rglob("*")):
                    rel = path.relative_to(tree).as_posix()
                    if path.is_file() and not is_excluded(rel) and _path_match(rel, pattern):
                        uses.add(external.id, external.name, rel, "path", pattern, None)

        return AdapterResult(uses.facts)

    @staticmethod
    def _dependencies(manifest: Path) -> list[str]:
        try:
            if manifest.name == "pyproject.toml":
                data = tomllib.loads(manifest.read_text()).get("project", {})
                names = data.get("dependencies", [])
            else:
                data = json.loads(manifest.read_text())
                if not isinstance(data, dict) or not data.get("name"):
                    return []
                names = [n for section in ("dependencies", "devDependencies", "peerDependencies") for n in (data.get(section) or {})]
        except (tomllib.TOMLDecodeError, json.JSONDecodeError, UnicodeDecodeError):
            return []
        return [dependency_name(name) for name in names]
