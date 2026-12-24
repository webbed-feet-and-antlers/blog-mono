import assert from "node:assert/strict";
import { test } from "node:test";

import type { Edge, Node, Snapshot } from "./types.ts";
import { FADED, labelShown, toFlow } from "./flow.ts";
import { layout } from "./layout.ts";
import { FOLD_ID, buildView, foldServices } from "./view.ts";

function node(id: string, kind: Node["kind"], parent: string | null, name = id): Node {
  return { id, kind, parent, name, source: "auto", files: [], file_count: 0, badges: [], routes_exposed: [], routes_called: [], evidence: [], attrs: {} };
}
function edge(src: string, dst: string, kind: Edge["kind"], routes: string[] = []): Edge {
  return { id: `e-${src}-${dst}-${kind}`, src, dst, kind, type: "call", count: 1, weight: 1, routes, evidence: [] };
}
const snapshot: Snapshot = {
  schema_version: 1, repo: "demo", ref: "main", commit: "c", generated_at: "", tool: {}, params: {}, root: "repo",
  nodes: [
    node("repo", "repo", null), node("sys-api", "system", "repo", "API"), node("ctr-api", "container", "sys-api", "api"),
    node("cmp-a", "component", "ctr-api", "a"), node("cmp-b", "component", "ctr-api", "b"),
    node("ext-clerk", "external", "repo", "Clerk"), node("ext-fly", "external", "repo", "Fly.io"),
  ],
  edges: [
    edge("cmp-a", "cmp-b", "code"), edge("cmp-b", "ext-clerk", "http", ["GET /api/x", "POST /api/y", "GET /api/z"]),
    edge("ctr-api", "ext-fly", "deploy"),
  ],
  coverage: { code_files: 0, tests: 0, assigned: 0, unparsed: [], units: {} }, unassigned: {}, gaps: [],
};
const opts = { selectedId: null, selectedEdge: null, competing: false, overrides: {} };

test("every edge ends on a node that is on screen, the boundary included", () => {
  const view = buildView(snapshot, "ctr-api");
  const { nodes, edges } = toFlow(view, layout(view), opts);
  const ids = new Set(nodes.map((n) => n.id));
  assert.ok(ids.has("ctr-api"), "the focus is drawn as the boundary");
  assert.equal(nodes.find((n) => n.id === "ctr-api")?.type, "boundary");
  for (const e of edges) {
    assert.ok(ids.has(e.source), `edge ${e.id}: source on screen`);
    assert.ok(ids.has(e.target), `edge ${e.id}: target on screen`);
  }
  const deploy = edges.find((e) => e.source === "ctr-api");
  assert.equal(deploy?.sourceHandle, "out", "an edge off the boundary uses its own handle");
});

