"""SnapshotStore: one JSON file per commit under the scratch directory."""

import pytest

from blueprint.model.assemble import build_snapshot
from blueprint.store import SnapshotNotFound, SnapshotStore
from test_model_assemble import extraction


def test_a_saved_snapshot_round_trips_and_is_listed(tmp_path):
    store = SnapshotStore(tmp_path)
    snapshot = store.save(build_snapshot(extraction()))

    assert store.path(snapshot.commit) == tmp_path / "snapshots" / f"{snapshot.commit}.json"
    assert store.load(snapshot.commit) == snapshot
    assert [s.commit for s in store.list()] == [snapshot.commit]


def test_loading_a_commit_that_was_never_snapshotted_says_so(tmp_path):
    with pytest.raises(SnapshotNotFound, match="no snapshot for commit"):
        SnapshotStore(tmp_path).load("f" * 40)
