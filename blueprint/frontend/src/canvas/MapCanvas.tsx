import { Background, Panel, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { useEffect, useMemo, useRef } from "react";

import type { Layout } from "../model/layout.ts";
import { EDGE_STYLE, STATE_COLOR, toFlow, type Position } from "../model/flow.ts";
import type { View } from "../model/view.ts";
import { BoxNode, BoundaryNode, type BoxFlowNode } from "./nodes.tsx";
import { MapEdge } from "./MapEdge.tsx";

export interface CanvasProps {
  view: View;
  placed: Layout;
  competing: boolean;
  selectedId: string | null;
  selectedEdge: string | null;
  overrides: Record<string, Position>;
  onSelect: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  onDrill: (id: string) => void;
  onMove: (id: string, position: Position) => void;
}

// React Flow wants these to be stable between renders.
const nodeTypes = { box: BoxNode, boundary: BoundaryNode };
const edgeTypes = { map: MapEdge };

function Canvas(props: CanvasProps) {
  const { view, placed } = props;
  const { fitBounds } = useReactFlow();
  const flow = useMemo(
    () =>
      toFlow(view, placed, {
        selectedId: props.selectedId,
        selectedEdge: props.selectedEdge,
        competing: props.competing,
        overrides: props.overrides,
      }),
    [view, placed, props.selectedId, props.selectedEdge, props.competing, props.overrides],
  );

  // Frame what is drawn, lanes included, by telling React Flow the extent: left
  // to measure boxes it would cut the lanes off.
  const latest = useRef(flow);
  latest.current = flow;
  const frame = () => {
    if (latest.current.extent) fitBounds(latest.current.extent, { padding: 0.06, duration: 250 });
  };
  const framed = useRef(false);

  // A new view is a new picture. The first framing waits for React Flow to know
  // its own size, or it would be thrown away.
  const viewKey = `${view.focus.id}:${view.boxes.map((b) => b.id).join(",")}`;
  useEffect(() => {
    if (framed.current) frame();
  }, [viewKey, flow.extent, fitBounds]);

  // The canvas changes size when the top bar wraps or the window moves; the
  // picture has to follow, or its edges go off screen.
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (framed.current) frame();
      }, 80);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [fitBounds]);

  return (
    <div className="canvas" ref={wrap}>
      <ReactFlow
      nodes={flow.nodes}
      edges={flow.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      minZoom={0.05}
      maxZoom={1.5}
      onInit={() => {
        frame();
        framed.current = true;
      }}
      nodesConnectable={false}
      deleteKeyCode={null}
      selectNodesOnDrag={false}
      onNodeClick={(_, node) => {
        if (node.type === "box") props.onSelect((node as BoxFlowNode).data.box.id);
      }}
      onNodeDoubleClick={(_, node) => {
        if (node.type !== "box") return;
        const box = (node as BoxFlowNode).data.box;
        if (box.drill) props.onDrill(box.id);
      }}
      onEdgeClick={(_, edge) => {
        props.onSelect(null);
        props.onSelectEdge(edge.id);
      }}
      onPaneClick={() => {
        props.onSelect(null);
        props.onSelectEdge(null);
      }}
      onNodeDragStop={(_, node) => props.onMove(node.id, node.position)}
    >
      <Background gap={24} size={1} color="#d6dae6" />
      <Panel position="top-left" className="legend">
        {(Object.keys(EDGE_STYLE) as (keyof typeof EDGE_STYLE)[]).map((kind) => (
          <span key={kind} className="legend-item">
            <span
              className="legend-line"
              style={{ borderTopColor: EDGE_STYLE[kind].stroke }}
              data-dash={EDGE_STYLE[kind].dash ? "dashed" : undefined}
            />
            {kind}
          </span>
        ))}
        {props.competing && (
          <>
            <span className="legend-sep" />
            {(["added", "changed", "removed"] as const).map((state) => (
              <span key={state} className="legend-item">
                <span className="legend-swatch" style={{ background: STATE_COLOR[state] ?? undefined }} />
                {state}
              </span>
            ))}
          </>
        )}
      </Panel>
    </ReactFlow>
    </div>
  );
}

export function MapCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