test("an http edge is labelled with its size, or its one route kept short enough to fit", () => {
  const view = buildView(snapshot, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  // Three routes: the count is the headline, the routes themselves live in the inspector.
  assert.equal(edges.find((e) => e.target === "ext-clerk")?.label, "3 routes");
  assert.equal(edges.find((e) => e.target === "ext-fly")?.label, "deploys to");

  const lone: Snapshot = {
    ...snapshot,
    edges: [
      ...snapshot.edges.filter((e) => e.id !== "e-cmp-b-ext-clerk-http"),
      edge("cmp-b", "ext-clerk", "http", ["GET /api/x"]),
      edge("cmp-a", "cmp-b", "http", ["DELETE /api/content/{}"]),
    ],
  };
  const loneView = buildView(lone, "ctr-api");
  const labels = toFlow(loneView, layout(loneView), opts).edges;
  assert.equal(labels.find((e) => e.target === "ext-clerk")?.label, "GET /api/x");
  assert.equal(labels.find((e) => e.id === "cmp-a|cmp-b|http")?.label, "DELETE …/content/{}");
  assert.equal(labels.find((e) => e.id === "cmp-a|cmp-b|code")?.label, "", "a single plain link needs no label");
});

test("an arrow into the fold says how many services it stands for", () => {
  const many: Snapshot = {
    ...snapshot,
    nodes: [...snapshot.nodes, node("ext-supabase", "external", "repo", "Supabase"), node("ext-openrouter", "external", "repo", "OpenRouter")],
    edges: [
      ...snapshot.edges,
      edge("cmp-a", "ext-supabase", "external"), edge("cmp-a", "ext-openrouter", "external"), edge("cmp-b", "ext-clerk", "external"),
    ],
  };
  const view = foldServices(buildView(many, "ctr-api"));
  const { edges } = toFlow(view, layout(view), opts);
  const into = Object.fromEntries(edges.filter((e) => e.target === FOLD_ID).map((e) => [e.id, e.label]));
  // A call to a route keeps its routes as its label, as anywhere else.
  assert.deepEqual(into, {
    [`cmp-a|${FOLD_ID}|external`]: "2 services",
    [`cmp-b|${FOLD_ID}|external`]: "1 service",
    [`cmp-b|${FOLD_ID}|http`]: "3 routes",
  });
});

test("while comparing, a changed edge takes its change colour", () => {
  const view = buildView(snapshot, "ctr-api", { nodes: {}, edges: { "e-cmp-b-ext-clerk-http": { id: "e-cmp-b-ext-clerk-http", state: "added" } } } as never, null);
  const quiet = toFlow(view, layout(view), opts).edges.find((e) => e.target === "ext-clerk");
  const comparing = toFlow(view, layout(view), { ...opts, competing: true }).edges.find((e) => e.target === "ext-clerk");
  assert.notEqual(quiet?.style?.stroke, comparing?.style?.stroke);
});

test("a dragged box keeps where it was put", () => {
  const view = buildView(snapshot, "ctr-api");
  const placed = layout(view);
  const { nodes } = toFlow(view, placed, { ...opts, overrides: { "cmp-a": { x: 900, y: 10 } } });
  assert.deepEqual(nodes.find((n) => n.id === "cmp-a")?.position, { x: 900, y: 10 });
  assert.deepEqual(nodes.find((n) => n.id === "cmp-b")?.position, {
    x: placed.boxes.get("cmp-b")!.x, y: placed.boxes.get("cmp-b")!.y,
  });
});

// A long way round: a → c skips b, ten externals wrap into two columns, and c calls back to a.
const externals = Array.from({ length: 10 }, (_, i) => node(`ext-${i}`, "external", "repo", `Ext ${i}`));
const wide: Snapshot = {
  ...snapshot,
  nodes: [...snapshot.nodes, node("cmp-c", "component", "ctr-api", "c"), ...externals],
  edges: [
    ...snapshot.edges,
    edge("cmp-a", "cmp-c", "code"), edge("cmp-c", "cmp-a", "code"),
    ...externals.map((ext, i) => edge(i % 2 ? "cmp-c" : "cmp-a", ext.id, "external")),
  ],
};

test("no edge is drawn through a box", () => {
  const view = buildView(wide, "ctr-api");
  const { nodes, edges } = toFlow(view, layout(view), opts);
  const rects = nodes
    .filter((n) => n.type === "box")
    .map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.width ?? 0, h: n.height ?? 0 }));
  assert.ok(edges.length >= 12, "the fixture has plenty of edges");

  for (const e of edges) {
    const points = (e.data as { points: { x: number; y: number }[] }).points;
    for (let i = 0; i < points.length - 1; i++) {
      const from = points[i];
      const to = points[i + 1];
      const steps = Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)));
      for (let s = 0; s <= steps; s++) {
        const x = from.x + ((to.x - from.x) * s) / steps;
        const y = from.y + ((to.y - from.y) * s) / steps;
        for (const r of rects) {
          const inside = x > r.x + 0.5 && x < r.x + r.w - 0.5 && y > r.y + 0.5 && y < r.y + r.h - 0.5;
          assert.ok(!inside, `edge ${e.id} passes through ${r.id} at (${x.toFixed(0)}, ${y.toFixed(0)})`);
        }
      }
    }
  }
});

