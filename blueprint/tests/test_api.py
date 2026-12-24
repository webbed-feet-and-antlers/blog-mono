"""The local API, tested through ASGITransport against a temporary repository."""

import json

import httpx
import pytest

from blueprint.api.main import FRONTEND_DIST, create_app
from blueprint.config import Config
from blueprint.maker import maker
from blueprint.model.manifest import MANIFEST_PATH
from repos import REPO, EmptySource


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
