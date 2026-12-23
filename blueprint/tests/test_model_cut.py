"""The folder cut: folders earn their place, communities only annotate them."""

from blueprint.model.cut import choose_components
from blueprint.model.params import Params
from repos import ALPHA, BETA, file_graph, ring

PARAMS = Params(small_unit_files=0, min_parts=1)


def by_folder(components):
    return {component.folder: component for component in components}


def test_folders_whose_files_connect_only_among_themselves_become_components():
    files = ALPHA + BETA + ["main.py"]
    edges = ring(ALPHA) + ring(BETA) + [("main.py", "alpha/a0.py", 1.0), ("main.py", "beta/b0.py", 1.0)]
    labels = {**{f: 0 for f in ALPHA}, **{f: 1 for f in BETA}, "main.py": -1}

    components = by_folder(choose_components(frozenset(files), file_graph(files, edges), PARAMS, labels))

    assert sorted(components) == ["", "alpha", "beta"]
    assert components["alpha"].files == tuple(sorted(ALPHA))
    assert components[""].files == ("main.py",)


def test_folders_win_when_the_clusters_span_them_and_say_so():
    files = ALPHA + BETA
    edges = [(a, b, 3.0) for a in ALPHA for b in BETA]
    labels = {f: 0 for f in files}  # one community across both folders

    components = by_folder(choose_components(frozenset(files), file_graph(files, edges), PARAMS, labels))

    assert sorted(components) == ["alpha", "beta"]
    assert [b.kind for b in components["alpha"].badges] == ["suggests-merge"]


def test_a_folder_holding_two_separate_clusters_is_told_to_split():
    inner = [f"gamma/g{i}.py" for i in range(8)]
    edges = ring(inner[:4]) + ring(inner[4:])
    labels = {f: i // 4 for i, f in enumerate(inner)}

    components = by_folder(choose_components(frozenset(inner), file_graph(inner, edges), PARAMS, labels))

    assert sorted(components) == ["gamma"]
    assert [b.kind for b in components["gamma"].badges] == ["suggests-split"]


def test_a_file_that_clusters_with_another_folder_is_counted_as_misplaced():
    files = ALPHA + BETA
    labels = {**{f: 0 for f in ALPHA}, **{f: 1 for f in BETA}, "alpha/a5.py": 1}

    components = by_folder(choose_components(frozenset(files), file_graph(files, ring(ALPHA) + ring(BETA)), PARAMS, labels))

    misplaced = [b for b in components["alpha"].badges if b.kind == "misplaced"]
    assert [b.text for b in misplaced] == ["1 file clusters elsewhere"]


def test_a_tiny_leaf_folder_is_never_a_component_on_its_own():
    files = ALPHA + ["alpha/solo/only.py"]
    labels = {f: 0 for f in files}

    components = by_folder(choose_components(frozenset(files), file_graph(files, ring(ALPHA)), PARAMS, labels))

    assert sorted(components) == ["alpha"]
    assert components["alpha"].files == tuple(sorted(files))


def test_a_folder_and_its_subfolder_can_both_be_components():
    inner = [f"gamma/inner/i{i}.py" for i in range(3)]
    outer = [f"gamma/g{i}.py" for i in range(5)]
    labels = {f: 0 for f in inner + outer}

    components = by_folder(choose_components(frozenset(inner + outer), file_graph(inner + outer, ring(outer)), PARAMS, labels))

    assert sorted(components) == ["gamma", "gamma/inner"]
    assert components["gamma"].files == tuple(sorted(outer))
    assert components["gamma/inner"].files == tuple(sorted(inner))


def test_the_folder_that_holds_the_whole_unit_is_the_remainder_not_a_component():
    labels = {f: 0 for f in ALPHA}

    components = by_folder(choose_components(frozenset(ALPHA), file_graph(ALPHA, ring(ALPHA)), PARAMS, labels, roots=frozenset({"alpha"})))

    assert sorted(components) == [""]
    assert components[""].files == tuple(sorted(ALPHA))


def test_tiny_components_carry_no_cluster_badges():
    files = ["hooks/a.ts", "hooks/b.ts", "alpha/x.ts"]
    labels = {"hooks/a.ts": 0, "hooks/b.ts": 1, "alpha/x.ts": 2}

    components = by_folder(choose_components(frozenset(files), file_graph(files, []), PARAMS, labels))

    assert [b.kind for b in components["hooks"].badges] == []


def test_fit_is_the_share_of_a_files_connections_that_stay_inside_its_component():
    files = ALPHA + BETA
    edges = ring(ALPHA) + ring(BETA) + [("alpha/a0.py", "beta/b0.py", 3.0)]
    labels = {**{f: 0 for f in ALPHA}, **{f: 1 for f in BETA}}

    components = by_folder(choose_components(frozenset(files), file_graph(files, edges), PARAMS, labels))

    # a0: two ring edges in, one edge out -> 2/3; a1: both edges in -> 1.0
    assert components["alpha"].fit["alpha/a0.py"] == 2 / 3
    assert components["alpha"].fit["alpha/a1.py"] == 1.0
