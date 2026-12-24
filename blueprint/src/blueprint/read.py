"""Read one file of a commit: the function or class that starts on a line, and its docstring."""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass

_PYTHON = (".py", ".pyi")
# A line that starts a declaration, in a language whose syntax is not parsed here.
_DECLARES = re.compile(r"\b(def|function|class|const|let|var|interface|type|enum)\b|=>")
_COMMENT = re.compile(r"\s*(/\*|\*|//|#)")


@dataclass(frozen=True)
class Declared:
    kind: str  # class | method | function
    doc: str
    # The last line of the declaration when the language says so; None when it is only guessed.
    end_line: int | None


def declared_at(path: str, text: str, line: int) -> Declared | None:
    """What starts on `line` of the file: a function, a method or a class, with its docstring.

    Python is read from its syntax, so the docstring is exactly the one in the
    declaration, and its last line is known. Anything else is read from the
    comment block that sits right above the line, which is how a docstring is
    written there; where it ends is not known.
    """
    if path.endswith(_PYTHON):
        try:
            return _from_python(text, line)
        except SyntaxError:
            pass
    return _from_comment(text.splitlines(), line)


def _from_python(text: str, line: int) -> Declared | None:
    tree = ast.parse(text)
    classes = [node for node in ast.walk(tree) if isinstance(node, ast.ClassDef)]
    for node in ast.walk(tree):
        if not isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) or node.lineno != line:
            continue
        if isinstance(node, ast.ClassDef):
            return Declared("class", ast.get_docstring(node) or "", node.end_lineno)
        in_class = any(node in cls.body for cls in classes)
        return Declared("method" if in_class else "function", ast.get_docstring(node) or "", node.end_lineno)
    return None


def _from_comment(lines: list[str], line: int) -> Declared | None:
    if not 1 <= line <= len(lines) or not _DECLARES.search(lines[line - 1]):
        return None
    doc: list[str] = []
    for raw in reversed(lines[: line - 1]):
        if not _COMMENT.match(raw):
            break
        said = _comment_text(raw)
        if said:
            doc.append(said)
    return Declared("class" if re.search(r"\bclass\s+\w+", lines[line - 1]) else "function", "\n".join(reversed(doc)), None)


def _comment_text(raw: str) -> str:
    """What one line of a comment says, without its marks: " * Still fetching." is "Still fetching."."""
    text = raw.strip()
    if text.endswith("*/"):
        text = text[:-2]
    if text.startswith("/*"):
        text = text[2:]
    elif text.startswith("//"):
        text = text[2:]
    elif text.startswith("#"):
        text = text[1:]
    return text.strip("*").strip()
