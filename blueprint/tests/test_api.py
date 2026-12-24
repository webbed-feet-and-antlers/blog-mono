"""The local API, tested through ASGITransport against a temporary repository."""

import json

import httpx
import pytest

from blueprint.api.main import FRONTEND_DIST, create_app
from blueprint.config import Config
from blueprint.maker import maker
from blueprint.model.manifest import MANIFEST_PATH
from blueprint.snapshot import CodeFile, CodeGraph, CodeSymbol
from repos import REPO, EmptySource, SourceWithCode


@pytest.fixture
async def client(make_repo, tmp_path):
    root, shas = make_repo([REPO, {"web/src/new.ts": "export const x = 1;\n"}])
    app = create_app(Config(root, tmp_path / "scratch"), source=EmptySource())
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
        c.root, c.shas = root, shas
        yield c


async def test_health_and_repo_say_which_repository_this_is(client):
    assert (await client.get("/api/health")).json() == {"status": "ok"}

    repo = (await client.get("/api/repo")).json()

    assert (repo["name"], repo["head_ref"], repo["head"]) == (client.root.name, "main", client.shas[1])


async def test_refs_feed_the_picker(client):
    refs = (await client.get("/api/refs")).json()

    assert [r["name"] for r in refs] == ["main"]
    assert refs[0]["sha"] == client.shas[1]


async def test_extract_then_read_the_snapshot(client):
    summary = (await client.post("/api/extract", json={"ref": "main"})).json()

    assert summary["commit"] == client.shas[1]
    assert summary["counts"]["container"] == 2
    listed = (await client.get("/api/snapshots")).json()
    assert [s["commit"] for s in listed] == [client.shas[1]]
    snapshot = (await client.get(f"/api/snapshots/{client.shas[1]}")).json()
    assert {n["kind"] for n in snapshot["nodes"]} >= {"repo", "system", "container", "component"}


async def test_extract_reports_a_bad_ref_instead_of_crashing(client):
    response = await client.post("/api/extract", json={"ref": "nope"})

    assert response.status_code == 404
    assert "unknown ref 'nope'" in response.json()["detail"]


async def test_reading_a_map_made_by_an_earlier_pipeline_takes_it_again(client, tmp_path):
    summary = (await client.post("/api/extract", json={"ref": "main"})).json()
    path = tmp_path / "scratch" / "snapshots" / f"{summary['commit']}.json"
    stored = json.loads(path.read_text())
    stored["made_by"] = ""
    path.write_text(json.dumps(stored))

    snapshot = (await client.get(f"/api/snapshots/{summary['commit']}")).json()

    assert snapshot["made_by"] == maker(client.root / MANIFEST_PATH)
    assert snapshot["ref"] == "main"


async def test_diff_can_start_from_the_last_snapshot_marked_seen(client):
    assert (await client.put("/api/state", json={"last_seen": {client.root.name: client.shas[0]}})).status_code == 200

    result = (await client.get("/api/diff", params={"base": "last_seen", "head": "main"})).json()

    assert result["base_commit"] == client.shas[0]
    assert result["nodes"]["cmp-web-core"]["state"] == "changed"
    assert result["code_only"] == []


async def test_diff_without_a_last_seen_ref_says_so(client):
    response = await client.get("/api/diff", params={"base": "last_seen", "head": "main"})

    assert response.status_code == 409
    assert "nothing has been marked seen" in response.json()["detail"]


# --- the code of a file on the map -------------------------------------------

LIB = '"""Helpers."""\n\n\ndef greet(name):\n    """Say hello.\n\n    At length.\n    """\n    return "hi " + name\n\n\nclass Greeter:\n    """Greets."""\n\n    def hi(self):\n        return greet("you")\n'
BIG = "".join(f"x{i} = {i}\n" for i in range(250))
TS = "/** Fetch a thing. */\nexport function fetchThing(id: string) {\n  return id;\n}\n"


@pytest.fixture
async def code_client(make_repo, tmp_path):
    root, shas = make_repo([REPO, {"svc/src/lib.py": LIB, "svc/src/big.py": BIG, "web/src/api.ts": TS}])
    code = CodeGraph(
        files=[
            CodeFile(path="svc/src/lib.py", lines=16),
            CodeFile(path="svc/src/big.py", lines=250),
            CodeFile(path="web/src/api.ts", lines=4),
        ],
        symbols=[
            CodeSymbol(id="svc/src/lib.py#greet", file="svc/src/lib.py", name="greet", kind="function", line=4),
            CodeSymbol(id="svc/src/lib.py#Greeter", file="svc/src/lib.py", name="Greeter", kind="class", line=12),
            CodeSymbol(id="svc/src/lib.py#Greeter.hi", file="svc/src/lib.py", name="hi", kind="method", line=15, owner="svc/src/lib.py#Greeter"),
            CodeSymbol(id="web/src/api.ts#fetchThing", file="web/src/api.ts", name="fetchThing", kind="function", line=2),
        ],
    )
    app = create_app(Config(root, tmp_path / "scratch"), source=SourceWithCode(code))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
        c.root, c.shas = root, shas
        assert (await c.post("/api/extract", json={"ref": "main"})).status_code == 200
        yield c


