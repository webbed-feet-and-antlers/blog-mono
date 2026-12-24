"""FastAPI routes, read from the ast so decorator paths are never guessed."""

from __future__ import annotations

import ast
from dataclasses import dataclass, field
from pathlib import Path

from ..paths import is_test, walk_code
from .base import AdapterResult, Fact

_METHODS = frozenset({"get", "post", "put", "patch", "delete", "head", "options"})


def normalize_path(path: str) -> str:
    """Join prefix segments and reduce every path parameter to ``{}``, so a
    client's ``/api/documents/${id}`` matches a route's ``/{document_id}``."""
    segments = [seg if not (seg.startswith("{") and seg.endswith("}")) else "{}" for seg in path.split("/")]
    segments = [seg for seg in segments if seg]
    return "/" + "/".join(segments) if segments else ""


@dataclass
class _Routes:
    prefixes: dict[str, str] = field(default_factory=dict)  # router variable -> prefix
    declared: list[tuple[str, str, str, int]] = field(default_factory=list)  # var, method, path, line


def _prefix_of(call: ast.Call) -> str:
    for keyword in call.keywords:
        if keyword.arg == "prefix" and isinstance(keyword.value, ast.Constant):
            return str(keyword.value.value)
    return ""


def _router_var(call: ast.Call) -> tuple[str, str] | None:
    """`x` for `x`, `mod/x` for `mod.router`."""
    target = call.args[0] if call.args else None
    if isinstance(target, ast.Name):
        return target.id, target.id
    if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name):
        return target.value.id, target.attr
    return None


class RoutesAdapter:
    id = "http_routes"

    def extract(self, tree: Path) -> AdapterResult:
        modules: dict[str, _Routes] = {}
        includes: list[tuple[str, str, str, str]] = []  # file, module-or-"", var, extra prefix
        for rel in walk_code(tree):
            if not rel.endswith(".py") or is_test(rel):
                continue
            try:
                module = ast.parse((tree / rel).read_text())
            except (SyntaxError, UnicodeDecodeError, ValueError):
                continue
            routes, includes_here = self._scan(module)
            if routes.prefixes or routes.declared:
                modules[rel] = routes
            includes.extend((rel, mod, var, prefix) for mod, var, prefix in includes_here)

        # include_router(x, prefix=...) adds a prefix in the module that mounts the router.
        extra: dict[tuple[str, str], str] = {}
        for rel, mod, var, prefix in includes:
            target = (rel, var) if mod == var else (self._module_file(tree, rel, mod) or "", var)
            if target[0] in modules:
                extra[target] = prefix

        facts = []
        for rel, routes in modules.items():
            for var, method, path, line in routes.declared:
                full = normalize_path(extra.get((rel, var), "") + routes.prefixes.get(var, "") + path)
                if full:
                    facts.append(
                        Fact(kind="route", key=f"{method.upper()} {full}", file=rel, line=line,
                             attrs={"method": method.upper(), "path": full}, source=self.id)
                    )
        return AdapterResult(facts)

    def _scan(self, module: ast.AST) -> tuple[_Routes, list[tuple[str, str, str]]]:
        routes = _Routes()
        includes: list[tuple[str, str, str]] = []
        for node in ast.walk(module):
            if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
                func = node.value.func
                if isinstance(func, ast.Name) and func.id == "APIRouter" and len(node.targets) == 1:
                    if isinstance(node.targets[0], ast.Name):
                        routes.prefixes[node.targets[0].id] = _prefix_of(node.value)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for decorator in node.decorator_list:
                    call = decorator if isinstance(decorator, ast.Call) else None
                    if call is None or not isinstance(call.func, ast.Attribute):
                        continue
                    if call.func.attr not in _METHODS or not isinstance(call.func.value, ast.Name):
                        continue
                    if call.args and isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, str):
                        routes.declared.append(
                            (call.func.value.id, call.func.attr, call.args[0].value, decorator.lineno)
                        )
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                if node.func.attr == "include_router":
                    target = _router_var(node)
                    if target:
                        includes.append((*target, _prefix_of(node)))
        return routes, includes

    def _module_file(self, tree: Path, rel: str, mod: str) -> str | None:
        base = Path(rel).parent
        for candidate in (base / f"{mod}.py", base / mod / "__init__.py"):
            if (tree / candidate).is_file():
                return candidate.as_posix()
        return None
