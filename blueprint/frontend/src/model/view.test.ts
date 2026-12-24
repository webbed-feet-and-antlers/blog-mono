import assert from "node:assert/strict";
import { test } from "node:test";

import type { Diff, Edge, Node, Snapshot } from "./types.ts";
import { FOLD_ID, buildView, foldServices, hideUnchanged, rollup } from "./view.ts";

// A small hand-made snapshot: repo > system > container > component, plus an external.
function node(id: string, kind: Node["kind"], parent: string | null, name = id): Node {
  return { id, kind, parent, name, source: "auto", files: [], file_count: 0, badges: [], routes_exposed: [], routes_called: [], evidence: [], attrs: {} };
}
function edge(src: string, dst: string, kind: Edge["kind"], routes: string[] = []): Edge {
  return { id: `e-${src}-${dst}-${kind}`, src, dst, kind, type: "call", count: 1, weight: 1, routes, evidence: [] };
}

const snapshot: Snapshot = {
  schema_version: 1, repo: "demo", ref: "main", commit: "c", generated_at: "", tool: {}, params: {}, root: "repo",
  nodes: [
    node("repo", "repo", null),
    node("sys-api", "system", "repo"), node("sys-web", "system", "repo"),
    node("ctr-api", "container", "sys-api"), node("ctr-web", "container", "sys-web"),
    node("cmp-api-core", "component", "ctr-api"), node("cmp-api-agent", "component", "ctr-api"),
    node("cmp-web-core", "component", "ctr-web"),
    node("ext-clerk", "external", "repo", "Clerk"), node("ext-fly", "external", "repo", "Fly.io"),
    node("actor-student", "actor", "repo", "Student"),
  ],
  edges: [
    edge("cmp-api-core", "cmp-api-agent", "code"),
    edge("cmp-web-core", "cmp-api-core", "http", ["GET /api/x"]),
    edge("cmp-api-agent", "ext-clerk", "external"),
    edge("ctr-api", "ext-fly", "deploy"),
  ],
  coverage: { code_files: 0, tests: 0, assigned: 0, unparsed: [], units: {} },
  unassigned: {}, gaps: [],
};

test("the repo view shows systems, externals and actors and nothing deeper", () => {
  const view = buildView(snapshot, "repo", null);
  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["actor-student", "ext-clerk", "ext-fly", "sys-api", "sys-web"]);
  assert.deepEqual(view.crumbs.map((c) => c.id), ["repo"]);
});

test("at the repo level externals and actors sit at the side, not among the systems", () => {
  const view = buildView(snapshot, "repo", null);
  assert.deepEqual(
    view.boxes.filter((b) => b.role === "own").map((b) => b.id),
    ["sys-api", "sys-web"],
  );
  assert.equal(view.boxes.find((b) => b.id === "ext-clerk")?.role, "external");
  assert.equal(view.boxes.find((b) => b.id === "actor-student")?.role, "actor");
  // The whole context is listed, connected or not.
  assert.equal(view.boxes.find((b) => b.id === "ext-fly")?.role, "external");
});

test("inside a container the edges are rolled up to what is on screen", () => {
  const view = buildView(snapshot, "ctr-api", null);
  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["cmp-api-agent", "cmp-api-core", "ext-clerk", "ext-fly", "sys-web"]);
  const byPair = Object.fromEntries(view.edges.map((e) => [`${e.src}>${e.dst}>${e.kind}`, e]));
  assert.equal(byPair["cmp-api-core>cmp-api-agent>code"].count, 1);
  // A component in another system is shown as that system, with its routes kept.
  assert.deepEqual(byPair["sys-web>cmp-api-core>http"].routes, ["GET /api/x"]);
  assert.deepEqual(byPair["cmp-api-agent>ext-clerk>external"].count, 1);
  // An edge from the container itself comes off its boundary.
  assert.equal(byPair["ctr-api>ext-fly>deploy"]?.count, 1);
  assert.deepEqual(view.crumbs.map((c) => c.id), ["repo", "sys-api", "ctr-api"]);
});

test("a system view shows its containers and their outside connections", () => {
  const view = buildView(snapshot, "sys-api", null);
  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["ctr-api", "ext-clerk", "ext-fly", "sys-web"]);
});

