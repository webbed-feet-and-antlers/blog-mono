// A deterministic layered layout: actors | neighbours | own boxes | externals.
//
// Own boxes are layered by their edges (the caller sits left of the callee),
// ordered by the rows of their callers, and centred on the tallest column.
// The same view always produces the same picture. On a level under a
// component, a neighbour that only takes what the focus gives it sits on the
// right, with the externals.

import type { View, ViewBox } from "./view.ts";

export const BOX = { width: 200, height: 72 };
export const SMALL = { width: 170, height: 56 };
/** A function or a class: a shorter box. */
export const SYMBOL = { width: 200, height: 52 };
/** Room above a boundary's boxes for its title. */
export const BOUNDARY = { top: 48, side: 32 };

const ROW_GAP = 24;
const COLUMN_GAP = 72;
/** Room between a container's own columns, wide enough for an edge's label. */
const OWN_GAP = 120;
const SIDE_GAP = 120;
const MARGIN = 64;
/** No side column holds more boxes than this; longer sides wrap. */
const MAX_ROWS = 8;

export interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
  column: number;
  row: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Layout {
  boxes: Map<string, Placed>;
  /** The dashed boundary around the own boxes, when the view has one. */
  boundary: Rect | null;
  width: number;
  height: number;
}

interface Column {
  boxes: ViewBox[];
  width: number;
  height: number;
}

/** A column takes one size. Functions sit in shorter boxes; a file at the side keeps the width its name needs. */
function sizeOf(role: ViewBox["role"], members: ViewBox[]): { width: number; height: number } {
  if (role === "own" && members.length > 0 && members.every((b) => b.node.kind === "symbol")) return SYMBOL;
  if (role === "own" || role === "neighbour") return BOX;
  return SMALL;
}

function columnHeight(column: Column): number {
  if (column.boxes.length === 0) return 0;
  return column.boxes.length * (column.height + ROW_GAP) - ROW_GAP;
}

