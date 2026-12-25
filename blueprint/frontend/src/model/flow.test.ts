import assert from "node:assert/strict";
import { test } from "node:test";

import type { Edge, Node, Snapshot } from "./types.ts";
import { FADED, detourCount, labelRect, labelShown, toFlow } from "./flow.ts";
import { layout, type Rect } from "./layout.ts";
import { curveMid } from "./route.ts";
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
const opts = { selectedId: null, selectedEdge: null, competing: false, overrides: {}, mainLines: false, hoveredId: null };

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

test("the repository view draws every arrow: the overview is meant to be whole", () => {
  // A system between the others and the externals makes their arrows skip a column.
  const between: Snapshot = {
    ...snapshot,
    nodes: [...snapshot.nodes, node("sys-tool", "system", "repo", "Tool")],
    edges: [...snapshot.edges, edge("sys-api", "sys-tool", "code")],
  };
  const root = buildView(between, "repo");
  const placed = layout(root);
  const all = toFlow(root, placed, opts);
  assert.ok(all.edges.some((e) => !nextDoor(root, placed, e)), "some arrows go round the outside");
  const { edges, long } = toFlow(root, placed, main);
  assert.deepEqual(edges.map((e) => e.id).sort(), all.edges.map((e) => e.id).sort());
  assert.equal(long, 0);
  assert.equal(detourCount(root, placed), 0, "so the legend offers no switch there");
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

// Main lines: only the arrows that step from one column to the next are drawn.
// The rest are counted on their boxes until a box is hovered or picked.
const main = { ...opts, mainLines: true };
type Data = { points: Pt[]; label: Pt; curve?: string; revealed?: boolean; over?: boolean; lit: boolean };
const dataOf = (e: FlowEdge | undefined) => e?.data as Data | undefined;
const countedOf = (nodes: FlowNode[], id: string) =>
  (nodes.find((n) => n.id === id)?.data as { counted?: { out: number; in: number } } | undefined)?.counted;
const countedTotal = (nodes: FlowNode[]) => nodes.reduce((n, node) => n + (countedOf(nodes, node.id)?.out ?? 0), 0);
const wideView = () => {
  const view = buildView(wide, "ctr-api");
  return { view, placed: layout(view) };
};

/** Whether an arrow steps from one column to the next, read off the layout rather than the router. The boundary is its last column. */
function nextDoor(view: ReturnType<typeof buildView>, placed: ReturnType<typeof layout>, e: { source: string; target: string }): boolean {
  const lastOwn = Math.max(...view.boxes.filter((b) => b.role === "own").map((b) => placed.boxes.get(b.id)?.column ?? -1));
  const column = (id: string) => placed.boxes.get(id)?.column ?? (id === view.focus.id ? lastOwn : undefined);
  const from = column(e.source);
  const to = column(e.target);
  return from !== undefined && to !== undefined && to - from === 1;
}
const arrowsOf = (edges: FlowEdge[], id: string) => edges.filter((e) => e.source === id || e.target === id).map((e) => e.id).sort();
/** The arrows main lines counts: every one that does not step to the next column, except the focus's own. */
const goesRound = (view: ReturnType<typeof buildView>, placed: ReturnType<typeof layout>, e: { source: string; target: string }): boolean =>
  !nextDoor(view, placed, e) && e.source !== view.focus.id && e.target !== view.focus.id;

test("with main lines on, only the arrows that step to the next column, or are the focus's own, are drawn", () => {
  const { view, placed } = wideView();
  const all = toFlow(view, placed, opts);
  const { edges, long } = toFlow(view, placed, main);
  assert.ok(long > 0, "the fixture has arrows that go round the outside");
  assert.deepEqual(edges.map((e) => e.id).sort(), all.edges.filter((e) => !goesRound(view, placed, e)).map((e) => e.id).sort());
  assert.equal(long, all.edges.length - edges.length, "the rest are the counted ones");
});

test("a box counts the arrows it sends and receives that are not drawn", () => {
  const { view, placed } = wideView();
  const all = toFlow(view, placed, opts);
  const { nodes } = toFlow(view, placed, main);
  const expected = new Map<string, { out: number; in: number }>();
  for (const e of all.edges) {
    if (!goesRound(view, placed, e)) continue;
    const sent = expected.get(e.source) ?? { out: 0, in: 0 };
    sent.out++;
    expected.set(e.source, sent);
    const received = expected.get(e.target) ?? { out: 0, in: 0 };
    received.in++;
    expected.set(e.target, received);
  }
  assert.ok(expected.size > 0);
  for (const [id, counts] of expected) assert.deepEqual(countedOf(nodes, id), counts, id);
  for (const n of nodes) if (!expected.has(n.id)) assert.equal(countedOf(nodes, n.id), undefined, `${n.id} has every arrow drawn`);
});

test("hovering a box draws the arrows counted on it, as curves beneath the boxes", () => {
  const { view, placed } = wideView();
  const all = toFlow(view, placed, opts).edges;
  const { edges } = toFlow(view, placed, { ...main, hoveredId: "cmp-a" });
  const counted = all.filter((e) => goesRound(view, placed, e));
  const its = counted.filter((e) => e.source === "cmp-a" || e.target === "cmp-a");
  assert.ok(its.length > 0, "a has arrows that were counted");
  for (const e of its) {
    const drawn = edges.find((x) => x.id === e.id);
    assert.ok(drawn, `${e.id} is drawn now`);
    assert.equal(dataOf(drawn)?.revealed, true);
    assert.match(dataOf(drawn)?.curve ?? "", /^M -?[\d.]+ -?[\d.]+ C /, "a curve, not a detour");
    assert.equal(dataOf(drawn)?.lit, true);
  }
  const elsewhere = counted.find((e) => e.source !== "cmp-a" && e.target !== "cmp-a");
  assert.ok(elsewhere, "another box has a counted arrow too");
  assert.equal(edges.find((x) => x.id === elsewhere.id), undefined, "and it stays counted");
  assert.equal(dataOf(edges.find((x) => x.id === "cmp-a|cmp-b|code"))?.lit, true, "the box's short arrow is in focus as well");
});

test("while a box is hovered, the arrows drawn for it are no longer counted on any box", () => {
  const { view, placed } = wideView();
  const before = toFlow(view, placed, main);
  const during = toFlow(view, placed, { ...main, hoveredId: "cmp-a" });
  assert.ok(countedTotal(during.nodes) < countedTotal(before.nodes));
  assert.equal(countedTotal(during.nodes), during.long);
});

test("a picked box keeps every arrow of its own drawn, and the spotlight holds", () => {
  const { view, placed } = wideView();
  const all = toFlow(view, placed, opts).edges;
  const { edges } = toFlow(view, placed, { ...main, selectedId: "cmp-a" });
  assert.deepEqual(arrowsOf(edges, "cmp-a"), arrowsOf(all, "cmp-a"));
  for (const id of arrowsOf(edges, "cmp-a")) {
    const e = edges.find((x) => x.id === id)!;
    if (goesRound(view, placed, e)) assert.equal(dataOf(e)?.revealed, true, `${id} is drawn as a curve`);
  }
  const other = edges.find((e) => e.source !== "cmp-a" && e.target !== "cmp-a");
  assert.equal(other?.style?.opacity, FADED, "an arrow of another box steps back, as when every arrow is drawn");
});

test("while comparing, a counted arrow that carries a change is drawn on its route", () => {
  const changed = "e-cmp-a-ext-0-external";
  const view = buildView(wide, "ctr-api", { nodes: {}, edges: { [changed]: { id: changed, state: "added" } } } as never, null);
  const placed = layout(view);
  const { edges } = toFlow(view, placed, { ...main, competing: true });
  const drawn = edges.find((x) => x.id === "cmp-a|ext-0|external");
  assert.ok(drawn, "the added arrow is drawn");
  assert.equal(dataOf(drawn)?.revealed, undefined, "on its lane, as when every arrow is drawn");
  assert.ok((dataOf(drawn)?.points.length ?? 0) > 4);
  const quiet = wideView();
  const unchanged = toFlow(quiet.view, quiet.placed, opts).edges.find((e) => goesRound(quiet.view, quiet.placed, e) && e.id !== "cmp-a|ext-0|external");
  assert.ok(unchanged);
  assert.equal(edges.find((x) => x.id === unchanged.id), undefined, "an unchanged one is still only counted");
});

test("with main lines on, no room is set aside for the lanes of counted arrows, and hovering does not move the picture", () => {
  const { view, placed } = wideView();
  const all = toFlow(view, placed, opts);
  const { nodes, extent } = toFlow(view, placed, main);
  assert.ok(extent && all.extent);
  const height = (n: FlowNode) => (n.style?.height as number | undefined) ?? n.height ?? 0;
  // Every box still fits, and the picture is smaller than the one with every lane.
  for (const n of nodes) {
    assert.ok(n.position.x >= extent.x && n.position.y >= extent.y, `${n.id} starts inside`);
    assert.ok(n.position.x + (n.width ?? 0) <= extent.x + extent.width && n.position.y + height(n) <= extent.y + extent.height, `${n.id} ends inside`);
  }
  assert.ok(extent.height < all.extent.height);
  // What is set aside is the focus's own arrows, which are always drawn: nothing else reaches higher or lower.
  const own = all.edges.filter((e) => e.source === view.focus.id || e.target === view.focus.id).flatMap((e) => pointsOf(e).map((p) => p.y));
  assert.equal(extent.y, Math.min(...nodes.map((n) => n.position.y), ...own));
  assert.equal(extent.y + extent.height, Math.max(...nodes.map((n) => n.position.y + height(n)), ...own));
  assert.deepEqual(toFlow(view, placed, { ...main, hoveredId: "cmp-a" }).extent, extent);
});

// The label of an arrow drawn beneath the boxes reads only where nothing lies over it.
// a, b and c in a row: a → c is the curve, and it runs straight through b.
const row: Snapshot = {
  ...snapshot,
  nodes: [
    node("repo", "repo", null), node("sys-api", "system", "repo", "API"), node("ctr-api", "container", "sys-api", "api"),
    node("cmp-a", "component", "ctr-api", "a"), node("cmp-b", "component", "ctr-api", "b"), node("cmp-c", "component", "ctr-api", "c"),
  ],
  edges: [edge("cmp-a", "cmp-b", "code", ["GET /a"]), edge("cmp-b", "cmp-c", "code", ["GET /b"]), edge("cmp-a", "cmp-c", "code", ["GET /c"])],
};
const rectOf = (nodes: FlowNode[], id: string): Rect => {
  const n = nodes.find((x) => x.id === id)!;
  return { x: n.position.x, y: n.position.y, width: n.width ?? 0, height: n.height ?? 0 };
};
/** How much of one rectangle lies over another. */
const overlap = (p: Rect, q: Rect): number => {
  const w = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x);
  const h = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y);
  return w > 0 && h > 0 ? w * h : 0;
};
const curveFromA = (edges: FlowEdge[]) => edges.find((e) => e.source === "cmp-a" && e.target === "cmp-c")!;

