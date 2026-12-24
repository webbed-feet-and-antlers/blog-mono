"""GitRepo: the read-only git queries behind snapshotting any ref."""

import pytest

from blueprint.git import GitError, GitRepo, RefNotFound


def test_rev_parse_rejects_a_ref_that_does_not_exist(make_repo):
    root, _ = make_repo([{"a.txt": "one"}])

    with pytest.raises(RefNotFound, match="no-such-branch"):
        GitRepo(root).rev_parse("no-such-branch")


def test_show_reads_one_file_as_committed_not_as_edited(make_repo):
    root, shas = make_repo([{"src/a.py": "one\ntwo\n"}])
    (root / "src" / "a.py").write_text("edited\n")

    assert GitRepo(root).show(shas[0], "src/a.py") == "one\ntwo\n"
    with pytest.raises(GitError, match="not a commit id"):
        GitRepo(root).show("HEAD", "src/a.py")
    with pytest.raises(GitError, match="failed"):
        GitRepo(root).show(shas[0], "src/missing.py")


def test_archive_holds_the_committed_tree_not_the_working_copy(make_repo):
    root, shas = make_repo([{"src/a.py": "print('committed')\n"}])
    (root / "src" / "a.py").write_text("print('edited, uncommitted')\n")
    (root / ".gitignore").write_text("secret.env\n")
    (root / "secret.env").write_text("KEY=1\n")
    (root / "dirty.txt").write_text("untracked\n")
    dest = root.parent / "archive"

    GitRepo(root).archive(shas[0], dest)

    assert sorted(p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file()) == [
        "src/a.py"
    ]
    assert (dest / "src" / "a.py").read_text() == "print('committed')\n"


def test_changed_files_reports_a_rename_with_its_old_path(make_repo):
    root, shas = make_repo(
        [{"old/a.py": "body\n", "keep.txt": "k\n"}, {"old/a.py": None, "new/a.py": "body\n", "keep.txt": None}]
    )

    changes = GitRepo(root).changed_files(shas[0], shas[1])

    assert sorted((c.status, c.path, c.old_path) for c in changes) == [
        ("D", "keep.txt", None),
        ("R", "new/a.py", "old/a.py"),
    ]


def test_merge_base_is_the_common_ancestor_not_either_tip(make_repo):
    root, shas = make_repo([{"a.txt": "1\n"}, {"b.txt": "2\n"}, {"c.txt": "3\n"}])
    git_repo = GitRepo(root)
    git_repo.run("branch", "-q", "feature", shas[1])

    assert git_repo.merge_base("main", "feature") == shas[1]
    assert git_repo.merge_base("main", "main") == shas[2]


def test_recent_commits_lists_files_per_commit_newest_first(make_repo):
    root, shas = make_repo([{"a.txt": "1\n"}, {"b.txt": "2\n"}, {"c.txt": "3\n", "d.txt": "4\n"}])

    commits = GitRepo(root).recent_commits(2)

    assert [(c.sha, sorted(c.files)) for c in commits] == [
        (shas[2], ["c.txt", "d.txt"]),
        (shas[1], ["b.txt"]),
    ]


def test_list_refs_names_branches_and_tags_with_their_commits(make_repo):
    root, shas = make_repo([{"a.txt": "1\n"}, {"b.txt": "2\n"}])
    repo = GitRepo(root)
    repo.run("branch", "-q", "feature", shas[0])
    repo.run("tag", "v1", shas[1])

    refs = {ref.name: ref.sha for ref in repo.list_refs()}

    assert refs == {"feature": shas[0], "main": shas[1], "v1": shas[1]}


def test_head_ref_is_the_branch_name_or_HEAD_when_detached(make_repo):
    root, shas = make_repo([{"a.txt": "1\n"}])
    repo = GitRepo(root)

    assert repo.head_ref() == "main"
    repo.run("checkout", "-q", "--detach", shas[0])
    assert repo.head_ref() == "HEAD"


def test_name_comes_from_the_origin_remote_else_the_directory(make_repo, tmp_path):
    root, _ = make_repo([{"a.txt": "1\n"}], remote="git@github.com:nathanp99/blog-mono.git")
    plain, _ = make_repo([{"a.txt": "1\n"}])

    assert GitRepo(root).name() == "blog-mono"
    assert GitRepo(plain).name() == plain.name
