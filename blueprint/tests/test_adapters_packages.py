"""PackagesAdapter: which directories are buildable units."""

from blueprint.adapters.packages import PackagesAdapter


def test_package_roots_are_the_manifests_that_name_a_package(make_tree):
    tree = make_tree({
        "embeddings/pyproject.toml": '[project]\nname = "embeddings"\n',
        "site/package.json": '{"name": "the-inkpens-site", "scripts": {"build": "astro build"}}\n',
        "study-app/package.json": '{"devDependencies": {"supabase": "^2.116.0"}}\n',
        "study-app/backend/pyproject.toml": (
            '[project]\nname = "study-app-backend"\n[project.scripts]\nrun = "app.main:go"\n'
        ),
        "node_modules/x/package.json": '{"name": "x"}\n',
        ".agents/skills/x/package.json": '{"name": "clerk-astro"}\n',
    })

    facts = PackagesAdapter().extract(tree).facts

    assert sorted((f.key, f.attrs["name"], f.attrs["ecosystem"], f.attrs["kind"]) for f in facts) == [
        ("embeddings", "embeddings", "python", "library"),
        ("site", "the-inkpens-site", "node", "library"),
        ("study-app/backend", "study-app-backend", "python", "cli"),
    ]


def test_dependencies_are_kept_so_externals_can_be_matched_on_them(make_tree):
    tree = make_tree({
        "backend/pyproject.toml": (
            '[project]\nname = "backend"\ndependencies = ["fastapi>=0.110", "clerk-backend-api>=7.0.0"]\n'
        ),
        "web/package.json": '{"name": "web", "dependencies": {"@clerk/clerk-react": "^5.61.9", "react": "^19"}}\n',
    })

    deps = {f.key: set(f.attrs["dependencies"]) for f in PackagesAdapter().extract(tree).facts}

    assert deps == {
        "backend": {"fastapi", "clerk-backend-api"},
        "web": {"@clerk/clerk-react", "react"},
    }
