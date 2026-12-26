import { Background, MiniMap, Panel, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { EDGE_STYLE, STATE_COLOR, toFlow, type Position } from "../model/flow.ts";
import { keepCentre, startViewport, type Canvas } from "../model/framing.ts";
import type { Layout } from "../model/layout.ts";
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
  /** Whether the view's services can be folded, whether they are, and how to switch. */
  fold: { available: boolean; on: boolean; onToggle: () => void };
  /** Main lines on: only the arrows between neighbouring columns are drawn; the rest are counted on their boxes. */
  mainLines: boolean;
  /** For the legend: whether the view has arrows that go round the outside, and how to draw them all. */
  arrows: { available: boolean; on: boolean; onToggle: () => void };
  /** The box under the pointer: the arrows counted on it are drawn while it is. */
  hoveredId: string | null;
  onHover: (id: string | null) => void;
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
  const { setViewport, getViewport } = useReactFlow();
  const flow = useMemo(
    () =>
      toFlow(view, placed, {
        selectedId: props.selectedId,
        selectedEdge: props.selectedEdge,
        competing: props.competing,
        overrides: props.overrides,
        mainLines: props.mainLines,
        hoveredId: props.hoveredId,
      }),
    [
      view,
      placed,
      props.selectedId,
      props.selectedEdge,
      props.competing,
      props.overrides,
      props.mainLines,
      props.hoveredId,
    ],
  );

  // Frame what is drawn, lanes included: that is the extent. A map that would
  // have to shrink below the floor to fit opens at the floor instead, and the
  // minimap then shows where the window is on it.
  const latest = useRef(flow);
  latest.current = flow;
  const wrap = useRef<HTMLDivElement>(null);
  const [partial, setPartial] = useState(false);
  // The canvas size the picture was last placed for.
  const placedAt = useRef<Canvas | null>(null);
  const sizeOf = (el: Element): Canvas => {
    const { width, height } = el.getBoundingClientRect();
    return { width, height };
  };
  const frame = () => {
    const extent = latest.current.extent;
    const el = wrap.current;
    if (!extent || !el) return;
    const size = sizeOf(el);
    const start = startViewport(extent, size);
    setPartial(!start.fits);
    placedAt.current = size;
    setViewport({ x: start.x, y: start.y, zoom: start.zoom }, { duration: 250 });
  };
  const framed = useRef(false);

  // A new view is a new picture. The first framing waits for React Flow to know
  // its own size, or it would be thrown away.
  const viewKey = `${view.focus.id}:${view.boxes.map((b) => b.id).join(",")}`;
  useEffect(() => {
    if (framed.current) frame();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- frame reads the canvas size itself
  }, [viewKey, flow.extent, setViewport]);

  // The canvas changes size when the inspector opens, the top bar wraps or the
  // window moves. The picture keeps its zoom and its middle, so selecting a box
  // does not make the map jump; Fit is the way back to all of it.
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const before = placedAt.current;
        if (!framed.current || !before) return;
        const after = sizeOf(el);
        if (after.width === before.width && after.height === before.height) return;
        placedAt.current = after;
        setViewport(keepCentre(getViewport(), before, after), { duration: 120 });
      }, 80);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [setViewport, getViewport]);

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
      onNodeMouseEnter={(_, node) => {
        if (node.type === "box") props.onHover((node as BoxFlowNode).data.box.id);
      }}
      onNodeMouseLeave={() => props.onHover(null)}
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
      <Panel position="top-right">
        <button type="button" className="btn" onClick={frame} title="Show the whole map, or as much of it as stays readable">
          Fit
        </button>
      </Panel>
      {partial && (
        <MiniMap
          pannable
          zoomable
          position="bottom-right"
          ariaLabel="The whole map, with the part on screen marked"
          nodeColor={(node) =>
            node.type === "boundary" ? "#e4e7ff" : (node as BoxFlowNode).data.box.role === "own" ? "#b9c2f7" : "#e1e4ec"
          }
          nodeStrokeColor={(node) => (node.type === "boundary" ? "#b9c0f5" : "#ffffff")}
          maskColor="rgba(245, 246, 250, 0.72)"
          style={{ width: 168, height: 108 }}
        />
      )}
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
        {props.fold.available && (
          <>
            <span className="legend-sep" />
            <button
              type="button"
              className="legend-toggle"
              aria-pressed={props.fold.on}
              title={props.fold.on ? "One box for every service this view uses" : "Each service in a box of its own"}
              onClick={props.fold.onToggle}
            >
            Services: {props.fold.on ? "folded" : "one by one"}
          </button>
        </>
      )}
      {props.arrows.available && (
        <>
          <span className="legend-sep" />
          <button
            type="button"
            className="legend-toggle"
            aria-pressed={props.arrows.on}
            title={
              props.arrows.on
                ? "Only the arrows between neighbouring columns; the rest are counted on the boxes until you hover"
                : "Every arrow, each detour in a lane of its own"
            }
            onClick={props.arrows.onToggle}
          >
            Arrows: {props.arrows.on ? "main" : "all"}
          </button>
        </>
      )}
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
