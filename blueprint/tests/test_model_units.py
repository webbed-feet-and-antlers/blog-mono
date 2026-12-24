"""Units (the container level) come from deploy and package facts, never folder names."""

from blueprint.adapters.base import Fact
from blueprint.model.units import build_units


def deployed(key, file, role, roots, tech, platform=None, line=None):
    return Fact("deployable", key, file, {"role": role, "code_roots": roots, "tech": tech, "platform": platform}, line)


def package(key, file, name, ecosystem="python", kind="library"):
    return Fact("package_root", key, file, {"name": name, "ecosystem": ecosystem, "kind": kind, "dependencies": []})


FACTS = [
    deployed("inkpens-study", "study-app/Dockerfile", "service", ["study-app/backend/app"], "Python", "Fly.io", 19),
    deployed("inkpens-study-web", "study-app/Dockerfile", "web_app", ["study-app/frontend"], "JavaScript", "Fly.io", 1),
    deployed("site", ".github/workflows/deploy.yml", "static_site", ["site"], "Astro", "GitHub Pages"),
    package("study-app/backend", "study-app/backend/pyproject.toml", "study-app-backend"),
    package("study-app/frontend", "study-app/frontend/package.json", "study-app-frontend", "node"),
    package("site", "site/package.json", "the-inkpens-site", "node"),
    package("embeddings", "embeddings/pyproject.toml", "embeddings"),
    Fact("route", "POST /embed", "embeddings/server.py", {}, 200),
]


def test_each_deployable_is_a_container_and_its_package_roots_do_not_repeat_it():
    units = build_units(FACTS)

    assert [(u.id, u.kind, u.platform, u.system, u.code_roots) for u in units] == [
        ("ctr-embeddings", "service", None, "embeddings", ("embeddings",)),
        ("ctr-inkpens-study", "service", "Fly.io", "study-app", ("study-app/backend/app",)),
        ("ctr-inkpens-study-web", "web_app", "Fly.io", "study-app", ("study-app/frontend",)),
        ("ctr-site", "static_site", "GitHub Pages", "site", ("site",)),
    ]


def test_a_container_keeps_the_evidence_that_declared_it():
    study = next(u for u in build_units(FACTS) if u.id == "ctr-inkpens-study")

    assert study.evidence == (("study-app/Dockerfile", 19),)
    assert study.tech == "Python"


def test_an_undeployed_package_with_routes_is_a_service_and_a_plain_one_is_a_library():
    facts = [package("libx", "libx/pyproject.toml", "libx"), *FACTS[-2:]]

    kinds = {u.id: u.kind for u in build_units(facts)}

    assert kinds == {"ctr-libx": "library", "ctr-embeddings": "service"}
