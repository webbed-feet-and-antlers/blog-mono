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
