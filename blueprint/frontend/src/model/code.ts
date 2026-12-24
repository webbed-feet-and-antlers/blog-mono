// The two levels under a component: the files it holds, and what one file declares.
//
// Both are views of the shape buildView() returns, so the layout, the router, the
// spotlight and the folding of services work on them unchanged. What is outside
// the focus is rolled up to a box that is on screen, as it is elsewhere on the
// map: a file in another component to that component, a function in another
// file to that file, a package to a box with its name.
//
// The calls are the ones Graphify could read: written as a plain name or as
// self.x(). One made through a variable is not in the map, so it is not here.

import { plural } from "./format.ts";
import type { CodeFile, CodeGraph, CodeLink, CodeSymbol, Evidence, Node, Snapshot } from "./types.ts";
import { crumbsFor, type Crumb, type Role, type View, type ViewBox, type ViewEdge } from "./view.ts";

/** The box that stands for a package outside the tree is named by it. */
const PACKAGE = "pkg:";
/** Call sites listed on an arrow; the rest are only counted. */
const SITES_SHOWN = 8;

const HOW_PASSED: Record<string, string> = { argument: "as argument", return: "returned", collection: "in a list" };

interface Index {
  files: Map<string, CodeFile>;
  filesByOwner: Map<string, CodeFile[]>;
  symbols: Map<string, CodeSymbol>;
  symbolsByFile: Map<string, CodeSymbol[]>;
  fileLinks: CodeGraph["file_links"];
  from: Map<string, CodeLink[]>;
  to: Map<string, CodeLink[]>;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function indexCode(code: CodeGraph): Index {
  const index: Index = {
    files: new Map(), filesByOwner: new Map(), symbols: new Map(), symbolsByFile: new Map(),
    fileLinks: code.file_links, from: new Map(), to: new Map(),
  };
  for (const file of code.files) {
    index.files.set(file.path, file);
    if (file.owner) push(index.filesByOwner, file.owner, file);
  }
  for (const symbol of code.symbols) {
    index.symbols.set(symbol.id, symbol);
    push(index.symbolsByFile, symbol.file, symbol);
  }
  for (const link of code.links) {
    push(index.from, link.src, link);
    push(index.to, link.dst, link);
  }
  return index;
}

const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The file a link is made in: the symbol's file, or the file itself for a call at the top level of a module. */
function siteFile(link: CodeLink): string {
  const at = link.src.indexOf("#");
  return at === -1 ? link.src : link.src.slice(0, at);
}

function byName(a: ViewBox, b: ViewBox): number {
  return a.node.name.localeCompare(b.node.name) || a.id.localeCompare(b.id);
}

/** The deepest folder every path is in. */
function commonFolder(paths: string[]): string {
  const dirs = paths.map((path) => path.split("/").slice(0, -1));
  let depth = 0;
  while (dirs.every((parts) => parts[depth] !== undefined && parts[depth] === dirs[0]?.[depth])) depth += 1;
  return (dirs[0] ?? []).slice(0, depth).join("/");
}

/** Each path by its basename, widened by its folders only as far as it takes to tell it from the others. */
export function toldApart(paths: string[]): Map<string, string> {
  const parts = paths.map((path) => path.split("/"));
  const tail = (i: number, depth: number): string => parts[i].slice(-depth).join("/");
  return new Map(
    paths.map((path, i) => {
      let depth = 1;
      while (depth < parts[i].length && paths.some((_, j) => j !== i && tail(j, depth) === tail(i, depth))) depth += 1;
      return [path, tail(i, depth)];
    }),
  );
}

function baseNode(id: string, kind: Node["kind"], parent: string | null, name: string): Node {
  return {
    id, kind, parent, name, source: "extracted", files: [], file_count: 0, badges: [],
    routes_exposed: [], routes_called: [], evidence: [], attrs: {},
  };
}

/** What a file box carries about its file, for whatever draws it. */
export interface FileAttrs {
  path: string;
  lines: number;
  functions: number;
  classes: number;
  doc: string;
  /** The name of the component the file is in. */
  owner_name: string;
}

/** What the box of a function or a class carries about it. */
export interface SymbolAttrs {
  /** The name with what it is declared in: "RecommendationEngine.decide". */
  full: string;
  kind: string;
  line: number;
  owner: string | null;
  doc: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

/** Read back what this module wrote into a file box. */
export function fileAttrs(node: Node): FileAttrs {
  return {
    path: node.id,
    lines: count(node.attrs.lines),
    functions: count(node.attrs.functions),
    classes: count(node.attrs.classes),
    doc: text(node.attrs.doc),
    owner_name: text(node.attrs.owner_name),
  };
}

/** Read back what this module wrote into the box of a function or a class. */
export function symbolAttrs(node: Node): SymbolAttrs {
  const owner = node.attrs.owner;
  return {
    full: text(node.attrs.full) || node.name,
    kind: text(node.attrs.kind),
    line: count(node.attrs.line),
    owner: typeof owner === "string" ? owner : null,
    doc: text(node.attrs.doc),
  };
}

/**
 * What a file box says under its name: how many classes and functions it
 * declares. A file that declares nothing says how long it is; the length is in
 * the tooltip and the inspector, where it has room.
 */
export function fileSubtitle(file: FileAttrs): string {
  const declared = [
    file.classes > 0 ? plural(file.classes, "class", "classes") : "",
    file.functions > 0 ? plural(file.functions, "function") : "",
  ].filter(Boolean);
  return declared.length > 0 ? declared.join(" · ") : plural(file.lines, "line");
}

/** The class or function a symbol is declared in, by name: "Engine" out of "app/engine.py#Engine.decide". */
export function ownerName(owner: string | null): string {
  if (!owner) return "";
  const qualified = owner.slice(owner.indexOf("#") + 1);
  return qualified.slice(qualified.lastIndexOf(".") + 1);
}

/** What the box of a function or a class says: its kind, its line, and whose it is. */
export function symbolSubtitle(symbol: SymbolAttrs): string {
  const declaredIn = ownerName(symbol.owner);
  return [symbol.kind, `L${symbol.line}`, declaredIn ? `in ${declaredIn}` : ""].filter(Boolean).join(" · ");
}

function fileNode(file: CodeFile, name: string, symbols: CodeSymbol[], ownerName = ""): Node {
  const functions = symbols.filter((s) => s.kind !== "class").length;
  return {
    ...baseNode(file.path, "file", file.owner, name),
    files: [file.path],
    file_count: 1,
    attrs: {
      path: file.path, lines: file.lines, functions, classes: symbols.length - functions, doc: file.doc, owner_name: ownerName,
    },
  };
}

function symbolNode(symbol: CodeSymbol): Node {
  return {
    ...baseNode(symbol.id, "symbol", symbol.file, symbol.name),
    attrs: {
      // The name with what it is declared in: "RecommendationEngine.decide".
      full: symbol.id.slice(symbol.id.indexOf("#") + 1),
      kind: symbol.kind,
      line: symbol.line,
      owner: symbol.owner,
      doc: symbol.doc,
    },
  };
}

function box(node: Node, role: Role, children: number): ViewBox {
  return { id: node.id, node, role, drill: children > 0 && role !== "external", children, state: "unchanged", changes: null };
}

function edgeOf(id: string, src: string, dst: string, kind: ViewEdge["kind"], count: number, weight: number, evidence: Evidence[], note: string): ViewEdge {
  return { id, src, dst, kind, count, weight, routes: [], routeCount: 0, evidence, state: "unchanged", note };
}

/** What a link between symbols is, in the few words an arrow has room for: where it happens, and how. */
export function linkNote(relation: CodeLink["relation"], context: string, lines: number[]): string {
  const at = lines.length === 0 ? "" : `L${lines[0]}${lines.length > 1 ? ` +${lines.length - 1}` : ""}`;
  switch (relation) {
    case "calls":
      return at;
    case "indirect_call":
      return `${HOW_PASSED[context] ?? "passed"} · ${at}`;
    case "inherits":
    case "extends":
      return at ? `extends · ${at}` : "extends";
    default:
      return at ? `uses · ${at}` : "uses";
  }
}

/** What the links between two files are. With both kinds, each says how many. */
export function fileLinkNote(calls: number, imports: number): string {
  if (calls > 0 && imports > 0) return `imports ×${imports} · calls ×${calls}`;
  if (imports > 0) return imports > 1 ? `imports ×${imports}` : "imports";
  return calls > 1 ? `calls ×${calls}` : "calls";
}

/**
 * The level under a component: its files, the imports and calls between them,
 * the components its files reach into, and the packages they import.
 */
function filesView(snapshot: Snapshot, index: Index, focus: Node): View | null {
  const held = index.filesByOwner.get(focus.id) ?? [];
  if (held.length === 0) return null;
  const nodes = new Map<string, Node>(snapshot.nodes.map((n) => [n.id, n]));
  const declared = (path: string): CodeSymbol[] => index.symbolsByFile.get(path) ?? [];

  // Named by where they are in the component, so two __init__.py are told apart.
  const folder = typeof focus.attrs.folder_repo === "string" && focus.attrs.folder_repo ? focus.attrs.folder_repo : commonFolder(held.map((file) => file.path));
  const under = (path: string): string => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);
  const own: ViewBox[] = held
    .map((file) => box(fileNode(file, under(file.path), declared(file.path), focus.name), "own", declared(file.path).length))
    .sort(byName);
  const heldPaths = new Set(held.map((file) => file.path));
  const shown = new Map<string, ViewBox>(own.map((b) => [b.id, b]));

