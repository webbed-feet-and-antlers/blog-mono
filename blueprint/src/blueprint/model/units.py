"""Units (the container level) come from deploy and package facts, never folder names."""

from __future__ import annotations

import re
from dataclasses import dataclass

from ..adapters.base import Fact

_TECH = {"python": "Python", "node": "JavaScript"}


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "root"


@dataclass(frozen=True)
class Unit:
    """A deployable or a buildable package: what a container on the map is built from."""

    id: str
    name: str
    kind: str  # service | web_app | static_site | cli | library
    system: str  # top-level directory, the level above containers
    code_roots: tuple[str, ...]
    tech: str | None = None
    platform: str | None = None
    evidence: tuple[tuple[str, int | None], ...] = ()


def _system(roots: tuple[str, ...], file: str) -> str:
    first = next((r for r in roots if r and r != "."), file)
    return first.split("/", 1)[0]


def _covered(root: str, code_roots: tuple[str, ...]) -> bool:
    return any(root == r or root.startswith(r + "/") or r.startswith(root + "/") for r in code_roots)


def build_units(facts: list[Fact]) -> list[Unit]:
    deploys = [f for f in facts if f.kind == "deployable"]
    packages = [f for f in facts if f.kind == "package_root"]
    routes = [f for f in facts if f.kind == "route"]

    units = []
    for fact in deploys:
        roots = tuple(sorted(fact.attrs["code_roots"]))
        units.append(
            Unit(
                id=f"ctr-{slug(fact.key)}", name=fact.key, kind=fact.attrs["role"],
                system=_system(roots, fact.file), code_roots=roots,
                tech=fact.attrs.get("tech"), platform=fact.attrs.get("platform"),
                evidence=((fact.file, fact.line),),
            )
        )
    deployed_roots = tuple(root for unit in units for root in unit.code_roots)
    for fact in packages:
        root = fact.key
        if _covered(root, deployed_roots):
            continue
        prefix = "" if root == "." else root + "/"
        has_routes = any(route.file.startswith(prefix) for route in routes)
        kind = "service" if has_routes else fact.attrs.get("kind", "library")
        units.append(
            Unit(
                id=f"ctr-{slug(fact.attrs['name'])}", name=fact.attrs["name"], kind=kind,
                system=_system((root,), fact.file), code_roots=(root,),
                tech=_TECH.get(fact.attrs.get("ecosystem", ""), None), evidence=((fact.file, None),),
            )
        )
    return sorted(units, key=lambda unit: unit.id)
