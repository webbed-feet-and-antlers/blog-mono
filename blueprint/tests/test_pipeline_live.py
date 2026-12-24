"""The real pipeline on this repository. Opt in: `uv run pytest -m slow`."""

from pathlib import Path

import pytest

from blueprint.config import find_repo_root
from blueprint.git import GitRepo
from blueprint.model.manifest import MANIFEST_PATH
from blueprint.pipeline import take_snapshot

pytestmark = pytest.mark.slow

REPO_ROOT = find_repo_root(Path(__file__).resolve().parent)


def map_head(scratch: Path):
    return take_snapshot(GitRepo(REPO_ROOT), "HEAD", scratch, REPO_ROOT / MANIFEST_PATH)


def test_mapping_head_is_sound_and_repeatable(tmp_path: Path):
    first = map_head(tmp_path / "one")
    second = map_head(tmp_path / "two")

    ids = {node.id for node in first.nodes}
    assert "repo" in ids and len(ids) > 20, "a map with something in it"
    # Every box hangs off a box that exists, and says where it came from.
    assert all(node.parent in ids for node in first.nodes if node.parent)
    without_evidence = sorted(node.id for node in first.nodes if node.kind != "repo" and not node.evidence)
    assert without_evidence == []
    # Most code files are on the map, and nothing failed to parse.
    assert first.coverage.code_files > 100
    assert first.coverage.assigned / first.coverage.code_files >= 0.6
    assert first.coverage.unparsed == []
    assert all(len(edge.evidence) <= 3 for edge in first.edges)
    # The same tree gives the same map, down to the byte apart from the time.
    left, right = first.model_dump(), second.model_dump()
    left.pop("generated_at"), right.pop("generated_at")
    assert left == right


def test_the_map_keeps_what_a_file_holds_down_to_its_functions(tmp_path: Path):
    # The map stops at a folder; this is what opening a file is built from.
    snapshot = map_head(tmp_path / "scratch")

    code = snapshot.code
    assert code is not None
    files = {f.path for f in code.files}
    # Every code file that is not a test is there, and says how long it is.
    assert len(files) == snapshot.coverage.code_files - snapshot.coverage.tests
    assert all(f.lines > 0 for f in code.files)
    assert all(f.owner is None or f.owner in {n.id for n in snapshot.nodes} for f in code.files)
    assert all(s.file in files for s in code.symbols)
    assert all(
        link.src in files or link.src.split("#")[0] in files for link in code.links
    ), "a link starts in a file of the map"
    assert all(
        link.external or link.dst in files or link.dst.split("#")[0] in files for link in code.links
    )
    inside = [link for link in code.links if "#" in link.src and link.src.split("#")[0] == link.dst.split("#")[0] and not link.external]
    assert len(inside) > 400, "calls inside one file are what the file graph threw away"

    engine = "study-app/backend/app/recommend/engine.py"
    assert [(s.id.removeprefix(f"{engine}#"), s.line) for s in code.symbols if s.file == engine] == [
        ("ToolStrategy", 27), ("ToolStrategy.evaluate", 38),
        ("RecommendationEngine", 63), ("RecommendationEngine.__init__", 67),
        ("RecommendationEngine.register", 70), ("RecommendationEngine.decide", 75),
        ("RecommendationEngine._pick_alternatives", 165),
    ]
    decide = f"{engine}#RecommendationEngine.decide"
    assert [
        (link.dst, link.lines) for link in code.links if link.src == decide and not link.external
    ] == [(f"{engine}#RecommendationEngine._pick_alternatives", [144])]
    engine_file = next(f for f in code.files if f.path == engine)
    assert (engine_file.owner, engine_file.packages) == (
        "cmp-inkpens-study-recommend", ["logging", "random", "typing", "uuid"],
    )