  // What a file outside stands for on this view: its component, or itself when no box holds it.
  // A file the focus holds is its own box, whoever else would stand for it.
  const standsFor = (path: string): ViewBox | null => {
    const ownBox = shown.get(path);
    if (ownBox) return ownBox;
    const file = index.files.get(path);
    if (!file) return null;
    const node = file.owner ? nodes.get(file.owner) : undefined;
    const found = node ? shown.get(node.id) : undefined;
    if (found) return found;
    const made = node
      ? box(node, "neighbour", index.filesByOwner.get(node.id)?.length ?? 0)
      : box(fileNode(file, basename(path), declared(path)), "neighbour", declared(path).length);
    shown.set(made.id, made);
    return made;
  };

  const files = new Map<string, { src: string; dst: string; calls: number; imports: number }>();
  for (const link of index.fileLinks) {
    if (!heldPaths.has(link.src) && !heldPaths.has(link.dst)) continue;
    const src = standsFor(link.src);
    const dst = standsFor(link.dst);
    if (!src || !dst || src.id === dst.id) continue;
    const key = `${src.id}|${dst.id}`;
    const draft = files.get(key) ?? { src: src.id, dst: dst.id, calls: 0, imports: 0 };
    draft.calls += link.calls;
    draft.imports += link.imports;
    files.set(key, draft);
  }
  const fileEdges: ViewEdge[] = [...files.values()].map((draft) =>
    edgeOf(
      `${draft.src}|${draft.dst}|code`, draft.src, draft.dst, "code",
      draft.calls + draft.imports, draft.calls * 3 + draft.imports, [], fileLinkNote(draft.calls, draft.imports),
    ),
  );

