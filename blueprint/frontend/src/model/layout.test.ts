import assert from "node:assert/strict";
import { test } from "node:test";

import type { Edge, Node, Snapshot } from "./types.ts";
import { buildView } from "./view.ts";
import { BOX, layout, SMALL } from "./layout.ts";

function node(id: string, kind: Node["kind"], parent: string | null, name = id): Node {
  return { id, kind, parent, name, source: "auto", files: [], file_count: 0, badges: [], routes_exposed: [], routes_called: [], evidence: [], attrs: {} };
}
function edge(src: string, dst: string, kind: Edge["kind"]): Edge {
  return { id: `e-${src}-${dst}-${kind}`, src, dst, kind, type: "call", count: 1, weight: 1, routes: [], evidence: [] };
}
function snapshot(nodes: Node[], edges: Edge[]): Snapshot {
  return {
    schema_version: 1, repo: "demo", ref: "main", commit: "c", generated_at: "", tool: {}, params: {}, root: "repo",
    nodes, edges, coverage: { code_files: 0, tests: 0, assigned: 0, unparsed: [], units: {} }, unassigned: {}, gaps: [],
  };
}

const repo = snapshot(
  [
    node("repo", "repo", null, "demo"),
    node("sys-api", "system", "repo", "API"),
    node("ctr-api", "container", "sys-api", "api"),
    node("cmp-a", "component", "ctr-api", "a"), node("cmp-b", "component", "ctr-api", "b"), node("cmp-c", "component", "ctr-api", "c"),
    node("ctr-other", "container", "sys-api", "other"),
    node("sys-web", "system", "repo", "Web"),
    node("ext-clerk", "external", "repo", "Clerk"), node("ext-fly", "external", "repo", "Fly.io"),
    node("actor-student", "actor", "repo", "Student"),
  ],
  [
    edge("cmp-a", "cmp-b", "code"), edge("cmp-b", "cmp-c", "code"),
    edge("actor-student", "cmp-a", "http"),
    edge("cmp-c", "ext-clerk", "external"), edge("cmp-b", "ext-fly", "external"),
    edge("sys-web", "cmp-a", "http"),
  ],
);

test("an edge puts the caller left of the callee", () => {
  const { boxes } = layout(buildView(repo, "ctr-api"));
  assert.ok(boxes.get("cmp-a")!.column < boxes.get("cmp-b")!.column);
  assert.ok(boxes.get("cmp-b")!.column < boxes.get("cmp-c")!.column);
});

test("own boxes sit inside the boundary, externals and actors outside it", () => {
  const view = buildView(repo, "ctr-api");
  const placed = layout(view);
  const bounds = placed.boundary!;
  assert.ok(bounds, "a container view has a boundary");
  for (const b of view.boxes) {
    const p = placed.boxes.get(b.id)!;
    if (b.role === "own") {
      assert.ok(p.x >= bounds.x && p.y >= bounds.y, `${b.id} starts inside`);
      assert.ok(p.x + p.width <= bounds.x + bounds.width, `${b.id} ends inside`);
      assert.ok(p.y + p.height <= bounds.y + bounds.height, `${b.id} fits vertically`);
    } else if (b.role === "external") {
      assert.ok(p.x >= bounds.x + bounds.width, `${b.id} is to the right`);
    } else {
      assert.ok(p.x + p.width <= bounds.x, `${b.id} is to the left`);
    }
  }
});

test("no two boxes overlap", () => {
  const view = buildView(repo, "ctr-api");
  const placed = layout(view);
  const all = view.boxes.map((b) => ({ id: b.id, ...placed.boxes.get(b.id)! }));
  for (const a of all) {
    for (const b of all) {
      if (a === b) continue;
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      assert.ok(apart, `${a.id} overlaps ${b.id}`);
    }
  }
});

test("the same view always lays out the same way", () => {
  const view = buildView(repo, "ctr-api");
  assert.deepEqual(layout(view), layout(view));
});

test("boxes are the size the layout says they are", () => {
  const view = buildView(repo, "ctr-api");
  const placed = layout(view);
  assert.deepEqual([placed.boxes.get("cmp-a")!.width, placed.boxes.get("cmp-a")!.height], [BOX.width, BOX.height]);
  assert.deepEqual([placed.boxes.get("ext-clerk")!.width, placed.boxes.get("ext-clerk")!.height], [SMALL.width, SMALL.height]);
});

test("the repo view has no boundary and still separates sides", () => {
  const view = buildView(repo, "repo");
  const placed = layout(view);
  assert.equal(placed.boundary, null);
  assert.ok(placed.boxes.get("actor-student")!.x < placed.boxes.get("sys-api")!.x);
  assert.ok(placed.boxes.get("ext-clerk")!.x > placed.boxes.get("sys-api")!.x);
});

test("a cycle does not drag every box into the last column", () => {
  const cyclic = snapshot(repo.nodes, [...repo.edges, edge("cmp-c", "cmp-a", "code")]);
  const { boxes } = layout(buildView(cyclic, "ctr-api"));
  assert.ok(boxes.get("cmp-a")!.column < boxes.get("cmp-b")!.column);
  assert.ok(boxes.get("cmp-b")!.column < boxes.get("cmp-c")!.column);
});

test("a long side column wraps instead of growing without end", () => {
  const many = Array.from({ length: 17 }, (_, i) => node(`ext-${i}`, "external", "repo", `Ext ${i}`));
  const wide = snapshot(
    [...repo.nodes, ...many],
    [...repo.edges, ...many.map((ext) => edge("cmp-a", ext.id, "external"))],
  );
  const view = buildView(wide, "ctr-api");
  const placed = layout(view);
  const perColumn = new Map<number, number>();
  for (const b of view.boxes) {
    if (b.role !== "external") continue;
    const column = placed.boxes.get(b.id)!.column;
    perColumn.set(column, (perColumn.get(column) ?? 0) + 1);
  }
  assert.ok(Math.max(...perColumn.values()) <= 8, `tallest column holds ${Math.max(...perColumn.values())}`);
  assert.ok(perColumn.size >= 3, `spread over ${perColumn.size} columns`);
});
