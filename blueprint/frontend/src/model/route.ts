// Where each edge runs. Between neighbouring columns it steps through the gap
// between them. When a column stands in the way, or the edge comes back, it
// travels in a lane above or below the map and turns inside a column gap, so it
// never passes behind a box and looks like it starts somewhere else.
//
// An arrow that main lines counts is not drawn at all until something asks for
// it; then it takes a curve beneath the boxes instead of its lane (curvePath).

import type { Placed, Rect } from "./layout.ts";
import type { View } from "./view.ts";

export interface Pt {
  x: number;
  y: number;
}

export interface Routed {
  points: Pt[];
  /** Where the edge's label reads best without sitting on a neighbour's. */
  label: Pt;
  /** Which handle the edge enters the target by: the left one, or the right one when it comes back. */
  targetHandle: string;
  /** The arrow goes round the outside: it skips a column, or comes back. */
  detour: boolean;
}

interface End {
  left: number;
  right: number;
  midY: number;
  column: number;
}

interface Lane {
  side: "above" | "below";
  index: number;
}

/** How far into a column's gap an edge turns before it fans out. */
const TURN = 24;
/** How far a fan of edges may spread across the gap; column gaps are at least 72 wide. */
const FAN = 40;
const FAN_STEP = 8;
/** Space between the lines that arrows crossing one gap take through it. */
const RUN_STEP = 6;
/** Space between the outermost box and the first lane, then between lanes. */
const LANE = 20;
const LANE_STEP = 18;
/** Labels stacked in one column gap keep at least this much room. */
const LABEL_GAP = 20;

function ends(view: View, boxes: Map<string, Placed>, boundary: Rect | null): Map<string, End> {
  const out = new Map<string, End>();
  for (const [id, p] of boxes) {
    out.set(id, { left: p.x, right: p.x + p.width, midY: p.y + p.height / 2, column: p.column });
  }
  if (boundary) {
    // The boundary wraps the own columns, so its right edge sits just past the last of them.
    const ownColumns = view.boxes.filter((b) => b.role === "own").map((b) => boxes.get(b.id)?.column ?? -1);
    out.set(view.focus.id, {
      left: boundary.x,
      right: boundary.x + boundary.width,
      midY: boundary.y + boundary.height / 2,
      column: ownColumns.length ? Math.max(...ownColumns) : -1,
    });
  }
  return out;
}

function tidy(points: Pt[]): Pt[] {
  return points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
}

