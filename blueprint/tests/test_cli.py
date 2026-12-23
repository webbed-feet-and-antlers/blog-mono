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