test("the label of an arrow drawn beneath the boxes moves to where no box and no other label is under it", () => {
  const view = buildView(row, "ctr-api");
  const placed = layout(view);
  const { edges, nodes } = toFlow(view, placed, { ...main, hoveredId: "cmp-a" });
  const drawn = curveFromA(edges);
  assert.equal(dataOf(drawn)?.revealed, true, "a → c skips a column: it is the one drawn for a");
  const [from, to] = dataOf(drawn)!.points;
  const under = [
    rectOf(nodes, "cmp-a"),
    rectOf(nodes, "cmp-b"),
    rectOf(nodes, "cmp-c"),
    labelRect("GET /a", labelOf(edges.find((e) => e.target === "cmp-b")!)),
    labelRect("GET /b", labelOf(edges.find((e) => e.source === "cmp-b")!)),
  ];
  const middle = curveMid(from, to, false);
  assert.ok(under.some((r) => overlap(labelRect("GET /c", middle), r) > 0), "the middle of the curve is under something");
  assert.notEqual(dataOf(drawn)?.over, true, "somewhere else is clear");
  const label = labelRect("GET /c", dataOf(drawn)!.label);
  for (const r of under) assert.equal(overlap(label, r), 0, "nothing is under the label");
  assert.ok(Math.abs(dataOf(drawn)!.label.x - middle.x) < 200, "and it did not go far for it");
});

