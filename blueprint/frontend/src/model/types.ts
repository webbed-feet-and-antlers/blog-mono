// The snapshot and diff shapes, mirroring blueprint/snapshot.py and blueprint/diff.py.

/** The levels of the map are repo › system › container › component; a component opens to its files, a file to its symbols. */
export type Kind = "repo" | "system" | "container" | "component" | "file" | "symbol" | "external" | "actor";

export interface CodeFile {
  path: string;
  /** The box that holds the file: its component, else its container; null when it is in no box. */
  owner: string | null;
  lines: number;
  doc: string;
  /** The packages outside the tree it imports. */
  packages: string[];
}

export interface CodeSymbol {
  /** "<file path>#<name>", the name running through what it is declared in: "Engine.decide". */
  id: string;
  file: string;
  name: string;
  kind: "class" | "method" | "function";
  line: number;
  /** The symbol it is declared inside: a class for a method, the outer function for an inner one. */
  owner: string | null;
  doc: string;
}

export interface CodeLink {
  /** A symbol id, or a file path when the call is made at the top level of a module. */
  src: string;
  /** A symbol id or a file path; when `external`, the name of what is called. */
  dst: string;
  relation: "calls" | "indirect_call" | "inherits" | "extends" | "uses";
  /** Where it happens, in the file of `src`. */
  lines: number[];
  /** An indirect call says how the function is handed over: argument, return, collection. */
  context: string;
  confidence: number;
  external: boolean;
}

export interface CodeFileLink {
  src: string;
  dst: string;
  calls: number;
  imports: number;
}

/** What the files hold, for the two levels under a component. */
export interface CodeGraph {
  files: CodeFile[];
  symbols: CodeSymbol[];
  links: CodeLink[];
  file_links: CodeFileLink[];
}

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
  /** Absent from a map made before the code levels existed. */
  code?: CodeGraph | null;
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
