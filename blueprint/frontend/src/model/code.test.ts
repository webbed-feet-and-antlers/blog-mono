import assert from "node:assert/strict";
import { test } from "node:test";

import { codeView, fileAttrs, fileSubtitle, opensTo, symbolAttrs, symbolSubtitle } from "./code.ts";
import { edgeLabel } from "./flow.ts";
import { BOX, SMALL, SYMBOL, layout } from "./layout.ts";
import type { CodeGraph, Node, Snapshot } from "./types.ts";
import { buildView, foldServices, type View, type ViewBox } from "./view.ts";

// A small map with its code graph: one component of four files, one of a single file.
function node(id: string, kind: Node["kind"], parent: string | null, files: string[] = [], attrs: Record<string, unknown> = {}): Node {
  return {
    id, kind, parent, name: id, source: "auto", files, file_count: files.length, badges: [],
    routes_exposed: [], routes_called: [], evidence: [], attrs,
  };
}

const ENGINE = "app/recommend/engine.py";
const CONTEXT = "app/recommend/context.py";
const STRATEGIES = "app/recommend/strategies/__init__.py";
const AGENT = "app/agent/__init__.py";
const ROUTE = "app/routes/recommend.py";
const NOTES = "app/recommend/notes.py";
const ENGINE_CLASS = `${ENGINE}#Engine`;
const REGISTER = `${ENGINE_CLASS}.register`;
const DECIDE = `${ENGINE_CLASS}.decide`;
const PICK = `${ENGINE_CLASS}._pick_alternatives`;
const BUILD = `${CONTEXT}#build_context`;

function symbol(file: string, name: string, kind: "class" | "method" | "function", line: number, owner: string | null = null) {
  const id = `${file}#${name}`;
  return { id, file, name: name.split(".").at(-1) as string, kind, line, owner, doc: "" };
}

function link(src: string, dst: string, relation: "calls" | "indirect_call" | "inherits" | "uses", lines: number[], extra: object = {}) {
  return { src, dst, relation, lines, context: "call", confidence: 1, external: false, ...extra };
}

const code: CodeGraph = {
  files: [
    { path: ENGINE, owner: "cmp-recommend", lines: 210, doc: "The strategy registry.", packages: ["logging", "uuid"] },
    { path: CONTEXT, owner: "cmp-recommend", lines: 120, doc: "", packages: ["sqlalchemy"] },
    { path: STRATEGIES, owner: "cmp-recommend", lines: 30, doc: "", packages: ["sqlalchemy"] },
    { path: NOTES, owner: "cmp-recommend", lines: 4, doc: "", packages: [] },
    { path: ROUTE, owner: "cmp-routes", lines: 60, doc: "", packages: [] },
    { path: AGENT, owner: "cmp-agent", lines: 40, doc: "", packages: [] },
    { path: "tool/orphan.py", owner: null, lines: 10, doc: "", packages: [] },
  ],
  symbols: [
    symbol(ENGINE, "Engine", "class", 20),
    symbol(ENGINE, "Engine.register", "method", 30, ENGINE_CLASS),
    symbol(ENGINE, "Engine.decide", "method", 75, ENGINE_CLASS),
    symbol(ENGINE, "Engine.decide.helper", "function", 100, DECIDE),
    symbol(ENGINE, "Engine._pick_alternatives", "method", 165, ENGINE_CLASS),
    symbol(CONTEXT, "Context", "class", 10),
    symbol(CONTEXT, "build_context", "function", 40),
    symbol(STRATEGIES, "register_all", "function", 12),
    symbol(AGENT, "OnboardingStrategy", "class", 9),
    symbol(ROUTE, "recommend", "function", 24),
    symbol(ROUTE, "FeedbackRequest", "class", 44),
  ],
  links: [
    link(DECIDE, PICK, "calls", [144]),
    link(DECIDE, `${DECIDE}.helper`, "indirect_call", [150, 151], { context: "argument" }),
    link(BUILD, REGISTER, "calls", [60]),
    link(BUILD, `${STRATEGIES}#register_all`, "calls", [62]),
    link(BUILD, `${AGENT}#OnboardingStrategy`, "calls", [70]),
    link(BUILD, `${ROUTE}#FeedbackRequest`, "uses", [55], { context: "" }),
    link(DECIDE, `${CONTEXT}#Context`, "uses", [80], { confidence: 0.85, context: "" }),
    link(DECIDE, "logging", "calls", [90, 95], { external: true }),
    link(ENGINE, REGISTER, "calls", [210]),
    link(ENGINE_CLASS, "BaseModel", "inherits", [20], { external: true, context: "" }),
  ],
  file_links: [
    { src: ENGINE, dst: CONTEXT, calls: 1, imports: 2 },
    { src: STRATEGIES, dst: CONTEXT, calls: 0, imports: 1 },
    { src: ENGINE, dst: STRATEGIES, calls: 1, imports: 0 },
    { src: ROUTE, dst: ENGINE, calls: 0, imports: 3 },
    { src: NOTES, dst: "tool/orphan.py", calls: 0, imports: 1 },
  ],
};

