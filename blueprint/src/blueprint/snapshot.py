"""What a snapshot is: the tree of boxes, their edges, and what was left out.

Layout is deliberately absent (DESIGN.md section 3: store layout separately
from semantics). Everything here is derived from one commit and reproducible.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class Evidence(BaseModel):
    file: str
    line: int | None = None
    note: str = ""


class Badge(BaseModel):
    kind: str  # suggests-split | suggests-merge | misplaced
    text: str


class Node(BaseModel):
    id: str
    parent: str | None = None
    kind: str  # repo | system | container | component | external | actor
    name: str
    tech: str | None = None
    source: str = "extracted"  # declared (in the manifest) | extracted (from a fact) | auto (inferred)
    files: list[str] = Field(default_factory=list)  # component: its code files; container: code roots
    file_count: int = 0
    fit: float | None = None  # component: mean share of connections kept inside
    badges: list[Badge] = Field(default_factory=list)
    routes_exposed: list[str] = Field(default_factory=list)
    routes_called: list[str] = Field(default_factory=list)
    evidence: list[Evidence] = Field(default_factory=list)
    attrs: dict = Field(default_factory=dict)


class Edge(BaseModel):
    id: str
    src: str
    dst: str
    kind: str  # code | http | external | deploy
    type: str  # call | rw | event | deploy
    source: str = "extracted"
    count: int = 1
    weight: float = 0.0
    routes: list[str] = Field(default_factory=list)
    evidence: list[Evidence] = Field(default_factory=list)


class UnitCoverage(BaseModel):
    code_files: int = 0
    tests: int = 0
    unparsed: int = 0
    components: int = 0


class Coverage(BaseModel):
    code_files: int
    tests: int
    assigned: int
    unparsed: list[str] = Field(default_factory=list)
    units: dict[str, UnitCoverage] = Field(default_factory=dict)


class CodeFile(BaseModel):
    path: str
    # The box that holds the file: its component, else its container; none when it is in no box.
    owner: str | None = None
    lines: int = 0
    doc: str = ""  # the module docstring, summarised
    packages: list[str] = Field(default_factory=list)  # the packages outside the tree it imports


class CodeSymbol(BaseModel):
    # "<file path>#<name>", the name running through what it is declared in: "Engine.decide".
    id: str
    file: str
    name: str
    kind: str  # class | method | function
    line: int
    # The symbol it is declared inside: a class for a method, the outer function for an inner one.
    owner: str | None = None
    doc: str = ""  # the docstring, summarised


class CodeLink(BaseModel):
    src: str  # a symbol id, or a file path when the call is made at the top level of a module
    dst: str  # a symbol id or a file path; when `external`, the name of what is called
    relation: str  # calls | indirect_call | inherits | extends | uses
    lines: list[int] = Field(default_factory=list)  # where it happens, in the file of `src`
    context: str = ""  # an indirect call says how the function is handed over: argument, return, ...
    confidence: float = 1.0  # 1.0 when read from the code, lower when inferred
    external: bool = False


class CodeFileLink(BaseModel):
    src: str
    dst: str
    calls: int = 0
    imports: int = 0


class CodeGraph(BaseModel):
    """What the files hold, for the two levels under a component: a box opens to
    its files, a file to its functions and classes, and the calls between them."""

    files: list[CodeFile] = Field(default_factory=list)
    symbols: list[CodeSymbol] = Field(default_factory=list)
    links: list[CodeLink] = Field(default_factory=list)
    file_links: list[CodeFileLink] = Field(default_factory=list)


class Snapshot(BaseModel):
    schema_version: int = 1
    repo: str
    ref: str
    commit: str
    generated_at: str
    # What made this map: the pipeline's code and the manifest (see maker.py).
    made_by: str = ""
    tool: dict = Field(default_factory=dict)
    params: dict = Field(default_factory=dict)
    root: str = "repo"
    nodes: list[Node]
    edges: list[Edge]
    coverage: Coverage
    unassigned: dict[str, list[str]] = Field(default_factory=dict)
    gaps: list[dict] = Field(default_factory=list)
    code: CodeGraph | None = None