test("changes roll up to the boxes on screen", () => {
  const diff = {
    nodes: {
      "cmp-api-agent": { id: "cmp-api-agent", state: "added" },
      "cmp-web-core": { id: "cmp-web-core", state: "changed", detail: "routes" },
      "cmp-gone": { id: "cmp-gone", state: "removed" },
    },
  } as unknown as Diff;
  const nodes = new Map([...snapshot.nodes, node("cmp-gone", "component", "ctr-web")].map((n) => [n.id, n]));

  const counts = rollup(nodes, diff);

  assert.deepEqual(counts.get("ctr-api"), { added: 1, changed: 0, removed: 0 });
  assert.deepEqual(counts.get("sys-web"), { added: 0, changed: 1, removed: 1 });
  assert.deepEqual(counts.get("repo"), { added: 1, changed: 1, removed: 1 });
  assert.equal(counts.get("ext-clerk"), undefined);
});

test("a box with changes inside says so on screen", () => {
  const diff = { nodes: { "cmp-api-agent": { id: "cmp-api-agent", state: "added" } } } as unknown as Diff;

  const view = buildView(snapshot, "sys-api", diff);

  assert.deepEqual(view.boxes.find((b) => b.id === "ctr-api")?.changes, { added: 1, changed: 0, removed: 0 });
  assert.equal(view.boxes.find((b) => b.id === "ctr-api")?.drill, true);
  assert.equal(view.boxes.find((b) => b.id === "ctr-api")?.children, 2);
  const inside = buildView(snapshot, "ctr-api", diff);
  assert.equal(inside.boxes.find((b) => b.id === "cmp-api-agent")?.children, 0);
});

test("a removed component shows as a ghost, with the edges it used to have", () => {
  const gone = node("cmp-gone", "component", "ctr-api", "gone");
  const base: Snapshot = {
    ...snapshot,
    nodes: [...snapshot.nodes, gone],
    edges: [...snapshot.edges, edge("cmp-gone", "ext-clerk", "external"), edge("cmp-gone", "cmp-nowhere", "code")],
  };
  const diff = { nodes: { "cmp-gone": { id: "cmp-gone", state: "removed" } }, edges: {} } as unknown as Diff;

  const view = buildView(snapshot, "ctr-api", diff, base);

  const ghost = view.boxes.find((b) => b.id === "cmp-gone");
  assert.equal(ghost?.state, "removed");
  assert.equal(ghost?.role, "own");
  assert.equal(ghost?.drill, false);
  const ghostEdge = view.edges.find((e) => e.src === "cmp-gone");
  assert.deepEqual([ghostEdge?.dst, ghostEdge?.state], ["ext-clerk", "removed"]);
});

test("hiding unchanged boxes keeps what changed and what it still connects to", () => {
  const diff = { nodes: { "cmp-api-agent": { id: "cmp-api-agent", state: "added" } }, edges: {} } as unknown as Diff;

  const view = hideUnchanged(buildView(snapshot, "ctr-api", diff));

  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["cmp-api-agent", "ext-clerk", "ext-fly"]);
  assert.deepEqual(view.edges.map((e) => e.id).sort(), ["cmp-api-agent|ext-clerk|external", "ctr-api|ext-fly|deploy"]);
});

// A container whose two components between them use five services, and that deploys to a sixth thing.
const used = ["clerk", "supabase", "openrouter", "github", "umami"].map((s) => node(`ext-${s}`, "external", "repo", s));
const busy: Snapshot = {
  ...snapshot,
  nodes: [...snapshot.nodes, ...used.filter((n) => n.id !== "ext-clerk")],
  edges: [
    ...snapshot.edges,
    edge("cmp-api-core", "ext-supabase", "external"),
    edge("cmp-api-core", "ext-supabase", "external"),
    edge("cmp-api-core", "ext-openrouter", "external"),
    edge("cmp-api-agent", "ext-openrouter", "external"),
    edge("cmp-api-agent", "ext-github", "external"),
    edge("cmp-api-agent", "ext-umami", "external"),
    edge("cmp-api-core", "ext-clerk", "http", ["GET /api/session"]),
  ],
};