const snapshot: Snapshot = {
  schema_version: 1, repo: "demo", ref: "main", commit: "c", generated_at: "", tool: {}, params: {}, root: "repo",
  nodes: [
    node("repo", "repo", null),
    node("sys-app", "system", "repo"),
    node("ctr-api", "container", "sys-app"),
    node("cmp-recommend", "component", "ctr-api", [ENGINE, CONTEXT, STRATEGIES, NOTES], { folder: "recommend", folder_repo: "app/recommend" }),
    node("cmp-routes", "component", "ctr-api", [ROUTE]),
    node("cmp-agent", "component", "ctr-api", [AGENT]),
  ],
  edges: [],
  coverage: { code_files: 0, tests: 0, assigned: 0, unparsed: [], units: {} },
  unassigned: {}, gaps: [],
  code,
};

/** The level under `id`, asserted to exist. */
function opened(id: string): View {
  const view = codeView(snapshot, id);
  assert.ok(view, `${id} opens to a level`);
  return view;
}

const byKey = (view: View) => Object.fromEntries(view.edges.map((e) => [e.id, e]));

test("a component that holds code files offers to open, where one with none does not", () => {
  const view = buildView(snapshot, "ctr-api", null, null);
  const held = view.boxes.find((b) => b.id === "cmp-recommend");
  assert.equal(held?.children, 4);
  assert.equal(held?.drill, true);

  const bare = buildView({ ...snapshot, nodes: snapshot.nodes.map((n) => (n.id === "cmp-recommend" ? { ...n, kind: "external" } : n)) }, "ctr-api", null, null);
  assert.equal(bare.boxes.find((b) => b.id === "cmp-recommend")?.drill, false, "an external never opens");
});

test("the level under a component is the files it holds", () => {
  const view = codeView(snapshot, "cmp-recommend");
  assert.ok(view);
  assert.equal(view.code, "files");
  assert.equal(view.boundary, true);
  assert.deepEqual(
    view.boxes.filter((b) => b.role === "own").map((b) => [b.id, b.node.name, b.node.kind]),
    [
      [CONTEXT, "context.py", "file"],
      [ENGINE, "engine.py", "file"],
      [NOTES, "notes.py", "file"],
      [STRATEGIES, "strategies/__init__.py", "file"],
    ],
  );
  assert.equal(view.crumbs.at(-1)?.id, "cmp-recommend");
  assert.equal(view.focus.kind, "component");
});

test("a file with nothing declared in it is a box that does not open", () => {
  const view = codeView(snapshot, "cmp-recommend");
  assert.ok(view);
  const notes = view.boxes.find((b) => b.id === NOTES);
  assert.equal(notes?.drill, false);
  assert.equal(view.boxes.find((b) => b.id === ENGINE)?.drill, true);
  assert.equal(codeView(snapshot, NOTES), null);
});

test("between the files are their imports and calls, each arrow saying which", () => {
  const edges = byKey(opened("cmp-recommend"));
  assert.equal(edges[`${ENGINE}|${CONTEXT}|code`].note, "imports ×2 · calls ×1");
  assert.equal(edges[`${STRATEGIES}|${CONTEXT}|code`].note, "imports");
  assert.equal(edges[`${ENGINE}|${STRATEGIES}|code`].note, "calls");
  assert.ok(!edges[`${CONTEXT}|${ENGINE}|code`], "nothing was invented the other way");
});

