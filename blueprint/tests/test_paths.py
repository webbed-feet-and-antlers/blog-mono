"""Shared file classification: what counts as code, as a test, and what is skipped."""

from blueprint.paths import is_code, is_test, walk_code


def test_code_is_judged_by_extension_and_tests_by_path_convention():
    assert [is_code(p) for p in ("a/b.py", "x.tsx", "y.astro", "z.mjs", "README.md", "lock.json", "Dockerfile")] == [
        True, True, True, True, False, False, False
    ]
    assert [is_test(p) for p in (
        "app/tests/test_bus.py", "app/evals/suites/test_quiz.py", "scripts/lib/adapters.test.mjs",
        "src/components/__tests__/Auth.tsx", "app/conftest.py", "app/models.py", "src/Auth.tsx",
    )] == [True, True, True, True, True, False, False]


def test_walk_code_lists_repo_relative_code_files_and_skips_excluded_directories(make_tree):
    tree = make_tree({
        "site/src/a.astro": "",
        "site/src/b.test.ts": "",
        "site/public/logo.svg": "",
        "site/node_modules/pkg/index.js": "",
        ".agents/skills/demo/main.ts": "",
        "docs/guide.md": "",
    })

    assert walk_code(tree) == ["site/src/a.astro", "site/src/b.test.ts"]
