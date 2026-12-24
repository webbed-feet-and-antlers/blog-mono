import assert from "node:assert/strict";
import { test } from "node:test";

import type { Diff, Edge, Node, Snapshot } from "./types.ts";
import { buildView, hideUnchanged, rollup } from "./view.ts";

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
