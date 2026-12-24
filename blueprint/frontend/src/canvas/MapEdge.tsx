import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from "@xyflow/react";

import type { Pt } from "../model/route.ts";
import { roundedPath } from "../model/route.ts";

export type MapFlowEdge = Edge<{ points: Pt[]; label: Pt }, "map">;

/**
 * An edge that runs along the points the router gave it. Its label is rendered
 * above every edge, so no later edge is drawn through the text.
 */
export function MapEdge({ id, data, style, markerEnd, label }: EdgeProps<MapFlowEdge>) {
  if (!data) return null;
  return (
    <>
      <BaseEdge id={id} path={roundedPath(data.points)} style={style} markerEnd={markerEnd} interactionWidth={6} />
      {label ? (
        <EdgeLabelRenderer>
          <div
            className="edge-label"
            style={{ transform: `translate(-50%, -50%) translate(${data.label.x}px, ${data.label.y}px)` }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
