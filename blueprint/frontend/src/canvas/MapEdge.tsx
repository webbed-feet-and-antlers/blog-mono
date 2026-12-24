import { BaseEdge, EdgeLabelRenderer, useStore, type Edge, type EdgeProps } from "@xyflow/react";

import type { Pt } from "../model/route.ts";
import { roundedPath } from "../model/route.ts";
import { labelShown } from "../model/flow.ts";

export type MapFlowEdge = Edge<{ points: Pt[]; label: Pt; lit: boolean; spotlight: boolean }, "map">;

/**
 * An edge that runs along the points the router gave it. Its label is rendered
 * above every edge, so no later edge is drawn through the text, and only while
 * it can be read or it belongs to what is selected.
 */
export function MapEdge({ id, data, style, markerEnd, label }: EdgeProps<MapFlowEdge>) {
  // Only the zoom, so panning does not redraw every label.
  const zoom = useStore((s) => s.transform[2]);
  if (!data) return null;
  const showLabel = label && labelShown(zoom, data.lit, data.spotlight);
  return (
    <>
      <BaseEdge id={id} path={roundedPath(data.points)} style={style} markerEnd={markerEnd} interactionWidth={6} />
      {showLabel ? (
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
