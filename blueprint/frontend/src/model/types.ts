// The snapshot and diff shapes, mirroring blueprint/snapshot.py and blueprint/diff.py.

export type Kind = "repo" | "system" | "container" | "component" | "external" | "actor";

export interface Evidence {
  file: string;
  line?: number | null;
  note?: string;
}

export interface Badge {
  kind: string;
  text: string;
}

export interface Node {
  id: string;
  parent: string | null;
  kind: Kind;
  name: string;
  tech?: string | null;
  source: "declared" | "extracted" | "auto";
  files: string[];
  file_count: number;
  fit?: number | null;
  badges: Badge[];
  routes_exposed: string[];
  routes_called: string[];
  evidence: Evidence[];
  attrs: Record<string, unknown>;
}

export interface Edge {
  id: string;
  src: string;
  dst: string;
  kind: "code" | "http" | "external" | "deploy";
  type: "call" | "rw" | "event" | "deploy";
  count: number;
  weight: number;
  routes: string[];
  evidence: Evidence[];
}

export interface UnitCoverage {
  code_files: number;
  tests: number;
  unparsed: number;
  components: number;
}

export interface Snapshot {
  schema_version: number;
  repo: string;
  ref: string;
  commit: string;
  generated_at: string;
  tool: Record<string, string>;
  params: Record<string, unknown>;
  root: string;
  nodes: Node[];
  edges: Edge[];
  coverage: {
    code_files: number;
    tests: number;
    assigned: number;
    unparsed: string[];
    units: Record<string, UnitCoverage>;
  };
  unassigned: Record<string, string[]>;
  gaps: { adapter: string; reason: string; files: string[] }[];
}

export type ChangeState = "added" | "removed" | "renamed" | "moved" | "changed" | "unchanged";

export interface Change {
  id: string;
  state: ChangeState;
  old_id?: string | null;
  detail?: string;
}

export interface Diff {
  base_commit: string;
  head_commit: string;
  base_ref: string;
  head_ref: string;
  nodes: Record<string, Change>;
  edges: Record<string, Change>;
  code_only: { component: string; files: [string, string][] }[];
  summary: Record<string, number>;
}

export interface SnapshotSummary {
  commit: string;
  ref: string;
  repo: string;
  generated_at: string;
  counts: Partial<Record<Kind, number>>;
  edges: number;
  coverage: { code_files: number; tests: number; assigned: number; unparsed: number; unassigned: number };
  gaps: { adapter: string; reason: string; files: string[] }[];
}