const middle = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function routeEdges(view: View, boxes: Map<string, Placed>, boundary: Rect | null): Map<string, Routed> {
  const end = ends(view, boxes, boundary);
  const placed = [...boxes.values()];
  const top = Math.min(...placed.map((p) => p.y), boundary?.y ?? Infinity);
  const bottom = Math.max(...placed.map((p) => p.y + p.height), boundary ? boundary.y + boundary.height : -Infinity);
  const centre = (top + bottom) / 2;

  // Edges that cannot go straight across share lanes outside the map, stacked in id order.
  const byId = [...view.edges].sort((a, b) => a.id.localeCompare(b.id));
  const lanes = new Map<string, Lane>();
  const used = { above: 0, below: 0 };
  const around = byId.filter((e) => {
    const s = end.get(e.src);
    const t = end.get(e.dst);
    if (!s || !t || t.column - s.column === 1) return false;
    const side = (s.midY + t.midY) / 2 > centre ? "below" : "above";
    lanes.set(e.id, { side, index: used[side]++ });
    return true;
  });

  // Edges that leave one box, or enter one, fan out so they do not stack into a single line.
  const counts = new Map<string, number>();
  const slot = (key: string): number => {
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    return n;
  };
  const outSlot = new Map<string, number>();
  const inSlot = new Map<string, number>();
  for (const e of around) {
    outSlot.set(e.id, slot(`from|${e.src}`));
    inSlot.set(e.id, slot(`into|${e.dst}`));
  }
  const spread = (n: number): number => (n > 1 ? Math.min(FAN_STEP, FAN / (n - 1)) : 0);

  // Edges that cross the same gap each take their own line through it, in the
  // order of their sources: two whose runs overlap in height would else be
  // drawn as one line, with no saying which end meets which.
  interface Run {
    x: number;
    /** The middle of the gap the run is in; labels in one gap are kept apart. */
    gap: number;
  }
  const gaps = new Map<string, { mid: number; list: View["edges"] }>();
  for (const e of view.edges) {
    const s = end.get(e.src);
    const t = end.get(e.dst);
    if (!s || !t || t.column - s.column !== 1) continue;
    const key = `${s.right}|${t.left}`;
    const gap = gaps.get(key);
    if (gap) gap.list.push(e);
    else gaps.set(key, { mid: (s.right + t.left) / 2, list: [e] });
  }
  const runs = new Map<string, Run>();
  for (const { mid, list } of gaps.values()) {
    const sorted = [...list].sort((a, b) => (end.get(a.src)!.midY - end.get(b.src)!.midY) || a.id.localeCompare(b.id));
    const step = sorted.length > 1 ? Math.min(RUN_STEP, FAN / (sorted.length - 1)) : 0;
    sorted.forEach((e, i) => runs.set(e.id, { x: mid + (i - (sorted.length - 1) / 2) * step, gap: mid }));
  }

  const out = new Map<string, Routed>();
  for (const e of view.edges) {
    const s = end.get(e.src);
    const t = end.get(e.dst);
    if (!s || !t) continue;
    const sx = s.right;
    const sy = s.midY;
    const ty = t.midY;
    const across = t.column - s.column;

    if (across === 1) {
      const mid = (s.right + t.left) / 2;
      const run = runs.get(e.id)?.x ?? mid;
      const points = tidy([
        { x: sx, y: sy },
        { x: run, y: sy },
        { x: run, y: ty },
        { x: t.left, y: ty },
      ]);
      out.set(e.id, {
        points,
        label: points.length === 2 ? middle(points[0], points[1]) : { x: run, y: (sy + ty) / 2 },
        targetHandle: "in",
        detour: false,
      });
      continue;
    }

    const lane = lanes.get(e.id) ?? { side: "above" as const, index: 0 };
    const y = lane.side === "above" ? top - LANE - lane.index * LANE_STEP : bottom + LANE + lane.index * LANE_STEP;
    const leaving = counts.get(`from|${e.src}`) ?? 1;
    const entering = counts.get(`into|${e.dst}`) ?? 1;
    const ox = sx + TURN + (outSlot.get(e.id) ?? 0) * spread(leaving);
    if (across >= 2) {
      const ix = t.left - TURN - (inSlot.get(e.id) ?? 0) * spread(entering);
      out.set(e.id, {
        points: tidy([
          { x: sx, y: sy },
          { x: ox, y: sy },
          { x: ox, y },
          { x: ix, y },
          { x: ix, y: ty },
          { x: t.left, y: ty },
        ]),
        label: { x: (ox + ix) / 2, y },
        targetHandle: "in",
        detour: true,
      });
    } else {
      // Coming back, or staying in one column: enter the target from its right.
      const ix = t.right + TURN + (inSlot.get(e.id) ?? 0) * spread(entering);
      out.set(e.id, {
        points: tidy([
          { x: sx, y: sy },
          { x: ox, y: sy },
          { x: ox, y },
          { x: ix, y },
          { x: ix, y: ty },
          { x: t.right, y: ty },
        ]),
        label: { x: (ox + ix) / 2, y },
        targetHandle: "in-r",
        detour: true,
      });
    }
  }

  // Labels that share a column gap are kept apart: two edges can cross the same
  // gap at the same height, and their labels would land on top of each other.
  const perGap = new Map<number, Routed[]>();
  for (const [id, route] of out) {
    const gap = runs.get(id)?.gap;
    if (route.points.length !== 4 || gap === undefined) continue;
    const list = perGap.get(gap);
    if (list) list.push(route);
    else perGap.set(gap, [route]);
  }
  for (const list of perGap.values()) {
    list.sort((a, b) => a.label.y - b.label.y);
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1].label.y;
      if (list[i].label.y < previous + LABEL_GAP) list[i].label = { ...list[i].label, y: previous + LABEL_GAP };
    }
  }
  return out;
}

/** How far a curve bows at least, so that even a short one is visibly a curve. */
const BOW = 60;

function bow(from: Pt, to: Pt, back: boolean): { c1: Pt; c2: Pt } {
  const reach = Math.max(BOW, Math.abs(to.x - from.x) / 2);
  return { c1: { x: from.x + reach, y: from.y }, c2: { x: back ? to.x + reach : to.x - reach, y: to.y } };
}

/**
 * The curve an arrow takes when it is drawn beneath the boxes instead of round
 * the outside. It leaves its box sideways and arrives sideways; one that comes
 * back turns outside the two boxes.
 */
export function curvePath(from: Pt, to: Pt, back: boolean): string {
  const { c1, c2 } = bow(from, to, back);
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
}

/** A point along that curve: 0 where it leaves its box, 1 where it arrives. */
export function curveAt(from: Pt, to: Pt, back: boolean, t: number): Pt {
  const { c1, c2 } = bow(from, to, back);
  const u = 1 - t;
  const a = 3 * u * u * t;
  const b = 3 * u * t * t;
  const c = t * t * t;
  return { x: u * u * u * from.x + a * c1.x + b * c2.x + c * to.x, y: u * u * u * from.y + a * c1.y + b * c2.y + c * to.y };
}

/** The middle of that curve, where its label goes first. */
export function curveMid(from: Pt, to: Pt, back: boolean): Pt {
  return curveAt(from, to, back, 0.5);
}

/** The polyline as an SVG path with soft corners. */
export function roundedPath(points: Pt[], radius = 8): string {
  if (points.length < 2) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const p = points[i];
    const next = points[i + 1];
    const inLength = Math.hypot(p.x - prev.x, p.y - prev.y);
    const outLength = Math.hypot(next.x - p.x, next.y - p.y);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    if (r < 1) {
      d += ` L ${p.x} ${p.y}`;
      continue;
    }
    const a = { x: p.x - ((p.x - prev.x) / inLength) * r, y: p.y - ((p.y - prev.y) / inLength) * r };
    const b = { x: p.x + ((next.x - p.x) / outLength) * r, y: p.y + ((next.y - p.y) / outLength) * r };
    d += ` L ${a.x} ${a.y} Q ${p.x} ${p.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}
