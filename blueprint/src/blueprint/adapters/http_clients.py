"""Outbound HTTP calls: URL literals in client code, normalised to method + path.

This is the one edge Graphify cannot give us: it resolves calls within a
language only, so a browser app calling an API is invisible to it. The client
side is read here and joined to RoutesAdapter on method plus normalised path.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from ..paths import is_test, walk_code
from .base import AdapterResult, Fact

DEFAULT_API_PREFIXES = ("/api/",)
_CLIENT_EXTS = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".astro", ".vue", ".svelte"})
# Calls that perform the request themselves: the method is theirs or defaults to GET.
_HTTP_CALLS = frozenset({"fetch", "request", "get", "post", "put", "patch", "delete", "api", "ajax", "open"})
_METHOD_KV = re.compile(r"""\bmethod\s*:\s*["'](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["']""", re.I)
_METHOD_ARG = re.compile(r"""\bopen\(\s*["'](POST|PUT|PATCH|DELETE)["']\s*,""", re.I)
_CALLEE = re.compile(r"([A-Za-z_$][\w$]*)\s*$")
_QUERYISH = re.compile(r"\b(qs|query|search|params)\b|\?")


@dataclass(frozen=True)
class Literal:
    start: int
    end: int
    quote: str
    body: str


def iter_literals(text: str) -> Iterator[Literal]:
    """String and template literals, skipping comments. A template's ``${…}``
    may itself hold a template, so only a backtick at depth zero closes it."""
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if text.startswith("//", i) and (i == 0 or text[i - 1] != ":"):
            nl = text.find("\n", i)
            i = n if nl == -1 else nl + 1
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end == -1 else end + 2
        elif ch in "\"'":
            j = i + 1
            while j < n and text[j] != ch and text[j] != "\n":
                if text[j] == "\\":
                    j += 1
                j += 1
            if j < n and text[j] == ch:
                yield Literal(i, j + 1, ch, text[i + 1 : j])
            i = j + 1
        elif ch == "`":
            j, depth = i + 1, 0
            while j < n:
                if text[j] == "\\":
                    j += 2
                    continue
                if depth == 0 and text[j] == "`":
                    break
                if text.startswith("${", j):
                    depth += 1
                    j += 2
                    continue
                if depth and text[j] == "}":
                    depth -= 1
                j += 1
            if j < n:
                yield Literal(i, j + 1, "`", text[i + 1 : j])
            i = j + 1
        else:
            i += 1


def _matching_brace(body: str, start: int) -> int:
    depth = 0
    i = start
    while i < len(body):
        if body.startswith("${", i):
            depth += 1
            i += 2
        elif body[i] == "}":
            depth -= 1
            if depth == 0:
                return i
            i += 1
        else:
            i += 1
    return len(body)


def normalize_url(literal: Literal) -> str:
    """Path parameters become ``{}``, anything from ``?`` on is dropped."""
    body, out, i = literal.body, "", 0
    while i < len(body):
        if literal.quote == "`" and body.startswith("${", i):
            end = _matching_brace(body, i)
            if not _QUERYISH.search(body[i + 2 : end]):
                out += "{}"
            i = end + 1
        elif body[i] == "?":
            break
        else:
            out += body[i]
            i += 1
    return out


def _open_before(text: str, pos: int) -> int | None:
    depth = 0
    for k in range(pos - 1, -1, -1):
        if text[k] in ")]}":
            depth += 1
        elif text[k] in "([{":
            if depth == 0:
                return k
            depth -= 1
    return None


def _close_after(text: str, open_pos: int) -> int | None:
    depth = 0
    for k in range(open_pos + 1, len(text)):
        if text[k] in "([{":
            depth += 1
        elif text[k] in ")]}":
            if depth == 0:
                return k
            depth -= 1
    return None


def method_for(text: str, literal: Literal) -> str:
    """The HTTP method of the call holding the literal, looking out through
    calls that only wrap the URL (``withToken(url)``). GET when nothing says."""
    start = literal.start
    for _ in range(3):
        open_pos = _open_before(text, start)
        if open_pos is None:
            break
        close_pos = _close_after(text, open_pos)
        if close_pos is None or close_pos < literal.end:
            break
        content = text[open_pos + 1 : close_pos]
        callee = _CALLEE.search(text[:open_pos])
        name = callee.group(1) if callee else ""
        if match := _METHOD_KV.search(content) or _METHOD_ARG.search(content):
            return match.group(1).upper()
        if name.lower().endswith("beacon"):
            return "POST"
        if name in _HTTP_CALLS or content.strip() != text[literal.start : literal.end].strip():
            break
        # Step out past this call's name to the call that wraps it.
        start = open_pos - (len(callee.group(0)) if callee else 0)
    return "GET"


class ClientsAdapter:
    id = "http_clients"

    def __init__(self, api_prefixes: tuple[str, ...] = DEFAULT_API_PREFIXES) -> None:
        self._prefixes = api_prefixes

    def extract(self, tree: Path) -> AdapterResult:
        facts = []
        for rel in walk_code(tree):
            if Path(rel).suffix not in _CLIENT_EXTS or is_test(rel):
                continue
            text = (tree / rel).read_text()
            for literal in iter_literals(text):
                url = normalize_url(literal)
                if not any(url.startswith(prefix) for prefix in self._prefixes):
                    continue
                method = method_for(text, literal)
                facts.append(
                    Fact(kind="outbound_call", key=f"{method} {url}", file=rel,
                         line=text.count("\n", 0, literal.start) + 1,
                         attrs={"method": method, "path": url}, source=self.id)
                )
        return AdapterResult(facts)
