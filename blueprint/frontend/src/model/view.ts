// Which boxes and edges a view of the map shows.
//
// A view focuses on one node (the repo, a system or a container) and shows its
// direct children plus whatever they touch: externals, actors and neighbours.
// Edges are rolled up to the boxes on screen, so an edge from a component in
// another system is drawn to that system's box, not to a box that is not there.

import type { ChangeState, Diff, Edge, Evidence, Kind, Node, Snapshot } from "./types.ts";

export interface ChangeCount {
  added: number;
  changed: number;
  removed: number;
}

export type Role = "own" | "neighbour" | "external" | "actor";

export interface Crumb {
  id: string;
  name: string;
  kind: Kind;
}

export interface FoldedService {
  box: ViewBox;
  /** The names of the boxes that use it, in the order its arrows come. */
  usedBy: string[];
}

export interface ViewBox {
  id: string;
  node: Node;
  role: Role;
  /** Has children to drill into. */
  drill: boolean;
  /** How many boxes the next level down holds. */
  children: number;
  /** The box's own diff state; "unchanged" when not comparing. */
  state: ChangeState;
  /** Changes strictly inside the box, null when there are none. */
  changes: ChangeCount | null;
  /** The services this box stands for, when it is the fold. */
  folds?: FoldedService[];
}

export interface ViewEdge {
  id: string;
  src: string;
  dst: string;
  kind: Edge["kind"];
  count: number;
  weight: number;
  routes: string[];
  routeCount: number;
  evidence: Evidence[];
  state: ChangeState;
  /** What the arrow is, in its own words ("imports ×2", "L144"); the label when it has one. */
  note?: string;
}

export interface View {
  focus: Node;
  crumbs: Crumb[];
  boxes: ViewBox[];
  edges: ViewEdge[];
  /** Draw the focus as a dashed boundary around its children. */
  boundary: boolean;
  /** Set on a level under a component: its files, or what one file declares. */
  code?: "files" | "symbols";
}

/** Routes kept on a rolled-up edge for display; routeCount has the true total. */
export const ROUTE_SAMPLE = 6;
const EVIDENCE_SAMPLE = 3;

interface Group {
  edges: Edge[];
  states: ChangeState[];
  src: string;
  dst: string;
  kind: Edge["kind"];
}

/** The strongest change on a rolled-up edge wins: added over removed over changed. */
const RANK: Record<ChangeState, number> = { unchanged: 0, changed: 1, renamed: 1, moved: 1, removed: 2, added: 3 };

function byName(a: Node, b: Node): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function bump(counts: Map<string, ChangeCount>, id: string, state: ChangeState): void {
  let current = counts.get(id);
  if (!current) {
    current = { added: 0, changed: 0, removed: 0 };
    counts.set(id, current);
  }
  if (state === "added") current.added += 1;
  else if (state === "removed") current.removed += 1;
  else current.changed += 1;
}

/**
 * Changes strictly inside each box: every change counts for each ancestor of
 * the changed node. `nodes` must hold the changed nodes themselves, including
 * removed ones, which only exist in the base snapshot.
 */
export function rollup(nodes: Map<string, Node>, diff: Diff | null): Map<string, ChangeCount> {
  const counts = new Map<string, ChangeCount>();
  if (!diff) return counts;
  for (const [key, change] of Object.entries(diff.nodes)) {
    if (change.state === "unchanged") continue;
    const seen = new Set<string>();
    let parent = nodes.get(change.id || key)?.parent ?? null;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      bump(counts, parent, change.state);
      parent = nodes.get(parent)?.parent ?? null;
    }
  }
  return counts;
}

/** The head snapshot's nodes plus the ones a diff says were removed. */
export function nodesFor(snapshot: Snapshot, base: Snapshot | null): Map<string, Node> {
  const nodes = new Map<string, Node>(snapshot.nodes.map((n) => [n.id, n]));
  if (base) {
    for (const n of base.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n);
  }
  return nodes;
}