test("a file in another component stands for that component; a file in no box stands for itself", () => {
  const view = codeView(snapshot, "cmp-recommend");
  assert.ok(view);
  const routes = view.boxes.find((b) => b.id === "cmp-routes");
  assert.equal(routes?.role, "neighbour");
  assert.equal(routes?.drill, true, "its own files are a level too");
  const orphan = view.boxes.find((b) => b.id === "tool/orphan.py");
  assert.equal(orphan?.role, "neighbour");
  assert.equal(orphan?.node.kind, "file");
  assert.equal(byKey(view)[`cmp-routes|${ENGINE}|code`].note, "imports ×3");
});

test("the packages the files import are services of the view, and fold like any other", () => {
  const view = codeView(snapshot, "cmp-recommend");
  assert.ok(view);
  const packages = view.boxes.filter((b) => b.role === "external").map((b) => b.node.name).sort();
  assert.deepEqual(packages, ["logging", "sqlalchemy", "uuid"]);
  assert.equal(byKey(view)[`${CONTEXT}|pkg:sqlalchemy|external|uses`].count, 1);

  const folded = foldServices(view);
  assert.ok(folded.boxes.some((b) => b.folds?.length === 3));
  assert.equal(folded.edges.filter((e) => e.kind === "external").length, 3, "one arrow from each file that imports a package");
});

test("the level under a file is what it declares, in the order it declares it", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  assert.equal(view.code, "symbols");
  assert.deepEqual(
    view.boxes.filter((b) => b.role === "own").map((b) => [b.node.name, b.drill]),
    [["Engine", false], ["register", false], ["decide", false], ["helper", false], ["_pick_alternatives", false]],
  );
  assert.equal(view.focus.kind, "file");
  assert.deepEqual(view.crumbs.map((c) => [c.id, c.name]), [
    ["repo", "repo"], ["sys-app", "sys-app"], ["ctr-api", "ctr-api"], ["cmp-recommend", "cmp-recommend"], [ENGINE, "engine.py"],
  ]);
});

test("a call inside the file is an arrow with the line it is made on", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  const call = byKey(view)[`${DECIDE}|${PICK}|code|calls`];
  assert.equal(call.note, "L144");
  assert.equal(call.count, 1);
  assert.deepEqual(call.evidence, [{ file: ENGINE, line: 144 }]);
  assert.equal(byKey(view)[`${DECIDE}|${DECIDE}.helper|code|indirect_call`].note, "as argument · L150 +1");
});

test("what the file's functions use in another file is drawn to that file, which opens", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  const context = view.boxes.find((b) => b.id === CONTEXT);
  assert.equal(context?.role, "neighbour");
  assert.equal(context?.node.kind, "file");
  assert.equal(context?.drill, true);
  assert.equal(context?.children, 2);
  const out = byKey(view)[`${DECIDE}|${CONTEXT}|code|uses`];
  assert.equal(out.note, "uses · L80");
  // What calls in from another file: the arrow starts at that file and keeps the line.
  const incoming = byKey(view)[`${CONTEXT}|${REGISTER}|code|calls`];
  assert.equal(incoming.count, 1);
  assert.deepEqual(incoming.evidence, [{ file: CONTEXT, line: 60 }]);
});

test("a call to something outside the tree is drawn to a box with its name", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  const logging = view.boxes.find((b) => b.id === "pkg:logging");
  assert.equal(logging?.role, "external");
  assert.equal(logging?.node.name, "logging");
  assert.equal(byKey(view)[`${DECIDE}|pkg:logging|external|calls`].note, "L90 +1");
  assert.equal(byKey(view)[`${ENGINE_CLASS}|pkg:BaseModel|external|inherits`].note, "extends · L20");
});

test("a call made at the top level of the module comes off the file's boundary", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  assert.ok(view.edges.some((e) => e.src === ENGINE && e.dst === REGISTER));
});

test("two files with one name are told apart by the folders they are in", () => {
  const view = codeView(snapshot, CONTEXT);
  assert.ok(view);
  const names = view.boxes.filter((b) => b.role === "neighbour" && b.node.kind === "file").map((b) => b.node.name).sort();
  assert.deepEqual(names, ["agent/__init__.py", "engine.py", "recommend.py", "strategies/__init__.py"]);
});

