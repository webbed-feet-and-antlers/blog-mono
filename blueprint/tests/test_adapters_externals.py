"""ExternalsAdapter: which external systems the code talks to, and from where."""

from textwrap import dedent

from blueprint.adapters.externals import ExternalsAdapter

CATALOGUE = dedent("""\
    - id: clerk
      name: Clerk
      env: ["CLERK_SECRET_KEY", "VITE_CLERK_PUBLISHABLE_KEY"]
      packages: ["clerk-backend-api", "@clerk/*"]
      hosts: ["clerk.tech"]
    - id: openrouter
      name: OpenRouter
      env: ["OPENROUTER_API_KEY"]
      packages: ["openai"]
      hosts: ["openrouter.ai"]
    - id: devto
      name: dev.to
      env: ["DEV_TO_API_KEY"]
      hosts: ["dev.to"]
    """)

TREE = {
    "backend/.env.example": "OPENROUTER_API_KEY=…\nCLERK_SECRET_KEY=…\n",
    "frontend/.env.example": "VITE_CLERK_PUBLISHABLE_KEY=…\n",
    "backend/pyproject.toml": (
        '[project]\nname = "backend"\ndependencies = ["fastapi", "clerk-backend-api>=7", "openai>=1.40"]\n'
    ),
    "scripts/lib/devto.mjs": "const API = 'https://dev.to/api/articles';\n",
    "backend/app/llm.py": 'key = os.getenv("OPENROUTER_API_KEY")\n',
    "backend/app/auth.py": "from clerk_backend_api import authenticate_request\n",
    "backend/app/health.py": "import os\nfrom fastapi import APIRouter\n",
}


def uses(facts):
    return sorted((f.key, f.file, f.attrs["via"], f.attrs["evidence"]) for f in facts)


def test_externals_are_matched_by_env_name_package_and_host(make_tree):
    tree = make_tree(TREE)

    facts = ExternalsAdapter.from_yaml(CATALOGUE).extract(tree, external_imports={}).facts

    assert uses(facts) == [
        ("clerk", "backend/.env.example", "env", "CLERK_SECRET_KEY"),
        ("clerk", "backend/pyproject.toml", "package", "clerk-backend-api"),
        ("clerk", "frontend/.env.example", "env", "VITE_CLERK_PUBLISHABLE_KEY"),
        ("devto", "scripts/lib/devto.mjs", "host", "dev.to"),
        ("openrouter", "backend/.env.example", "env", "OPENROUTER_API_KEY"),
        ("openrouter", "backend/app/llm.py", "env", "OPENROUTER_API_KEY"),
        ("openrouter", "backend/pyproject.toml", "package", "openai"),
    ]


def test_a_path_pattern_marks_a_config_directory_as_evidence(make_tree):
    tree = make_tree({"study-app/supabase/config.toml": 'project_id = "study-app"\n'})
    catalogue = '- id: supabase\n  name: Supabase\n  paths: ["supabase/**"]\n'

    facts = ExternalsAdapter.from_yaml(catalogue).extract(tree, external_imports={}).facts

    assert uses(facts) == [("supabase", "study-app/supabase/config.toml", "path", "supabase/**")]


def test_graphify_external_imports_place_a_package_on_the_file_that_imports_it(make_tree):
    tree = make_tree(TREE)
    # Graphify labels Python imports by module name, JS ones by package name.
    imports = {
        "frontend/src/components/Auth.tsx": {"@clerk/clerk-react", "react"},
        "backend/app/auth.py": {"clerk_backend_api", "fastapi"},
    }

    facts = ExternalsAdapter.from_yaml(CATALOGUE).extract(tree, external_imports=imports).facts

    file_facts = sorted(
        (f.key, f.file, f.attrs["via"]) for f in facts
        if f.file in ("frontend/src/components/Auth.tsx", "backend/app/auth.py")
    )
    assert file_facts == [
        ("clerk", "backend/app/auth.py", "package"),
        ("clerk", "frontend/src/components/Auth.tsx", "package"),
    ]
