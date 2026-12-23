"""What makes a snapshot. Two maps can be compared only when they were made the same way."""

import json
from pathlib import Path

from blueprint.git import GitRepo
from blueprint.maker import maker
from blueprint.pipeline import ensure_snapshot, take_snapshot
from blueprint.store import SnapshotStore
from repos import REPO, EmptySource


def test_the_maker_follows_the_manifest_and_the_code_not_the_clock(tmp_path: Path):
    same, also_same, other = (tmp_path / f"{name}.yaml" for name in ("a", "b", "c"))
    same.write_text("systems: {}\n")
    also_same.write_text("systems: {}\n")
    other.write_text("systems: {sys-svc: {name: Service}}\n")

    assert maker(same) == maker(also_same)
    assert maker(same) != maker(other)
    assert maker(None) != maker(same), "having no manifest is a state of its own"


def test_a_snapshot_records_what_made_it(make_repo, tmp_path):
    root, _ = make_repo([REPO])
    manifest = tmp_path / "manifest.yaml"
    manifest.write_text("systems: {}\n")

    snapshot = take_snapshot(GitRepo(root), "main", tmp_path / "scratch", manifest, None, EmptySource())

    assert snapshot.made_by == maker(manifest)
    assert SnapshotStore(tmp_path / "scratch").load(snapshot.commit).made_by == maker(manifest)


def test_a_map_made_by_an_earlier_pipeline_is_taken_again_before_it_is_used(make_repo, tmp_path):
    root, shas = make_repo([REPO])
    manifest = tmp_path / "manifest.yaml"
    manifest.write_text("systems: {}\n")
    scratch = tmp_path / "scratch"
    repo = GitRepo(root)
    taken = take_snapshot(repo, "main", scratch, manifest, None, EmptySource())
    # Nothing has changed since: the stored map is the map.
    kept = ensure_snapshot(repo, "main", scratch, manifest, None, EmptySource())
    assert kept.generated_at == taken.generated_at

    # A map from before this pipeline carries no stamp, or another one.
    path = SnapshotStore(scratch).path(shas[0])
    stored = json.loads(path.read_text())
    stored["made_by"] = ""
    path.write_text(json.dumps(stored))

    again = ensure_snapshot(repo, "main", scratch, manifest, None, EmptySource())
    assert again.made_by == maker(manifest)
    assert again.ref == "main", "it keeps the name it was taken under"


def test_a_changed_manifest_makes_the_stored_maps_stale(make_repo, tmp_path):
    root, _ = make_repo([REPO])
    manifest = tmp_path / "manifest.yaml"
    manifest.write_text("systems: {}\n")
    scratch = tmp_path / "scratch"
    repo = GitRepo(root)
    before = take_snapshot(repo, "main", scratch, manifest, None, EmptySource())

    # An actor is declared after the map was taken.
    manifest.write_text("actors:\n  - {id: actor-reader, name: Reader}\n")
    after = ensure_snapshot(repo, "main", scratch, manifest, None, EmptySource())

    assert after.made_by != before.made_by
    assert [n.name for n in after.nodes if n.kind == "actor"] == ["Reader"]
