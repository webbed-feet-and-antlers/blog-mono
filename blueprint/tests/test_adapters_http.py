"""RoutesAdapter (FastAPI routes via ast) and ClientsAdapter (API path literals)."""

from textwrap import dedent

from blueprint.adapters.http_clients import ClientsAdapter
from blueprint.adapters.http_routes import RoutesAdapter

ROUTES_PY = dedent("""\
    from fastapi import APIRouter

    router = APIRouter(prefix="/api/documents", tags=["documents"])


    @router.post("", response_model=DocumentOut, status_code=201)
    async def upload_document(): ...


    @router.get("/{document_id}/file")
    async def document_file(): ...


    @router.post(
        "/{document_id}/slides/{page}", response_model=Slides
    )
    async def slides(): ...
    """)


def keys(facts):
    return sorted(f.key for f in facts)


def test_routes_join_the_router_prefix_with_each_decorator_path(make_tree):
    tree = make_tree({"app/routes/documents.py": ROUTES_PY})

    facts = RoutesAdapter().extract(tree).facts

    assert keys(facts) == [
        "GET /api/documents/{}/file",
        "POST /api/documents",
        "POST /api/documents/{}/slides/{}",
    ]
    assert all(f.file == "app/routes/documents.py" for f in facts)
    assert [f.line for f in facts if f.key == "POST /api/documents"] == [6]


def test_app_level_routes_have_no_prefix(make_tree):
    tree = make_tree({
        "embeddings/server.py": dedent("""\
            app = FastAPI()

            @app.get("/health")
            async def health(): ...

            @app.post("/embed/bulk", response_model=Bulk, status_code=202)
            async def bulk(): ...
            """),
    })

    assert keys(RoutesAdapter().extract(tree).facts) == ["GET /health", "POST /embed/bulk"]


def test_include_router_prefix_reaches_the_router_module_it_names(make_tree):
    tree = make_tree({
        "pkg/main.py": dedent("""\
            from pkg import things
            app.include_router(things.router, prefix="/v2")
            """),
        "pkg/things.py": dedent("""\
            from fastapi import APIRouter
            router = APIRouter(prefix="/api/things")

            @router.get("/{thing_id}")
            async def get_thing(): ...
            """),
    })

    assert keys(RoutesAdapter().extract(tree).facts) == ["GET /v2/api/things/{}"]


CLIENT_TS = dedent("""\
    export async function getDocument(id: string) {
      return request<DocumentDetail>(`/api/documents/${id}`);
    }
    export function getDocumentFileUrl(id: string): string {
      return withToken(`/api/documents/${id}/file`);
    }
    export async function listContent(params: URLSearchParams) {
      const qs = params.toString();
      return request<ContentItem[]>(`/api/content${qs ? `?${qs}` : ""}`);
    }
    export async function reflectOnLearner(force: boolean) {
      return request(`/api/memory/reflect?force=${force}`, { method: "POST" });
    }
    export async function track(events) {
      await fetch(withToken("/api/activity"), { method: "POST", keepalive: true });
    }
    const article = "/blog/hello-world";
    """)


def test_client_literals_are_normalised_to_method_and_path(make_tree):
    tree = make_tree({"web/src/api/client.ts": CLIENT_TS})

    facts = ClientsAdapter().extract(tree).facts

    assert sorted((f.key, f.line) for f in facts) == [
        ("GET /api/content", 9),
        ("GET /api/documents/{}", 2),
        ("GET /api/documents/{}/file", 5),
        ("POST /api/activity", 15),
        ("POST /api/memory/reflect", 12),
    ]
    assert all(f.file == "web/src/api/client.ts" for f in facts)


def test_astro_frontmatter_and_send_beacon_are_read_too(make_tree):
    tree = make_tree({
        "site/src/pages/x.astro": dedent("""\
            ---
            const res = await fetch("/api/content?x=1");
            navigator.sendBeacon(withToken("/api/activity"), blob);
            ---
            <html></html>
            """),
    })

    assert keys(ClientsAdapter().extract(tree).facts) == ["GET /api/content", "POST /api/activity"]