/** How many code files each box holds. A component with no box inside it opens to them. */
export function filesHeld(snapshot: Snapshot): Map<string, number> {
  const counts = new Map<string, number>();
  for (const file of snapshot.code?.files ?? []) {
    if (file.owner) counts.set(file.owner, (counts.get(file.owner) ?? 0) + 1);
  }
  return counts;
}

/** The way back up: the focus's ancestors from the root, then the focus. */
export function crumbsFor(nodes: Map<string, Node>, focus: Node): Crumb[] {
  const crumbs: Crumb[] = [];
  const seen = new Set<string>();
  for (let cur: Node | undefined = focus; cur && !seen.has(cur.id); cur = cur.parent ? nodes.get(cur.parent) : undefined) {
    seen.add(cur.id);
    crumbs.unshift({ id: cur.id, name: cur.name, kind: cur.kind });
  }
  return crumbs;
}

export function buildView(snapshot: Snapshot, focusId: string, diff: Diff | null = null, base: Snapshot | null = null): View {
  const byId = nodesFor(snapshot, base);
  const focus =
    byId.get(focusId) ?? snapshot.nodes.find((n) => n.kind === "repo") ?? snapshot.nodes[0];

  const kids = new Map<string, Node[]>();
  for (const n of snapshot.nodes) {
    if (!n.parent) continue;
    const list = kids.get(n.parent);
    if (list) list.push(n);
    else kids.set(n.parent, [n]);
  }

  // Everything inside the focus, the focus included.
  const inside = new Set<string>([focus.id]);
  const stack = [focus.id];
  while (stack.length) {
    const id = stack.pop() as string;
    for (const kid of kids.get(id) ?? []) {
      if (inside.has(kid.id)) continue;
      inside.add(kid.id);
      stack.push(kid.id);
    }
  }

  // A removed child of the focus comes back as a ghost, taken from the base snapshot.
  const ghosts = new Set<string>();
  if (base && diff) {
    for (const n of base.nodes) {
      if (n.parent === focus.id && diff.nodes[n.id]?.state === "removed") ghosts.add(n.id);
    }
  }
  const touched = (id: string): boolean => inside.has(id) || ghosts.has(id);

  // A node inside the focus stands for its top-level part of the focus.
  function owner(id: string): string | null {
    if (!touched(id)) return null;
    let cur: Node | undefined = byId.get(id);
    const seen = new Set<string>();
    while (cur && cur.parent !== focus.id && cur.id !== focus.id && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
    return cur ? cur.id : null;
  }

  // A node outside the focus stands for its system, or for its container when
  // that container is a sibling of the focus.
  function outside(id: string): string | null {
    let cur: Node | undefined = byId.get(id);
    if (!cur) return null;
    if (cur.kind === "external" || cur.kind === "actor") return cur.id;
    const seen = new Set<string>();
    while (cur && cur.parent !== focus.parent && cur.parent !== snapshot.root && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
    return cur ? cur.id : null;
  }

  const groups = new Map<string, Group>();
  const add = (e: Edge, state: ChangeState) => {
    if (!touched(e.src) && !touched(e.dst)) return;
    const src = touched(e.src) ? owner(e.src) : outside(e.src);
    const dst = touched(e.dst) ? owner(e.dst) : outside(e.dst);
    if (!src || !dst || src === dst) return;
    const key = `${src}|${dst}|${e.kind}`;
    let group = groups.get(key);
    if (!group) {
      group = { edges: [], states: [], src, dst, kind: e.kind };
      groups.set(key, group);
    }
    group.edges.push(e);
    group.states.push(state);
  };
  for (const e of snapshot.edges) add(e, stateOfEdge(e));
  // A ghost keeps the edges it used to have.
  if (base) {
    for (const e of base.edges) if (ghosts.has(e.src) || ghosts.has(e.dst)) add(e, "removed");
  }

  const changes = rollup(byId, diff);
  const stateOf = (id: string): ChangeState => diff?.nodes[id]?.state ?? "unchanged";
  const held = filesHeld(snapshot);

  function box(node: Node, role: Role): ViewBox {
    const children = kids.get(node.id)?.length || held.get(node.id) || 0;
    return {
      id: node.id,
      node,
      role,
      drill: children > 0 && role !== "external" && role !== "actor",
      children,
      state: stateOf(node.id),
      changes: changes.get(node.id) ?? null,
    };
  }

  const ghostsAsNodes = [...ghosts].map((id) => byId.get(id)).filter((n): n is Node => Boolean(n));
  const children = kids.get(focus.id) ?? [];
  const isSide = (n: Node): boolean => n.kind === "external" || n.kind === "actor";
  const own = [...children.filter((n) => !isSide(n)), ...ghostsAsNodes].sort(byName);
  const shown = new Set(own.map((n) => n.id));
  const rest = new Map<string, Node>();
  for (const group of groups.values()) {
    for (const id of [group.src, group.dst]) {
      const node = byId.get(id);
      if (!node || shown.has(id) || id === focus.id) continue;
      rest.set(id, node);
    }
  }
  // Externals and actors belong at the side, and the context view lists all of them.
  for (const n of children) if (isSide(n)) rest.set(n.id, n);

  const roleOf = (n: Node): Role =>
    n.kind === "external" ? "external" : n.kind === "actor" ? "actor" : "neighbour";
  const others = [...rest.values()].sort(byName);
  const boxes: ViewBox[] = [
    ...own.map((n) => box(n, "own")),
    ...others.map((n) => box(n, roleOf(n))),
  ];

  const edges: ViewEdge[] = [...groups.values()]
    .map((group) => {
      const routes = new Set<string>();
      const evidence: Evidence[] = [];
      let count = 0;
      let weight = 0;
      let state: ChangeState = "unchanged";
      for (const [i, e] of group.edges.entries()) {
        count += e.count;
        weight += e.weight;
        for (const r of e.routes) routes.add(r);
        for (const ev of e.evidence) if (evidence.length < EVIDENCE_SAMPLE && !evidence.includes(ev)) evidence.push(ev);
        if (RANK[group.states[i]] > RANK[state]) state = group.states[i];
      }
      return {
        id: `${group.src}|${group.dst}|${group.kind}`,
        src: group.src,
        dst: group.dst,
        kind: group.kind,
        count,
        weight,
        routes: [...routes].slice(0, ROUTE_SAMPLE),
        routeCount: routes.size,
        evidence,
        state,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  function stateOfEdge(e: Edge): ChangeState {
    return diff?.edges?.[e.id]?.state ?? "unchanged";
  }

  return { focus, crumbs: crumbsFor(byId, focus), boxes, edges, boundary: focus.kind !== "repo" };
}

/** Compare mode with "hide unchanged": only what changed, and what it still connects to. */
export function hideUnchanged(view: View): View {
  const hidden = new Set<string>();
  for (const b of view.boxes) {
    if (b.role === "own" && b.state === "unchanged" && !b.changes) hidden.add(b.id);
  }
  const shown = (id: string) => !hidden.has(id);
  const edges = view.edges.filter((e) => shown(e.src) && shown(e.dst));
  const connected = new Set(edges.flatMap((e) => [e.src, e.dst]));
  // A box with a change in it stays even when everything it was joined to is
  // hidden: that a service arrived is news, whoever now uses it.
  const changed = (b: ViewBox) => b.state !== "unchanged" || b.changes !== null;
  const boxes = view.boxes.filter((b) => shown(b.id) && (b.role === "own" || connected.has(b.id) || changed(b)));
  return { ...view, boxes, edges };
}

/** The one box that stands for a view's services while they are folded. */
export const FOLD_ID = "fold:services";

/** Many arrows into one: services and references are counted, routes and evidence are sampled, the strongest change wins. */
function merged(list: ViewEdge[]): ViewEdge {
  const routes = new Set<string>();
  const evidence: Evidence[] = [];
  const services = new Set<string>();
  let weight = 0;
  let routeCount = 0;
  let state: ChangeState = "unchanged";
  for (const e of list) {
    services.add(e.dst);
    weight += e.weight;
    routeCount += e.routeCount;
    for (const r of e.routes) routes.add(r);
    for (const ev of e.evidence) if (evidence.length < EVIDENCE_SAMPLE && !evidence.includes(ev)) evidence.push(ev);
    if (RANK[e.state] > RANK[state]) state = e.state;
  }
  const first = list[0];
  return {
    id: `${first.src}|${FOLD_ID}|${first.kind}`,
    src: first.src,
    dst: FOLD_ID,
    kind: first.kind,
    // How many services the arrow stands for: "two services" can be read, "nine references" cannot.
    count: services.size,
    weight,
    routes: [...routes].slice(0, ROUTE_SAMPLE),
    routeCount,
    evidence,
    state,
  };
}

/**
 * The services a view uses, folded into one box with one arrow from each box
 * that uses them. Fifteen service boxes and thirty "uses" arrows were most of
 * the overview and most of the Site view, and the least of what either had to
 * say. What is deployed to is not folded: where a thing runs is a fact of its
 * own. With fewer than two services to fold, the view is returned as it is.
 */
export function foldServices(view: View): View {
  const deployed = new Set(view.edges.filter((e) => e.kind === "deploy").map((e) => e.dst));
  const uses = new Map<string, ViewEdge[]>();
  for (const e of view.edges) {
    if ((e.kind === "external" || e.kind === "http") && !deployed.has(e.dst)) {
      uses.set(e.dst, [...(uses.get(e.dst) ?? []), e]);
    }
  }
  const services = view.boxes.filter((b) => b.role === "external" && uses.has(b.id));
  if (services.length < 2) return view;

  const nameOf = new Map(view.boxes.map((b) => [b.id, b.node.name]));
  nameOf.set(view.focus.id, view.focus.name);
  const folds: FoldedService[] = services
    .map((box) => ({ box, usedBy: [...new Set((uses.get(box.id) ?? []).map((e) => nameOf.get(e.src) ?? e.src))] }))
    .sort((a, b) => b.usedBy.length - a.usedBy.length || a.box.node.name.localeCompare(b.box.node.name));

  const inside: ChangeCount = { added: 0, changed: 0, removed: 0 };
  let changed = false;
  let state: ChangeState = "unchanged";
  for (const { box } of folds) {
    if (box.state === "unchanged") continue;
    changed = true;
    bump(new Map([[FOLD_ID, inside]]), FOLD_ID, box.state);
    if (RANK[box.state] > RANK[state]) state = box.state;
  }

  const bySource = new Map<string, ViewEdge[]>();
  for (const box of services) {
    for (const e of uses.get(box.id) ?? []) {
      const key = `${e.src}|${e.kind}`;
      bySource.set(key, [...(bySource.get(key) ?? []), e]);
    }
  }

  const fold: ViewBox = {
    id: FOLD_ID,
    node: {
      id: FOLD_ID,
      kind: "external",
      parent: null,
      name: `${services.length} services`,
      source: "auto",
      files: [],
      file_count: 0,
      badges: [],
      routes_exposed: [],
      routes_called: [],
      evidence: [],
      attrs: {},
    },
    role: "external",
    drill: false,
    children: services.length,
    state,
    changes: changed ? inside : null,
    folds,
  };
  const folded = new Set(services.map((b) => b.id));
  const edges = [...view.edges.filter((e) => !folded.has(e.dst)), ...[...bySource.values()].map(merged)].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  return { ...view, boxes: [...view.boxes.filter((b) => !folded.has(b.id)), fold], edges };
}

/** What a fold says under its name: the services most used, and how many more there are. */
export function serviceLine(folds: FoldedService[], shown = 3): string {
  const head = folds.slice(0, shown).map((f) => f.box.node.name);
  const rest = folds.length - head.length;
  return rest > 0 ? `${head.join(", ")} +${rest}` : head.join(", ");
}
