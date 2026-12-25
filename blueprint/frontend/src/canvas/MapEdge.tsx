import { BaseEdge, EdgeLabelRenderer, useStore, type Edge, type EdgeProps } from "@xyflow/react";

import type { Pt } from "../model/route.ts";
import { labelShown } from "../model/flow.ts";

export type MapFlowEdge = Edge<
  { points: Pt[]; curve: string; label: Pt; lit: boolean; spotlight: boolean; revealed?: boolean; over?: boolean },
  "map"
>;

/**
 * An edge that runs along the path the router gave it: a detour round the outside,
 * or, for an arrow that was asked for, a curve beneath the boxes. Its label is
 * rendered above every edge, so no later edge is drawn through the text, and only
 * while it can be read or it belongs to what is selected.
 */
export function MapEdge({ id, data, style, markerEnd, label }: EdgeProps<MapFlowEdge>) {
  // Only the zoom, so panning does not redraw every label.
  const zoom = useStore((s) => s.transform[2]);
  if (!data) return null;
  const showLabel = label && labelShown(zoom, data.lit, data.spotlight);
  return (
    <>
      <BaseEdge id={id} path={data.curve} style={style} markerEnd={markerEnd} interactionWidth={data.revealed ? 16 : 6} />
      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            className={`edge-label${data.over ? " edge-label-over" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${data.label.x}px, ${data.label.y}px)` }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