test("the services a view uses are folded into one box, with one arrow from each thing that uses them", () => {
  const view = foldServices(buildView(busy, "ctr-api"));

  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["cmp-api-agent", "cmp-api-core", "ext-fly", FOLD_ID, "sys-web"]);
  const fold = view.boxes.find((b) => b.id === FOLD_ID)!;
  assert.equal(fold.node.name, "5 services");
  assert.equal(fold.role, "external");
  assert.equal(fold.drill, false);
  assert.equal(fold.children, 5);

  const into = Object.fromEntries(view.edges.filter((e) => e.dst === FOLD_ID).map((e) => [`${e.src}>${e.kind}`, e]));
  // An arrow into the fold counts services, not the code that refers to them: "two services" can be read.
  assert.equal(into["cmp-api-agent>external"].count, 4, "openrouter, github, umami and Clerk");
  assert.equal(into["cmp-api-core>external"].count, 2, "supabase, however often referred to, and openrouter");
  assert.equal(into["cmp-api-core>external"].weight, 3, "the references are still kept, as weight");
  // Kinds stay apart: a call to a route is not the same thing as using a package.
  assert.deepEqual([into["cmp-api-core>http"].count, into["cmp-api-core>http"].routes], [1, ["GET /api/session"]]);
  assert.equal(view.edges.filter((e) => e.dst === FOLD_ID).length, 3);
});

test("a fold lists its services, most used first, and who uses each", () => {
  const view = foldServices(buildView(busy, "ctr-api"));
  const fold = view.boxes.find((b) => b.id === FOLD_ID)!;

  assert.deepEqual(
    fold.folds?.map((f) => [f.box.node.name, f.usedBy]),
    [
      ["Clerk", ["cmp-api-agent", "cmp-api-core"]],
      ["openrouter", ["cmp-api-agent", "cmp-api-core"]],
      ["github", ["cmp-api-agent"]],
      ["supabase", ["cmp-api-core"]],
      ["umami", ["cmp-api-agent"]],
    ],
  );
});

test("everything that is no service keeps its place: boxes, arrows and the deploy target", () => {
  const plain = buildView(busy, "ctr-api");
  const view = foldServices(plain);

  assert.deepEqual(
    view.boxes.filter((b) => b.id !== FOLD_ID).map((b) => b.id),
    plain.boxes.filter((b) => b.role !== "external" || b.id === "ext-fly").map((b) => b.id),
  );
  const kept = plain.edges.filter((e) => e.dst === "ext-fly" || e.kind === "code" || (e.kind === "http" && e.dst !== "ext-clerk"));
  for (const e of kept) assert.deepEqual(view.edges.find((x) => x.id === e.id), e);
});

test("with fewer than two services to fold, the view is left as it is", () => {
  const view = buildView(snapshot, "ctr-api");
  assert.equal(foldServices(view), view, "only Clerk is a used service here; Fly.io is deployed to");
});

test("while comparing, a fold wears the changes among its services and so do its arrows", () => {
  const diff = {
    nodes: { "ext-umami": { id: "ext-umami", state: "added" } },
    edges: {
      "e-cmp-api-agent-ext-umami-external": { id: "e-cmp-api-agent-ext-umami-external", state: "added" },
      "e-cmp-api-agent-ext-github-external": { id: "e-cmp-api-agent-ext-github-external", state: "changed" },
    },
  } as unknown as Diff;
  const view = foldServices(buildView(busy, "ctr-api", diff));

  const fold = view.boxes.find((b) => b.id === FOLD_ID)!;
  assert.equal(fold.state, "added", "the strongest change inside wins, as on a rolled-up arrow");
  // What is inside a box is its boxes: the changed arrow is counted on the arrow, not here.
  assert.deepEqual(fold.changes, { added: 1, changed: 0, removed: 0 });
  assert.equal(fold.folds?.find((f) => f.box.node.name === "umami")?.box.state, "added");
  const into = Object.fromEntries(view.edges.filter((e) => e.dst === FOLD_ID).map((e) => [e.src, e]));
  assert.equal(into["cmp-api-agent"].state, "added");
  assert.equal(into["cmp-api-core"].state, "unchanged");
});

test("hiding unchanged boxes keeps a fold that has a change inside it", () => {
  const diff = { nodes: { "ext-umami": { id: "ext-umami", state: "added" } }, edges: {} } as unknown as Diff;
  const view = hideUnchanged(foldServices(buildView(busy, "ctr-api", diff)));
  assert.deepEqual(view.boxes.map((b) => b.id).sort(), ["ext-fly", FOLD_ID]);
});
