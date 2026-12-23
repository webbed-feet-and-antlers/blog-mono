"""Deployables: Dockerfiles, fly.toml and GitHub deploy workflows.

A container comes from a deploy manifest, never from a folder name. The one
judgement call is the JS-bundle rule: a Dockerfile stage that runs a JS build
and whose output is copied into a later server stage is two containers (a
browser app and the server that serves it), because that is how a single image
ships a SPA and its API.
"""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from .base import AdapterResult, Fact

_JS_INSTALL = re.compile(r"\b(npm (ci|install)|yarn( install)?|pnpm install)\b")
_JS_BUILD = re.compile(r"\b(npm run build|yarn build|pnpm build|vite build|astro build|next build)\b")
_BUNDLE_DIR = re.compile(r"(^|/)(dist|build)$")
_TECH = (
    ("python", "Python"), ("node", "JavaScript"), ("golang", "Go"), ("rust", "Rust"),
    ("ruby", "Ruby"), ("php", "PHP"), ("openjdk", "Java"), ("eclipse-temurin", "Java"),
)


@dataclass
class Copy:
    srcs: list[str]
    dst: str
    from_stage: str | None = None


@dataclass
class Stage:
    base: str
    name: str
    line: int
    copies: list[Copy] = field(default_factory=list)
    runs: list[str] = field(default_factory=list)


def parse_dockerfile(text: str) -> list[Stage]:
    """Instructions with continuations joined and comments removed."""
    instructions: list[tuple[int, str]] = []
    buffer, first_line = "", 0
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.rstrip()
        if not buffer and (not line.strip() or line.lstrip().startswith("#")):
            continue
        if not buffer:
            first_line = number
        if line.endswith("\\"):
            buffer += line[:-1] + " "
            continue
        instructions.append((first_line, (buffer + line).strip()))
        buffer = ""
    if buffer:
        instructions.append((first_line, buffer.strip()))

    stages: list[Stage] = []
    for number, instruction in instructions:
        verb, _, rest = instruction.partition(" ")
        rest = rest.strip()
        if verb == "FROM":
            parts = rest.split()
            name = parts[-1] if len(parts) >= 3 and parts[-2].upper() == "AS" else parts[0]
            stages.append(Stage(base=parts[0], name=name, line=number))
        elif not stages:
            continue
        stage = stages[-1]
        if verb == "COPY":
            from_stage = None
            while rest.startswith("--"):
                flag, _, rest = rest.partition(" ")
                if flag.startswith("--from="):
                    from_stage = flag.split("=", 1)[1]
            parts = rest.split()
            if len(parts) >= 2:
                stage.copies.append(Copy(parts[:-1], parts[-1], from_stage))
        elif verb == "RUN":
            stage.runs.append(rest)
    return stages


def tech_of(base_image: str) -> str | None:
    prefix = base_image.split(":", 1)[0].lower()
    for marker, tech in _TECH:
        if prefix == marker or prefix.startswith(marker):
            return tech
    return None


def _dir_of(source: str) -> str:
    parent = Path(source).parent.as_posix()
    return "" if parent == "." else parent


class DeployAdapter:
    id = "deploy"

    def extract(self, tree: Path) -> AdapterResult:
        facts: list[Fact] = []
        for dockerfile in sorted(tree.rglob("Dockerfile")):
            facts.extend(self._from_dockerfile(tree, dockerfile))
        for workflow in sorted((tree / ".github" / "workflows").glob("*.yml")):
            facts.extend(self._from_workflow(tree, workflow))
        return AdapterResult(facts)

    def _from_dockerfile(self, tree: Path, dockerfile: Path) -> list[Fact]:
        context = dockerfile.parent
        rel = context.relative_to(tree).as_posix()
        fly = context / "fly.toml"
        platform, app = None, context.name
        if fly.is_file():
            platform = "Fly.io"
            try:
                app = tomllib.loads(fly.read_text()).get("app") or app
            except tomllib.TOMLDecodeError:
                pass
        file = dockerfile.relative_to(tree).as_posix()

        def fact(key: str, role: str, roots: list[str], tech: str | None, line: int) -> Fact:
            return Fact(
                kind="deployable", key=key, file=file, line=line,
                attrs={"role": role, "code_roots": roots, "tech": tech, "platform": platform},
                source=self.id,
            )

        stages = parse_dockerfile(dockerfile.read_text())
        if not stages:
            return []
        bundle = next(
            (s for s in stages[:-1]
             if s.base.startswith("node") and any(_JS_INSTALL.search(r) for r in s.runs)
             and any(_JS_BUILD.search(r) for r in s.runs)
             and any(c.from_stage == s.name and any(_BUNDLE_DIR.search(src) for src in c.srcs)
                     for later in stages[stages.index(s) + 1:] for c in later.copies)),
            None,
        )
        server = next(
            (s for s in stages if bundle and any(c.from_stage == bundle.name for c in s.copies)),
            stages[-1],
        )

        # Source directories the server stage copies in are its code.
        roots = []
        for copy in server.copies:
            if copy.from_stage:
                continue
            for src in copy.srcs:
                if (context / src).is_dir() and not is_generated(src):
                    roots.append(rel if src == "." else f"{rel}/{src}")
        facts = [fact(app, "service", sorted(set(roots)), tech_of(server.base), server.line)]

        if bundle:
            manifests = [src for c in bundle.copies for src in c.srcs if src.endswith("package.json")]
            js_dir = _dir_of(manifests[0]) if manifests else ""
            js_root = f"{rel}/{js_dir}".rstrip("/") if js_dir else rel
            facts.append(
                fact(f"{app}-web", "web_app", [js_root], tech_of(bundle.base), bundle.line)
            )
        return facts

    def _from_workflow(self, tree: Path, workflow: Path) -> list[Fact]:
        try:
            data = yaml.safe_load(workflow.read_text()) or {}
        except yaml.YAMLError:
            return []
        # (job working directory, step) for every step in the workflow.
        steps = [
            (((job.get("defaults") or {}).get("run") or {}).get("working-directory"), step)
            for job in (data.get("jobs") or {}).values()
            if isinstance(job, dict)
            for step in (job.get("steps") or [])
            if isinstance(step, dict)
        ]
        uses = [str(step.get("uses", "")) for _, step in steps if isinstance(step, dict)]
        if not any(u.startswith("actions/deploy-pages") for u in uses):
            return []
        astro = next(
            (step for _, step in steps if isinstance(step, dict) and str(step.get("uses", "")).startswith("withastro/")),
            None,
        )
        source = ""
        if astro and isinstance(astro.get("with"), dict):
            source = str(astro["with"].get("path", "")).strip().removeprefix("./").rstrip("/")
        if not source:
            source = next((wd.strip().removeprefix("./").rstrip("/") for wd, _ in steps if wd), "")
        return [
            Fact(
                kind="deployable", key=Path(source).name, file=workflow.relative_to(tree).as_posix(),
                attrs={
                    "role": "static_site",
                    "code_roots": [source] if source else [],
                    "tech": "Astro" if astro else "Static site",
                    "platform": "GitHub Pages",
                },
                source=self.id,
            )
        ]


def is_generated(src: str) -> bool:
    return Path(src).name in {"dist", "build", "node_modules", ".venv"}
