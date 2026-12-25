import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

import { fileAttrs, fileSubtitle, symbolAttrs, symbolSubtitle } from "../model/code.ts";
import type { Counted } from "../model/flow.ts";
import { plural } from "../model/format.ts";
import { serviceLine, type ViewBox } from "../model/view.ts";

export type BoxFlowNode = Node<{ box: ViewBox; selected: boolean; competing: boolean; away: boolean; counted?: Counted }, "box">;
export type BoundaryFlowNode = Node<{ title: string }, "boundary">;

function subtitle(box: ViewBox): string {
  if (box.folds) return serviceLine(box.folds);
  const n = box.node;
  // The name says "decide"; the line under it says whose it is: "in RecommendationEngine".
  if (n.kind === "file") return fileSubtitle(fileAttrs(n));
  if (n.kind === "symbol") return symbolSubtitle(symbolAttrs(n));
  const parts: string[] = [];
  // A component owns files; the levels above it own boxes.
  if (n.kind === "component") parts.push(`${n.file_count} ${n.file_count === 1 ? "file" : "files"}`);
  else if (box.children > 0) parts.push(`${box.children} ${box.children === 1 ? "part" : "parts"}`);
  if (n.tech) parts.push(n.tech);
  const platform = n.attrs.platform;
  if (typeof platform === "string" && platform) parts.push(platform);
  return parts.join(" · ");
}

/** What the name of a box spells out in full when the mouse rests on it. */
function fullTitle(box: ViewBox): string {
  if (box.folds) return `${box.node.name}: ${box.folds.map((f) => f.box.node.name).join(", ")}`;
  if (box.node.kind === "file") {
    const file = fileAttrs(box.node);
    return `${file.path} — ${plural(file.lines, "line")}`;
  }
  if (box.node.kind === "symbol") return `${symbolAttrs(box.node).full} — ${box.node.id.split("#")[0]}`;
  return box.node.name;
}

// Handles: "in" on the left, "in-r" on the right for edges that come back,
// "out" on the right. The router picks which one an edge enters by.
export function BoxNode({ data }: NodeProps<BoxFlowNode>) {
  const { box, selected, competing, away } = data;
  const state = competing ? box.state : "unchanged";
  const sub = subtitle(box);
  return (
    <div
      className={`box role-${box.role} state-${state}${selected ? " is-selected" : ""}${away ? " is-away" : ""}${box.folds ? " is-fold" : ""}`}
      data-kind={box.node.kind}
    >
      <Handle type="target" position={Position.Left} id="in" className="handle" />
      <Handle type="target" position={Position.Right} id="in-r" className="handle handle-quiet" />
      <div className="box-name" title={fullTitle(box)}>
        {box.node.name}
        {box.drill && (
          <span className="box-chevron" title="Double-click to open">
            ›
          </span>
        )}
      </div>
      {sub && <div className="box-sub">{sub}</div>}
      {data.counted && data.counted.out > 0 && (
        <span className="box-count box-count-out" title={`${data.counted.out} more ${data.counted.out === 1 ? "arrow leaves" : "arrows leave"} this box; hover or pick the box to draw ${data.counted.out === 1 ? "it" : "them"}`}>
          → {data.counted.out}
        </span>
      )}
      {data.counted && data.counted.in > 0 && (
        <span className="box-count box-count-in" title={`${data.counted.in} more ${data.counted.in === 1 ? "arrow enters" : "arrows enter"} this box; hover or pick the box to draw ${data.counted.in === 1 ? "it" : "them"}`}>
          ← {data.counted.in}
        </span>
      )}
      {box.changes && (
        <div className="box-changes">
          <span className="delta delta-added">+{box.changes.added}</span>
          <span className="delta delta-changed">~{box.changes.changed}</span>
          <span className="delta delta-removed">−{box.changes.removed}</span>
          <span className="delta-note">inside</span>
        </div>
      )}
      {box.node.badges.length > 0 && (
        <div className="box-badges">
          {box.node.badges.slice(0, 2).map((badge) => (
            <span key={badge.kind} className={`badge badge-${badge.kind}`} title={badge.text}>
              {badge.text}
            </span>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="handle" />
    </div>
  );
}

/** The focus itself: a dashed box around its children, not something you can pick. */
export function BoundaryNode({ data }: NodeProps<BoundaryFlowNode>) {
  return (
    <div className="boundary">
      <Handle type="target" position={Position.Left} id="in" className="boundary-handle" />
      <Handle type="target" position={Position.Right} id="in-r" className="boundary-handle" />
      <div className="boundary-title">{data.title}</div>
      <Handle type="source" position={Position.Right} id="out" className="boundary-handle" />
    </div>
  );
}
