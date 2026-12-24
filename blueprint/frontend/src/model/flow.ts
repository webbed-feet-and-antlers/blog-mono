import type { Edge, Node } from "@xyflow/react";

import type { Layout, Placed, Rect } from "./layout.ts";
import { routeEdges } from "./route.ts";
import type { ChangeState } from "./types.ts";
import { FOLD_ID, type View, type ViewEdge } from "./view.ts";

export interface Position {
  x: number;
  y: number;
}

export interface FlowOptions {
  selectedId: string | null;
  selectedEdge: string | null;
  competing: boolean;
  /** Where the user dragged boxes; the layout is only the starting point. */
  overrides: Record<string, Position>;
}

export const EDGE_STYLE: Record<ViewEdge["kind"], { stroke: string; dash?: string }> = {
  code: { stroke: "#9aa3b2" },
  http: { stroke: "#6366f1" },
  external: { stroke: "#0ea5e9", dash: "6 4" },
  deploy: { stroke: "#a855f7", dash: "2 4" },
};

export const STATE_COLOR: Record<ChangeState, string | null> = {
  added: "#16a34a",
  changed: "#d97706",
  renamed: "#d97706",
  moved: "#d97706",
  removed: "#dc2626",
  unchanged: null,
};

/** React Flow's closed-arrow marker, spelled out so this module stays free of runtime imports. */
export const ARROW = "arrowclosed";

/** The most characters a label shows; the gap between columns is sized for it. */
export const LABEL_CHARS = 20;

/** How faint an arrow or a box becomes while something else on the map is selected. */
export const FADED = 0.18;

/** Below this zoom a label is under 10px on screen, so none are drawn until one matters. */
export const LABEL_ZOOM = 0.9;

/** While something is selected only the arrows in focus keep their labels. */
export function labelShown(zoom: number, inFocus: boolean, spotlight: boolean): boolean {
  return inFocus || (!spotlight && zoom >= LABEL_ZOOM);
}

/** A "#rrggbb" colour at a share of its strength, for things that have no opacity of their own. */
export function withAlpha(color: string, share: number): string {
  const hex = color.replace("#", "");
  if (hex.length !== 6) return color;
  const part = (at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `rgba(${part(0)}, ${part(2)}, ${part(4)}, ${share})`;
}

/** A route shortened in the middle, keeping its last two segments: "DELETE /api/content/{}" becomes "DELETE …/content/{}". */
export function shortRoute(route: string): string {
  if (route.length <= LABEL_CHARS) return route;
  const head = route.split(" ")[0];
  const segments = route.slice(head.length).split("/").filter(Boolean);
  const shortened = `${head} …/${segments.slice(-2).join("/")}`;
  return shortened.length <= LABEL_CHARS ? shortened : `${route.slice(0, LABEL_CHARS - 1)}…`;
}

/** How much an edge stands for. Several routes are counted; every route is in the inspector. */
export function edgeLabel(e: ViewEdge): string {
  if (e.note) return e.note;
  if (e.routes.length > 0) return e.routeCount > 1 ? `${e.routeCount} routes` : shortRoute(e.routes[0]);
  if (e.dst === FOLD_ID) return `${e.count} service${e.count === 1 ? "" : "s"}`;
  if (e.kind === "deploy") return "deploys to";
  if (e.kind === "external") return e.count > 1 ? `uses ×${e.count}` : "uses";
  return e.count > 1 ? `×${e.count}` : "";
}

export function toFlow(view: View, placed: Layout, opts: FlowOptions): { nodes: Node[]; edges: Edge[]; extent: Rect | null } {
  // A selection is a spotlight: what it is joined to stays, everything else fades.
  const pickedEdge = opts.selectedEdge === null ? null : (view.edges.find((e) => e.id === opts.selectedEdge) ?? null);
  const joined = new Set<string>();
  if (opts.selectedId !== null) joined.add(opts.selectedId);
  for (const e of view.edges) {
    if (opts.selectedId !== null && (e.src === opts.selectedId || e.dst === opts.selectedId)) joined.add(e.src).add(e.dst);
  }
  if (pickedEdge) joined.add(pickedEdge.src).add(pickedEdge.dst);
  const spotlight = opts.selectedId !== null || pickedEdge !== null;

  const nodes: Node[] = [];
  const boxes = new Map<string, Placed>();
  for (const box of view.boxes) {
    const p = placed.boxes.get(box.id);
    if (!p) continue;
    const at = opts.overrides[box.id] ?? p;
    boxes.set(box.id, { ...p, x: at.x, y: at.y });
    nodes.push({
      id: box.id,
      type: "box",
      position: { x: at.x, y: at.y },
      width: p.width,
      height: p.height,
      data: {
        box,
        selected: box.id === opts.selectedId,
        competing: opts.competing,
        away: spotlight && !joined.has(box.id),
      },
    });
  }

  const bounds = placed.boundary;
  if (bounds) {
    nodes.push({
      id: view.focus.id,
      type: "boundary",
      position: { x: bounds.x, y: bounds.y },
      style: { width: bounds.width, height: bounds.height },
      zIndex: -1,
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      data: { title: view.focus.name },
    });
  }

  const routed = routeEdges(view, boxes, bounds);
  const edges: Edge[] = [];
  for (const e of view.edges) {
    const route = routed.get(e.id);
    if (!route) continue;
    const style = EDGE_STYLE[e.kind];
    const color = opts.competing ? (STATE_COLOR[e.state] ?? style.stroke) : style.stroke;
    const removed = opts.competing && e.state === "removed";
    const chosen = e.id === opts.selectedEdge;
    const lit = chosen || (opts.selectedId !== null && (e.src === opts.selectedId || e.dst === opts.selectedId));
    const fade = lit ? 1 : spotlight ? FADED : removed ? 0.55 : 1;
    edges.push({
      id: e.id,
      type: "map",
      source: e.src,
      target: e.dst,
      sourceHandle: e.src === view.focus.id ? "out" : undefined,
      targetHandle: route.targetHandle,
      data: { points: route.points, label: route.label, lit, spotlight },
      label: edgeLabel(e),
      style: {
        stroke: color,
        strokeWidth: chosen ? 3 : lit ? 2 : e.kind === "http" ? 2 : 1.5,
        strokeDasharray: removed ? "4 4" : style.dash,
        opacity: fade,
      },
      // An arrow head does not follow its line's opacity, so it is given the colour with the same share.
      markerEnd: { type: ARROW, color: fade === 1 ? color : withAlpha(color, fade), width: 15, height: 15 },
    });
  }

  // Everything that is drawn: boxes, the boundary and the lanes. Fitting the
  // view to this keeps the lanes on screen.
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const cover = (x: number, y: number, width = 0, height = 0) => {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x + width);
    y2 = Math.max(y2, y + height);
  };
  for (const p of boxes.values()) cover(p.x, p.y, p.width, p.height);
  if (bounds) cover(bounds.x, bounds.y, bounds.width, bounds.height);
  for (const route of routed.values()) for (const p of route.points) cover(p.x, p.y);
  const extent = Number.isFinite(x1) ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
  return { nodes, edges, extent };
}
