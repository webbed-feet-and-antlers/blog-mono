"""DeployAdapter: deployable units from Dockerfiles, fly.toml and deploy workflows."""

from textwrap import dedent

from blueprint.adapters.deploy import DeployAdapter

# The real study-app Dockerfile, trimmed: a JS-bundle stage whose dist is
# copied into the server stage.
STUDY_DOCKERFILE = dedent("""\
    # Study app — one image, one origin: uvicorn serves the API and the built SPA.
    FROM node:22-slim AS frontend
    ARG VITE_CLERK_PUBLISHABLE_KEY
    WORKDIR /build
    COPY frontend/package.json frontend/package-lock.json ./
    RUN npm ci
    COPY frontend/ ./
    RUN npm run build

    FROM python:3.13-slim
    RUN apt-get update \\
        && apt-get install -y --no-install-recommends libreoffice ffmpeg \\
        && rm -rf /var/lib/apt/lists/*
    WORKDIR /app/study-app/backend
    COPY backend/pyproject.toml backend/uv.lock ./
    RUN uv sync --frozen --no-dev
    COPY backend/app ./app
    COPY backend/alembic.ini ./
    COPY backend/migrations ./migrations
    COPY --from=frontend /build/dist /app/study-app/frontend/dist
    ENV PYTHONUNBUFFERED=1 \\
        DB_PATH=/data/study_app.db
    EXPOSE 8000
    CMD [".venv/bin/uvicorn", "app.main:app"]
    """)

FLY_TOML = 'app = "inkpens-study"\nprimary_region = "lhr"\n\n[build]\ndockerfile = "Dockerfile"\n'

# The directories the Dockerfile copies in; a source root only counts if it exists.
STUDY_SOURCES = {
    "study-app/frontend/package.json": '{"name": "study-app-frontend"}',
    "study-app/frontend/src/main.tsx": "",
    "study-app/backend/app/main.py": "",
    "study-app/backend/pyproject.toml": '[project]\nname = "study-app-backend"\n',
    "study-app/backend/alembic.ini": "",
}


def roles(facts):
    return sorted((f.key, f.attrs["role"], f.attrs["code_roots"], f.attrs["tech"]) for f in facts)


def test_a_js_bundle_stage_copied_into_a_server_stage_is_two_deployables(make_tree):
    tree = make_tree({"study-app/Dockerfile": STUDY_DOCKERFILE, "study-app/fly.toml": FLY_TOML, **STUDY_SOURCES})

    facts = DeployAdapter().extract(tree).facts

    assert roles(facts) == [
        ("inkpens-study", "service", ["study-app/backend/app"], "Python"),
        ("inkpens-study-web", "web_app", ["study-app/frontend"], "JavaScript"),
    ]
    assert {f.file for f in facts} == {"study-app/Dockerfile"}
    assert {f.attrs["platform"] for f in facts} == {"Fly.io"}


def test_without_fly_toml_the_deployable_is_named_after_its_directory(make_tree):
    tree = make_tree({"study-app/Dockerfile": STUDY_DOCKERFILE, **STUDY_SOURCES})

    facts = DeployAdapter().extract(tree).facts

    assert sorted(f.key for f in facts) == ["study-app", "study-app-web"]
    assert {f.attrs["platform"] for f in facts} == {None}


def test_a_single_stage_dockerfile_is_one_service(make_tree):
    tree = make_tree({
        "svc/Dockerfile": "FROM python:3.13-slim\nWORKDIR /app\nCOPY src ./src\nCOPY requirements.txt ./\n",
        "svc/src/main.py": "",
        "svc/requirements.txt": "",
    })

    facts = DeployAdapter().extract(tree).facts

    assert roles(facts) == [("svc", "service", ["svc/src"], "Python")]


def test_a_pages_workflow_declares_a_static_site_with_its_source_directory(make_tree):
    tree = make_tree({
        ".github/workflows/deploy.yml": dedent("""\
            name: Deploy to GitHub Pages
            on:
              push:
                branches: [main]
            jobs:
              build:
                runs-on: ubuntu-latest
                steps:
                  - uses: actions/checkout@v4
                  - uses: withastro/action@v6
                    with:
                      path: ./site
                      node-version: 22
              deploy:
                runs-on: ubuntu-latest
                steps:
                  - uses: actions/deploy-pages@v5
            """),
        "site/package.json": '{"name": "site"}',
    })

    facts = DeployAdapter().extract(tree).facts

    assert roles(facts) == [("site", "static_site", ["site"], "Astro")]
    assert [f.file for f in facts] == [".github/workflows/deploy.yml"]
    assert facts[0].attrs["platform"] == "GitHub Pages"
