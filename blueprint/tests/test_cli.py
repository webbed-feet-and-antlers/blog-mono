"""The `blueprint` command line."""

from blueprint.cli import main
from repos import REPO, EmptySource


def test_facts_summarises_what_was_extracted_and_what_was_missed(make_repo, tmp_path, capsys):
    root, _ = make_repo([REPO])

    code = main(
        ["facts", "--ref", "main", "--repo", str(root), "--scratch", str(tmp_path / "scratch")],
        source=EmptySource(),
    )

    out = capsys.readouterr().out
    assert code == 0
    assert "code files: 2" in out
    assert "deployable 1 · package_root 1 · route 1 · outbound_call 2" in out
    assert "no matching route (web/client.ts)" in out


def test_an_unknown_ref_is_a_clear_error_not_a_traceback(tmp_path, capsys):
    code = main(
        ["facts", "--ref", "nope", "--repo", str(tmp_path), "--scratch", str(tmp_path / "scratch")],
        source=EmptySource(),
    )

    assert code == 2
    assert "unknown ref 'nope'" in capsys.readouterr().err


def test_snapshot_writes_one_file_per_commit_and_sums_up_the_map(make_repo, tmp_path, capsys):
    root, shas = make_repo([REPO])

    code = main(
        ["snapshot", "--ref", "main", "--repo", str(root), "--scratch", str(tmp_path / "scratch")],
        source=EmptySource(),
    )

    out = capsys.readouterr().out
    assert code == 0
    assert shas[0][:8] in out
    assert "2 containers · 2 components" in out
    assert (tmp_path / "scratch" / "snapshots" / f"{shas[0]}.json").is_file()


def test_freeze_writes_the_identity_of_every_box_and_keeps_declared_actors(make_repo, tmp_path):
    root, _ = make_repo([REPO])
    scratch = tmp_path / "scratch"
    manifest = tmp_path / "architecture" / "manifest.yaml"
    manifest.parent.mkdir()
    manifest.write_text("version: 1\nactors:\n  - {id: actor-reader, name: Reader, evidence: [README.md]}\n")

    main(["freeze", "--ref", "main", "--repo", str(root), "--scratch", str(scratch),
          "--manifest", str(manifest)], source=EmptySource())

    text = manifest.read_text()
    assert "ctr-svc:" in text and "ctr-web:" in text
    assert "cmp-svc-core:" in text and "folder: svc/src" in text
    assert "actor-reader" in text


def test_diff_snapshots_both_refs_on_demand_and_names_what_changed(make_repo, tmp_path, capsys):
    root, shas = make_repo([REPO, {"web/src/new.ts": "export const x = 1;\n"}])

    code = main(
        ["diff", "--base", shas[0], "--head", "main", "--repo", str(root), "--scratch", str(tmp_path / "s")],
        source=EmptySource(),
    )

    out = capsys.readouterr().out
    assert code == 0
    assert f"{shas[0][:8]} -> {shas[1][:8]}" in out
    assert "~ cmp-web-core changed files (1 -> 2)" in out
    assert (tmp_path / "s" / "snapshots" / f"{shas[0]}.json").is_file()
    assert (tmp_path / "s" / "snapshots" / f"{shas[1]}.json").is_file()


def test_diff_against_the_merge_base_ignores_what_main_did_since(make_repo, tmp_path, capsys):
    root, shas = make_repo([{"a.txt": "1\n"}, {"b.txt": "2\n"}, {"c.txt": "3\n"}])
    root_join = root
    import subprocess

    subprocess.run(["git", "-C", str(root_join), "branch", "-q", "feature", shas[1]], check=True)

    code = main(
        ["diff", "--base", "main", "--head", "feature", "--merge-base", "--repo", str(root), "--scratch", str(tmp_path / "s")],
        source=EmptySource(),
    )

    out = capsys.readouterr().out
    assert code == 0
    assert f"{shas[1][:8]} -> {shas[1][:8]}" in out