async def test_the_source_of_a_file_is_read_from_the_commit(code_client):
    response = await code_client.get(f"/api/snapshots/{code_client.shas[1]}/source", params={"path": "svc/src/lib.py"})

    body = response.json()
    assert response.status_code == 200
    assert (body["path"], body["from"], body["to"], body["total"]) == ("svc/src/lib.py", 1, 16, 16)
    assert body["lines"][3] == "def greet(name):"


async def test_a_range_of_lines_is_served_and_never_more_than_two_hundred_at_a_time(code_client):
    at = f"/api/snapshots/{code_client.shas[1]}/source"
    whole = (await code_client.get(at, params={"path": "svc/src/big.py"})).json()
    part = (await code_client.get(at, params={"path": "svc/src/big.py", "start": 201, "end": 400})).json()
    past = (await code_client.get(at, params={"path": "svc/src/lib.py", "start": 10, "end": 999})).json()

    assert (whole["from"], whole["to"], whole["total"], len(whole["lines"])) == (1, 200, 250, 200)
    assert (part["from"], part["to"], len(part["lines"])) == (201, 250, 50)
    assert (past["from"], past["to"], len(past["lines"])) == (10, 16, 7)


async def test_only_a_code_file_of_the_map_can_be_read(code_client):
    at = f"/api/snapshots/{code_client.shas[1]}/source"

    for path in ("README.md", "../etc/passwd", "/etc/passwd", "svc/src/nope.py", ""):
        response = await code_client.get(at, params={"path": path})
        assert response.status_code == 404, path
    detail = (await code_client.get(at, params={"path": "README.md"})).json()["detail"]
    assert "not a code file of this map" in detail
    missing = await code_client.get("/api/snapshots/" + "0" * 40 + "/source", params={"path": "svc/src/lib.py"})
    assert missing.status_code == 404


async def test_the_function_at_a_line_comes_with_its_whole_docstring_and_where_it_ends(code_client):
    at = f"/api/snapshots/{code_client.shas[1]}/symbol"
    greet = (await code_client.get(at, params={"path": "svc/src/lib.py", "line": 4})).json()
    greeter = (await code_client.get(at, params={"path": "svc/src/lib.py", "line": 12})).json()
    hi = (await code_client.get(at, params={"path": "svc/src/lib.py", "line": 15})).json()

    assert (greet["kind"], greet["doc"], greet["end_line"]) == ("function", "Say hello.\n\nAt length.", 9)
    assert (greeter["kind"], greeter["doc"], greeter["end_line"]) == ("class", "Greets.", 16)
    assert (hi["kind"], hi["end_line"]) == ("method", 16)


async def test_where_something_ends_is_read_from_the_next_declaration_when_the_language_does_not_say(code_client):
    response = await code_client.get(f"/api/snapshots/{code_client.shas[1]}/symbol", params={"path": "web/src/api.ts", "line": 2})

    body = response.json()
    assert response.status_code == 200
    assert (body["kind"], body["doc"], body["end_line"]) == ("function", "Fetch a thing.", 4)


async def test_a_line_with_nothing_starting_on_it_is_not_found(code_client):
    response = await code_client.get(f"/api/snapshots/{code_client.shas[1]}/symbol", params={"path": "svc/src/lib.py", "line": 3})
    elsewhere = await code_client.get(f"/api/snapshots/{code_client.shas[1]}/symbol", params={"path": "README.md", "line": 1})

    assert response.status_code == 404
    assert "no function or class" in response.json()["detail"]
    assert elsewhere.status_code == 404


async def test_the_built_frontend_is_served_but_never_over_api_paths(make_repo, tmp_path):
    root, _ = make_repo([REPO])
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>blueprint</html>")
    app = create_app(Config(root, tmp_path / "scratch"), source=EmptySource(), frontend_dist=dist)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as c:
        assert (await c.get("/")).text == "<html>blueprint</html>"
        assert (await c.get("/some/route")).status_code == 200
        assert (await c.get("/api/nothing-here")).status_code == 404


def test_the_default_frontend_path_is_the_built_app_beside_the_backend():
    # `blueprint serve` finds the SPA at <project>/frontend/dist without being told.
    assert FRONTEND_DIST.name == "dist"
    assert FRONTEND_DIST.parent.name == "frontend"
    assert (FRONTEND_DIST.parents[1] / "pyproject.toml").is_file()