test("labels of two arrows drawn along one curve do not land on each other", () => {
  const twice: Snapshot = { ...row, edges: [...row.edges, edge("cmp-a", "cmp-c", "http", ["GET /d"])] };
  const view = buildView(twice, "ctr-api");
  const placed = layout(view);
  const { edges, nodes } = toFlow(view, placed, { ...main, hoveredId: "cmp-a" });
  const curves = edges.filter((e) => dataOf(e)?.revealed);
  assert.equal(curves.length, 2);
  const [first, second] = curves;
  assert.equal(overlap(labelRect(first.label as string, dataOf(first)!.label), labelRect(second.label as string, dataOf(second)!.label)), 0);
  for (const e of curves) {
    assert.notEqual(dataOf(e)?.over, true);
    for (const id of ["cmp-a", "cmp-b", "cmp-c"]) assert.equal(overlap(labelRect(e.label as string, dataOf(e)!.label), rectOf(nodes, id)), 0, `${e.id} lies over ${id}`);
  }
});

test("a label with nowhere clear sits where the least is under it, to be drawn above the boxes", () => {
  // Longer than the gap between two columns, whichever way it goes.
  const wordy: Snapshot = { ...row, edges: row.edges.map((e) => (e.src === "cmp-a" && e.dst === "cmp-c" ? { ...e, routes: ["POST /api/items/search"] } : e)) };
  const view = buildView(wordy, "ctr-api");
  const placed = layout(view);
  const { edges } = toFlow(view, placed, { ...main, hoveredId: "cmp-a" });
  const drawn = curveFromA(edges);
  assert.equal(drawn.label, "POST …/items/search");
  assert.equal(dataOf(drawn)?.over, true);
  const [from, to] = dataOf(drawn)!.points;
  const at = dataOf(drawn)!.label;
  assert.ok(at.x > from.x && at.x < to.x && Math.abs(at.y - from.y) < 1, "still on its curve");
  assert.notEqual(dataOf(edges.find((e) => e.target === "cmp-b"))?.over, true, "an arrow on its route is not over anything");
});

test("a label on an arrow's route that is wider than its gap is drawn above the boxes too", () => {
  const wordy: Snapshot = { ...row, edges: row.edges.map((e) => (e.src === "cmp-a" && e.dst === "cmp-b" ? { ...e, routes: ["POST /api/items/search"] } : e)) };
  const view = buildView(wordy, "ctr-api");
  const { edges } = toFlow(view, layout(view), opts);
  const wide = edges.find((e) => e.target === "cmp-b")!;
  assert.equal(wide.label, "POST …/items/search");
  assert.equal(dataOf(wide)?.revealed, undefined, "an arrow on its route, with nothing asked for");
  assert.equal(dataOf(wide)?.over, true);
  assert.notEqual(dataOf(edges.find((e) => e.source === "cmp-b"))?.over, true, "a short one is left where it is");
});
