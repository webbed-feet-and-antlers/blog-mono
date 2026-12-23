"""extract(): archive a commit, read it with every adapter, and say what was missed."""

from collections import Counter

from blueprint.extract import extract
from blueprint.git import GitRepo
from repos import REPO, EmptySource


def test_extract_archives_the_commit_and_runs_every_adapter(make_repo, tmp_path):
    root, shas = make_repo([REPO])

    extraction = extract(GitRepo(root), "main", tmp_path / "scratch", source=EmptySource())

    assert (extraction.commit, extraction.ref) == (shas[0], "main")
    assert extraction.code_files == ["svc/src/main.py", "web/client.ts"]
    # Everything the commit holds is listed too: a manifest may cite prose as evidence.
    assert extraction.tree_files == ["README.md", "svc/Dockerfile", "svc/src/main.py", "web/client.ts", "web/package.json"]
    kinds = Counter(f.kind for f in extraction.facts)
    assert kinds == {"deployable": 1, "package_root": 1, "route": 1, "outbound_call": 2}
    keys = sorted(f.key for f in extraction.facts if f.kind in ("route", "outbound_call"))
    assert keys == ["GET /api/items/{}", "GET /api/items/{}", "GET /api/missing"]


def test_what_was_missed_is_reported_not_dropped(make_repo, tmp_path):
    root, _ = make_repo([REPO])

    gaps = {
        gap.adapter: gap
        for gap in extract(GitRepo(root), "main", tmp_path / "scratch", source=EmptySource()).gaps
    }

    # Nothing was parsed, so both code files are unparsed; one client call has no route.
    assert gaps["graphify"].files == ("svc/src/main.py", "web/client.ts")
    assert gaps["http"].files == ("web/client.ts",)


def test_extract_leaves_no_archived_copy_behind(make_repo, tmp_path):
    root, shas = make_repo([REPO])

    extract(GitRepo(root), "main", tmp_path / "scratch", source=EmptySource())

    assert not (tmp_path / "scratch" / "trees" / shas[0]).exists()


def test_graphify_is_the_source_unless_another_is_given(make_repo, tmp_path):
    root, _ = make_repo([REPO])

    extraction = extract(GitRepo(root), "main", tmp_path / "scratch")

    assert extraction.source == "graphify"
    assert extraction.file_graph.files == {"svc/src/main.py", "web/client.ts"}
    assert not any(gap.adapter == "graphify" for gap in extraction.gaps)
