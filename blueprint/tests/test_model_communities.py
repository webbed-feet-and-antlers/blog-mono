"""Leiden per unit: files that only connect within a folder share a community."""

from blueprint.model.communities import cluster_files
from blueprint.model.params import Params
from repos import ALPHA, BETA, file_graph, ring

TINY = Params(small_unit_files=0, min_parts=1)


def test_files_connected_only_within_a_folder_form_one_community_each():
    graph = file_graph(ALPHA + BETA, ring(ALPHA) + ring(BETA))

    labels = cluster_files(set(ALPHA + BETA), graph, TINY, hubs=frozenset())

    assert len(set(labels.values())) == 2
    assert len({labels[f] for f in ALPHA}) == 1
    assert len({labels[f] for f in BETA}) == 1


def test_the_same_graph_gives_the_same_communities_every_run():
    files = ALPHA + BETA
    graph = file_graph(files, ring(ALPHA) + ring(BETA) + [("alpha/a0.py", "beta/b0.py", 1.0)])

    first = cluster_files(set(files), graph, TINY, hubs=frozenset())
    second = cluster_files(set(files), graph, TINY, hubs=frozenset())

    assert first == second


def test_a_pinned_file_stays_in_the_community_it_was_pinned_to():
    files = ALPHA + BETA + ["stray/s.py"]
    edges = ring(ALPHA) + ring(BETA) + [("stray/s.py", f, 3.0) for f in BETA]
    graph = file_graph(files, edges)
    free = cluster_files(set(files), graph, TINY, hubs=frozenset())
    assert free["stray/s.py"] == free["beta/b0.py"], "precondition: the stray file belongs with beta"
    assert free["stray/s.py"] != free["alpha/a0.py"]

    # Pin the stray file next to a fixed anchor inside alpha's community.
    seeded = {**free, "stray/s.py": free["alpha/a0.py"]}
    pinned = {"stray/s.py", "alpha/a0.py"}
    labels = cluster_files(set(files), graph, TINY, hubs=frozenset(), initial=seeded, fixed=pinned)

    assert labels["stray/s.py"] == labels["alpha/a0.py"]


def test_a_small_unit_is_one_community():
    files = ALPHA[:5]
    graph = file_graph(files, ring(files))

    labels = cluster_files(set(files), graph, Params(), hubs=frozenset())

    assert set(labels.values()) == {0}


def test_hubs_and_isolated_files_are_left_unclustered():
    files = ALPHA + BETA + ["hub.py", "alone.py"]
    edges = ring(ALPHA) + ring(BETA) + [("hub.py", f, 1.0) for f in ALPHA + BETA]
    graph = file_graph(files, edges)

    labels = cluster_files(set(files), graph, TINY, hubs=frozenset({"hub.py"}))

    assert labels["hub.py"] == -1
    assert labels["alone.py"] == -1