test("an edge that comes back goes around and enters from the right", () => {
  const view = buildView(wide, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  const back = edges.find((e) => e.source === "cmp-c" && e.target === "cmp-a");
  assert.equal(back?.targetHandle, "in-r");
  const onward = edges.find((e) => e.source === "cmp-a" && e.target === "cmp-b");
  assert.equal(onward?.targetHandle, "in");
});

type Pt = { x: number; y: number };
const pointsOf = (e: { data?: unknown }) => (e.data as { points: Pt[] }).points;
const labelOf = (e: { data?: unknown }) => (e.data as { label: Pt }).label;

test("labels that would land on each other are nudged apart", () => {
  // a and b sit in one column, e1 and e2 in the next; the edges cross, so their
  // vertical runs share a middle.
  const crossing: Snapshot = {
    ...snapshot,
    nodes: [
      node("repo", "repo", null), node("sys-api", "system", "repo", "API"), node("ctr-api", "container", "sys-api", "api"),
      node("cmp-a", "component", "ctr-api", "a"), node("cmp-b", "component", "ctr-api", "b"),
      node("ext-e1", "external", "repo", "E1"), node("ext-e2", "external", "repo", "E2"),
    ],
    edges: [edge("cmp-a", "ext-e2", "external"), edge("cmp-b", "ext-e1", "external")],
  };
  const view = buildView(crossing, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  assert.equal(edges.length, 2);
  const ys = edges.map((e) => labelOf(e).y).sort((p, q) => p - q);
  assert.ok(ys[1] - ys[0] >= 20, `labels are ${ys[1] - ys[0]}px apart`);
});

test("the extent covers every box and every lane, so fitting the view shows all of it", () => {
  const view = buildView(wide, "ctr-api");
  const placed = layout(view);
  const { nodes, edges, extent } = toFlow(view, placed, opts);
  assert.ok(extent, "there is an extent");
  for (const n of nodes) {
    const width = (n.style?.width as number | undefined) ?? n.width ?? 0;
    const height = (n.style?.height as number | undefined) ?? n.height ?? 0;
    assert.ok(n.position.x >= extent.x && n.position.x + width <= extent.x + extent.width, `${n.id} fits across`);
    assert.ok(n.position.y >= extent.y && n.position.y + height <= extent.y + extent.height, `${n.id} fits down`);
  }
  // The lanes lie outside the boxes, and the extent still holds them.
  const boxTop = Math.min(...nodes.map((n) => n.position.y));
  const boxBottom = Math.max(...nodes.map((n) => n.position.y + (n.height ?? 0)));
  assert.ok(extent.y < boxTop && extent.y + extent.height > boxBottom);
  for (const e of edges) {
    for (const p of pointsOf(e)) {
      assert.ok(p.x >= extent.x && p.x <= extent.x + extent.width && p.y >= extent.y && p.y <= extent.y + extent.height, `${e.id} stays inside`);
    }
  }
});

test("a label sits on the edge's own lane or vertical run, where it collides with no neighbour", () => {
  const view = buildView(wide, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  // a → c is next door: its label is half-way down the turn between them.
  const step = edges.find((e) => e.source === "cmp-a" && e.target === "cmp-c")!;
  const turn = pointsOf(step)[1];
  assert.equal(labelOf(step).x, turn.x);
  assert.ok(labelOf(step).y > pointsOf(step)[0].y && labelOf(step).y < pointsOf(step)[pointsOf(step).length - 1].y);
  // a sits two columns from the externals: its edge there runs in a lane, labelled half-way along it.
  const laneEdge = edges.find((e) => e.source === "cmp-a" && e.target === "ext-0")!;
  const run = pointsOf(laneEdge);
  assert.equal(run.length, 6, "out, up or down the gap, along the lane, down or up the gap, in");
  assert.equal(labelOf(laneEdge).y, run[2].y);
  assert.equal(labelOf(laneEdge).x, (run[2].x + run[3].x) / 2);
  // Edges from one box each get their own lane, so no two labels share a spot.
  const fromA = edges.filter((e) => e.source === "cmp-a" && e.target.startsWith("ext-"));
  const spots = new Set(fromA.map((e) => `${Math.round(labelOf(e).y)}`));
  assert.equal(spots.size, fromA.length);
});

test("a lone arrow through a gap runs down the middle of it", () => {
  const view = buildView(snapshot, "ctr-api");
  const { nodes, edges } = toFlow(view, layout(view), opts);
  const across = nodes.filter((n) => n.id === "cmp-b" || n.id === "ext-clerk");
  const gap = (across.find((n) => n.id === "cmp-b")!.position.x + 200 + across.find((n) => n.id === "ext-clerk")!.position.x) / 2;
  const run = pointsOf(edges.find((e) => e.id === "cmp-b|ext-clerk|http")!)[1];
  assert.equal(run.x, gap);
  assert.equal(labelOf(edges.find((e) => e.id === "cmp-b|ext-clerk|http")!).x, gap, "and its label is on the run");
});

test("arrows that cross one gap at the same heights each take their own line, all inside the gap", () => {
  // a sits above b; a uses E2 and b uses E1, so the two arrows cross.
  const crossing: Snapshot = {
    ...snapshot,
    nodes: [
      node("repo", "repo", null), node("sys-api", "system", "repo", "API"), node("ctr-api", "container", "sys-api", "api"),
      node("cmp-a", "component", "ctr-api", "a"), node("cmp-b", "component", "ctr-api", "b"),
      node("ext-e1", "external", "repo", "E1"), node("ext-e2", "external", "repo", "E2"),
    ],
    edges: [edge("cmp-a", "ext-e2", "external"), edge("cmp-b", "ext-e1", "external")],
  };
  const view = buildView(crossing, "ctr-api");
  const { nodes, edges } = toFlow(view, layout(view), opts);
  const a = nodes.find((n) => n.id === "cmp-a")!;
  const e1 = nodes.find((n) => n.id === "ext-e1")!;
  const runs = edges.map((e) => pointsOf(e)[1].x);
  assert.notEqual(runs[0], runs[1], "two runs at one x would draw as one line");
  for (const x of runs) {
    assert.ok(x > a.position.x + a.width! && x < e1.position.x, `run at ${x} is inside the gap`);
  }
  // The arrow from the upper box takes the upper line's side... whichever it is, each label is on its own run.
  for (const e of edges) assert.equal(labelOf(e).x, pointsOf(e)[1].x);
});

type FlowEdge = ReturnType<typeof toFlow>["edges"][number];
type FlowNode = ReturnType<typeof toFlow>["nodes"][number];
const opacityOf = (e: FlowEdge | undefined) => e?.style?.opacity;
const awayNode = (nodes: FlowNode[], id: string) => (nodes.find((n) => n.id === id)?.data as { away?: boolean } | undefined)?.away;

test("selecting a box keeps its own arrows and fades every other", () => {
  const view = buildView(wide, "ctr-api");
  const { edges } = toFlow(view, layout(view), { ...opts, selectedId: "cmp-a" });
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-a|cmp-b|code")), 1, "an arrow it sends");
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-c|cmp-a|code")), 1, "an arrow it receives");
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-a|ext-0|external")), 1);
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-b|ext-clerk|http")), FADED, "its neighbour's arrow is not its own");
  assert.equal(opacityOf(edges.find((e) => e.id === "ctr-api|ext-fly|deploy")), FADED);
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-c|ext-1|external")), FADED);
});

test("with nothing selected no arrow is faded", () => {
  const view = buildView(wide, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  assert.ok(edges.every((e) => opacityOf(e) === 1));
});

test("selecting an arrow keeps it and fades every other", () => {
  const view = buildView(wide, "ctr-api");
  const { edges } = toFlow(view, layout(view), { ...opts, selectedEdge: "cmp-a|cmp-c|code" });
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-a|cmp-c|code")), 1);
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-a|cmp-b|code")), FADED);
  assert.equal(opacityOf(edges.find((e) => e.id === "cmp-c|cmp-a|code")), FADED, "even its own boxes' other arrows");
});

test("boxes that the selected box has no arrow to are faded with their arrows", () => {
  const view = buildView(wide, "ctr-api");
  const { nodes } = toFlow(view, layout(view), { ...opts, selectedId: "cmp-a" });
  assert.equal(awayNode(nodes, "cmp-a"), false);
  assert.equal(awayNode(nodes, "cmp-b"), false, "joined by an arrow");
  assert.equal(awayNode(nodes, "ext-0"), false);
  assert.equal(awayNode(nodes, "cmp-c"), false);
  assert.equal(awayNode(nodes, "ext-fly"), true, "only the boundary's arrow reaches it");
  assert.equal(awayNode(nodes, "ext-1"), true);
  const plain = toFlow(view, layout(view), opts).nodes;
  assert.equal(awayNode(plain, "ext-fly"), false, "nothing is faded while nothing is selected");
});

test("a label is drawn only when it would be legible, or when its arrow is in focus", () => {
  assert.equal(labelShown(0.95, false, false), true);
  assert.equal(labelShown(0.85, false, false), false, "11px text at 85% is still under 10px on screen");
  assert.equal(labelShown(0.4, true, true), true, "the arrows of a selected box keep their labels");
  assert.equal(labelShown(0.95, false, true), false, "while something is selected, the rest go with their arrows");
  assert.equal(labelShown(0.95, true, true), true);
});