test("nothing is a code level that is not a component with files or a file with something in it", () => {
  assert.equal(codeView(snapshot, "repo"), null);
  assert.equal(codeView(snapshot, "ctr-api"), null);
  assert.equal(codeView(snapshot, "nowhere.py"), null);
  assert.equal(codeView({ ...snapshot, code: null }, "cmp-recommend"), null);
  assert.equal(codeView({ ...snapshot, code: undefined }, ENGINE), null);
});

test("what opens to a level of its own", () => {
  assert.equal(opensTo(snapshot, "cmp-recommend"), true, "a component with files");
  assert.equal(opensTo(snapshot, ENGINE), true, "a file with something declared in it");
  assert.equal(opensTo(snapshot, NOTES), false, "a file with nothing declared in it");
  assert.equal(opensTo(snapshot, "ctr-api"), false, "a container opens the way it always did");
  assert.equal(opensTo({ ...snapshot, code: null }, "cmp-recommend"), false, "a map made before the code levels");
});

test("functions are drawn in shorter boxes, files and components in the boxes of the map", () => {
  const symbols = layout(opened(ENGINE));
  assert.equal(symbols.boxes.get(DECIDE)?.height, SYMBOL.height);
  assert.equal(symbols.boxes.get(CONTEXT)?.width, BOX.width, "a file at the side keeps the width its name needs");

  const files = layout(opened("cmp-recommend"));
  assert.equal(files.boxes.get(ENGINE)?.height, BOX.height);
  // A side takes one size: with a file at it, every box there keeps the width a path needs.
  assert.equal(files.boxes.get("cmp-routes")?.width, BOX.width);
  assert.equal(files.boxes.get("tool/orphan.py")?.width, BOX.width);
  assert.equal(files.boxes.get("pkg:logging")?.height, SMALL.height);
});

test("on a level under a component, what is only reached into sits to the right, with what is called", () => {
  const column = (placed: { boxes: Map<string, { column: number }> }, id: string) => placed.boxes.get(id)?.column ?? -1;
  const context = layout(opened(CONTEXT));
  // routes/recommend.py and agent/__init__.py are only used by context.py: they sit right of its functions.
  assert.ok(column(context, ROUTE) > column(context, BUILD));
  assert.ok(column(context, AGENT) > column(context, BUILD));
  // engine.py calls into context.py, so it stays on the left, as everywhere else on the map.
  assert.ok(column(context, ENGINE) < column(context, BUILD));
  // A file that both calls in and is reached into stays on the left too.
  const engine = layout(opened(ENGINE));
  assert.ok(column(engine, CONTEXT) < column(engine, DECIDE));
});

test("what a file box and a function box say under their names", () => {
  const on = (view: View, id: string): ViewBox => {
    const found = view.boxes.find((b) => b.id === id);
    assert.ok(found, `${id} is on the view`);
    return found;
  };
  const view = opened(ENGINE);
  assert.equal(fileSubtitle(fileAttrs(on(view, CONTEXT).node)), "1 class · 1 function");
  // The focus is the boundary, so the file itself is read where it sits at the side of another.
  assert.equal(fileSubtitle(fileAttrs(on(opened(CONTEXT), ENGINE).node)), "1 class · 4 functions");
  assert.equal(fileSubtitle(fileAttrs(on(opened("cmp-recommend"), STRATEGIES).node)), "1 function", "a file with functions and no classes");
  assert.equal(symbolSubtitle(symbolAttrs(on(view, DECIDE).node)), "method · L75 · in Engine");
  assert.equal(symbolSubtitle(symbolAttrs(on(view, `${DECIDE}.helper`).node)), "function · L100 · in decide");
  assert.equal(symbolAttrs(on(view, DECIDE).node).full, "Engine.decide");
  // A file that declares nothing says only how long it is; its length is otherwise not on the box.
  assert.equal(fileSubtitle(fileAttrs(on(opened("cmp-recommend"), NOTES).node)), "4 lines");
});

test("an arrow with a note of its own is labelled with it", () => {
  const view = codeView(snapshot, ENGINE);
  assert.ok(view);
  const call = view.edges.find((e) => e.id === `${DECIDE}|${PICK}|code|calls`);
  assert.ok(call);
  assert.equal(edgeLabel(call), "L144");
});