export function layout(view: View): Layout {
  const role = new Map(view.boxes.map((b) => [b.id, b.role]));
  const own = view.boxes.filter((b) => b.role === "own");

  // Layer the own boxes by longest path over the edges between them. An edge
  // that closes a cycle is left out, or the cycle would drag every box in it
  // into the last layer; the router draws such an edge round the outside.
  const successors = new Map<string, string[]>();
  const callers = new Map<string, string[]>();
  const link = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const e of view.edges) {
    if (role.get(e.src) !== "own" || role.get(e.dst) !== "own") continue;
    link(successors, e.src, e.dst);
    link(callers, e.dst, e.src);
  }
  // Depth-first from each box: an edge to a box still on the stack closes a cycle.
  const cycleEdges = new Set<string>();
  const seen = new Set<string>();
  for (const start of own) {
    if (seen.has(start.id)) continue;
    const onStack = new Set<string>([start.id]);
    seen.add(start.id);
    const stack = [{ id: start.id, next: [...(successors.get(start.id) ?? [])] }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const nextId = top.next.shift();
      if (nextId === undefined) {
        onStack.delete(top.id);
        stack.pop();
      } else if (onStack.has(nextId)) {
        cycleEdges.add(`${top.id}|${nextId}`);
      } else if (!seen.has(nextId)) {
        seen.add(nextId);
        onStack.add(nextId);
        stack.push({ id: nextId, next: [...(successors.get(nextId) ?? [])] });
      }
    }
  }
  const layer = new Map<string, number>(own.map((b) => [b.id, 0]));
  for (let pass = 0; pass < own.length; pass++) {
    let grew = false;
    for (const b of own) {
      let best = 0;
      for (const caller of callers.get(b.id) ?? []) {
        if (!cycleEdges.has(`${caller}|${b.id}`)) best = Math.max(best, (layer.get(caller) ?? 0) + 1);
      }
      if (best > (layer.get(b.id) ?? 0)) {
        layer.set(b.id, best);
        grew = true;
      }
    }
    if (!grew) break;
  }

  // Order each layer by where its callers sit, so edges stay short.
  const rows = new Map<string, number>();
  const ownColumns: Column[] = [];
  const ownSize = sizeOf("own", own);
  const deepest = own.reduce((max, b) => Math.max(max, layer.get(b.id) ?? 0), 0);
  for (let depth = 0; depth <= deepest; depth++) {
    const members = own.filter((b) => (layer.get(b.id) ?? 0) === depth);
    if (depth > 0) {
      members.sort((a, b) => meanRow(callers.get(a.id) ?? [], rows) - meanRow(callers.get(b.id) ?? [], rows));
    }
    members.forEach((b, i) => rows.set(b.id, i));
    ownColumns.push({ boxes: members, ...ownSize });
  }

  // Side boxes line up with the own boxes they touch.
  const linked = (box: ViewBox, ownEnd: "src" | "dst"): string[] => {
    const found: string[] = [];
    for (const e of view.edges) {
      const otherId = ownEnd === "src" ? e.src : e.dst;
      if ((ownEnd === "src" ? e.dst : e.src) !== box.id) continue;
      if (role.get(otherId) === "own") found.push(otherId);
    }
    return found;
  };
  const side = (roleName: ViewBox["role"], members: ViewBox[], ownEnd: "src" | "dst"): Column[] => {
    if (members.length === 0) return [];
    members.sort(
      (a, b) =>
        meanRow(linked(a, ownEnd), rows, own.length) - meanRow(linked(b, ownEnd), rows, own.length) ||
        a.node.name.localeCompare(b.node.name) ||
        a.id.localeCompare(b.id),
    );
    // A long side wraps into shorter columns rather than one that never ends.
    const perColumn = Math.ceil(members.length / Math.ceil(members.length / MAX_ROWS));
    const columns: Column[] = [];
    const size = sizeOf(roleName, members);
    for (let i = 0; i < members.length; i += perColumn) {
      columns.push({ boxes: members.slice(i, i + perColumn), ...size });
    }
    return columns;
  };
  const ofRole = (roleName: ViewBox["role"], ownEnd: "src" | "dst"): Column[] =>
    side(roleName, view.boxes.filter((b) => b.role === roleName), ownEnd);

  // On a level under a component, a file or a component that only takes what
  // the focus gives it sits with what is called, on the right. One that calls
  // in, or does both, stays on the left, as everywhere else on the map.
  const callsIn = (box: ViewBox): boolean => view.edges.some((e) => e.src === box.id && role.get(e.dst) === "own");
  const left = view.boxes.filter((b) => b.role === "neighbour" && (!view.code || callsIn(b)));
  const right = view.boxes.filter((b) => b.role === "neighbour" && Boolean(view.code) && !callsIn(b));

  const order: { column: Column; gap: number }[] = [];
  const pushAll = (columns: Column[], lastGap: number, innerGap: number) => {
    columns.forEach((column, i) =>
      order.push({ column, gap: i === columns.length - 1 ? lastGap : innerGap }),
    );
  };
  pushAll(ofRole("actor", "src"), SIDE_GAP, COLUMN_GAP);
  pushAll(side("neighbour", left, "src"), SIDE_GAP, COLUMN_GAP);
  pushAll(ownColumns, SIDE_GAP, OWN_GAP);
  pushAll(side("neighbour", right, "dst"), 0, COLUMN_GAP);
  pushAll(ofRole("external", "dst"), 0, COLUMN_GAP);

  // Centre every column on the own block.
  const ownHeight = ownColumns.reduce((max, c) => Math.max(max, columnHeight(c)), 0);
  const totalHeight = order.reduce((max, { column }) => Math.max(max, columnHeight(column)), ownHeight);
  const centre = MARGIN + totalHeight / 2;
  const pad = view.boundary ? BOUNDARY.top : 0;

  const boxes = new Map<string, Placed>();
  let x = MARGIN;
  let firstOwnX: number | null = null;
  let lastOwnRight = 0;
  let maxX = 0;
  let maxY = 0;
  order.forEach(({ column, gap }, index) => {
    if (column === ownColumns[0]) firstOwnX = x;
    if (ownColumns.includes(column)) lastOwnRight = x + column.width;
    const top = centre - (pad + ownHeight) / 2 + pad;
    const y0 = ownColumns.includes(column)
      ? top + (ownHeight - columnHeight(column)) / 2
      : centre - columnHeight(column) / 2;
    column.boxes.forEach((box, row) => {
      const y = y0 + row * (column.height + ROW_GAP);
      boxes.set(box.id, { x, y, width: column.width, height: column.height, column: index, row });
      maxY = Math.max(maxY, y + column.height);
    });
    maxX = Math.max(maxX, x + column.width);
    x += column.width + gap;
  });

  const boundary: Rect | null =
    view.boundary && firstOwnX !== null
      ? {
          x: firstOwnX - BOUNDARY.side,
          y: centre - (pad + ownHeight) / 2,
          width: lastOwnRight - firstOwnX + 2 * BOUNDARY.side,
          height: pad + ownHeight + BOUNDARY.side,
        }
      : null;

  return { boxes, boundary, width: maxX + MARGIN, height: maxY + MARGIN };
}

/** Where a box's callers sit on average; unlinked boxes keep the middle. */
function meanRow(ids: string[], rows: Map<string, number>, fallback = 0): number {
  const found = ids.filter((id) => rows.has(id)).map((id) => rows.get(id) as number);
  if (found.length === 0) return fallback / 2;
  return found.reduce((sum, row) => sum + row, 0) / found.length;
}