  const users = new Map<string, string[]>();
  for (const file of held) {
    for (const name of file.packages) push(users, name, file.path);
  }
  const packages: ViewBox[] = [...users.keys()].sort().map((name) => box(baseNode(`${PACKAGE}${name}`, "external", null, name), "external", 0));
  const packageEdges: ViewEdge[] = packages.flatMap((pkg) =>
    [...new Set(users.get(pkg.node.name) ?? [])].sort().map((file) =>
      edgeOf(`${file}|${pkg.id}|external|uses`, file, pkg.id, "external", 1, 1, [], ""),
    ),
  );

  const others = [...shown.values()].filter((b) => b.role === "neighbour").sort(byName);
  return {
    focus,
    crumbs: crumbsFor(nodes, focus),
    boxes: [...own, ...others, ...packages],
    edges: [...fileEdges, ...packageEdges].sort((a, b) => a.id.localeCompare(b.id)),
    boundary: true,
    code: "files",
  };
}

interface SymbolDraft {
  src: string;
  dst: string;
  kind: ViewEdge["kind"];
  relation: CodeLink["relation"];
  context: string;
  lines: number[];
  evidence: Evidence[];
}

/**
 * The level under a file: the functions and classes it declares, and the calls
 * between them with the lines they are made on. A function of another file is
 * drawn to that file, which opens the same way.
 */
function symbolsView(snapshot: Snapshot, index: Index, file: CodeFile): View | null {
  const symbols = index.symbolsByFile.get(file.path) ?? [];
  if (symbols.length === 0) return null;
  const nodes = new Map<string, Node>(snapshot.nodes.map((n) => [n.id, n]));
  const owner = file.owner ? nodes.get(file.owner) : undefined;

  const focus = fileNode(file, basename(file.path), symbols, owner?.name);
  const own: ViewBox[] = symbols.map((symbol) => box(symbolNode(symbol), "own", 0));
  const inside = new Set<string>([file.path, ...symbols.map((symbol) => symbol.id)]);
  const shown = new Map<string, ViewBox>(own.map((b) => [b.id, b]));

  const fileBox = (path: string): ViewBox | null => {
    const found = shown.get(path);
    if (found) return found;
    const other = index.files.get(path);
    if (!other) return null;
    const declared = index.symbolsByFile.get(path) ?? [];
    const made = box(fileNode(other, basename(path), declared, other.owner ? nodes.get(other.owner)?.name : undefined), "neighbour", declared.length);
    shown.set(path, made);
    return made;
  };
  const packageBox = (name: string): ViewBox => {
    const id = `${PACKAGE}${name}`;
    let made = shown.get(id);
    if (!made) {
      made = box(baseNode(id, "external", null, name), "external", 0);
      shown.set(id, made);
    }
    return made;
  };

  // Where an end of a link stands on this view: itself when it is in this file,
  // a package's box, or the file that holds it.
  const end = (id: string, external: boolean): string | null => {
    if (inside.has(id)) return id;
    if (external) return packageBox(id).id;
    const path = index.symbols.get(id)?.file ?? id;
    return fileBox(path)?.id ?? null;
  };

  const touching = new Set<CodeLink>();
  for (const id of inside) {
    for (const link of index.from.get(id) ?? []) touching.add(link);
    for (const link of index.to.get(id) ?? []) touching.add(link);
  }

  const drafts = new Map<string, SymbolDraft>();
  for (const link of touching) {
    const src = end(link.src, false);
    const dst = end(link.dst, link.external);
    if (!src || !dst || src === dst) continue;
    const kind: ViewEdge["kind"] = link.external ? "external" : "code";
    const key = `${src}|${dst}|${kind}|${link.relation}`;
    const draft = drafts.get(key) ?? { src, dst, kind, relation: link.relation, context: link.context, lines: [], evidence: [] };
    const where = siteFile(link);
    for (const line of link.lines) {
      draft.lines.push(line);
      if (draft.evidence.length < SITES_SHOWN) draft.evidence.push({ file: where, line });
    }
    drafts.set(key, draft);
  }
  const edges: ViewEdge[] = [...drafts.values()]
    .map((draft) => edgeOf(
      `${draft.src}|${draft.dst}|${draft.kind}|${draft.relation}`, draft.src, draft.dst, draft.kind,
      draft.lines.length, draft.lines.length * (draft.relation === "calls" ? 3 : 1), draft.evidence,
      linkNote(draft.relation, draft.context, draft.lines),
    ))
    .sort((a, b) => a.id.localeCompare(b.id));

  // Two files at the side with one name are told apart by their folders.
  const others = [...shown.values()].filter((b) => b.role !== "own");
  const names = toldApart(others.filter((b) => b.node.kind === "file").map((b) => b.id));
  for (const b of others) if (names.has(b.id)) b.node = { ...b.node, name: names.get(b.id) as string };
  others.sort(byName);

  const crumbs: Crumb[] = owner
    ? crumbsFor(nodes, owner)
    : snapshot.nodes.filter((n) => n.kind === "repo").map((n) => ({ id: n.id, name: n.name, kind: n.kind }));
  crumbs.push({ id: file.path, name: focus.name, kind: "file" });

  return { focus, crumbs, boxes: [...own, ...others], edges, boundary: true, code: "symbols" };
}

/** Whether a box opens to a level of its own: a component that holds files, or a file with something declared in it. */
export function opensTo(snapshot: Snapshot, id: string): boolean {
  const code = snapshot.code;
  if (!code) return false;
  return code.files.some((file) => file.owner === id) || code.symbols.some((symbol) => symbol.file === id);
}

/** The view under a component or a file; null when neither opens, so the map's own view is used. */
export function codeView(snapshot: Snapshot, focusId: string): View | null {
  const code = snapshot.code;
  if (!code) return null;
  const index = indexCode(code);
  const focus = snapshot.nodes.find((n) => n.id === focusId);
  if (focus?.kind === "component") return filesView(snapshot, index, focus);
  const file = index.files.get(focusId);
  return file ? symbolsView(snapshot, index, file) : null;
}
