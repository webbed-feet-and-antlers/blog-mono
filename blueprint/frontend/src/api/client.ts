// The local Blueprint API (blueprint/src/blueprint/api/main.py).

import type { Diff, Snapshot, SnapshotSummary } from "../model/types.ts";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function detail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === "string") return body.detail;
    if (body.detail !== undefined) return JSON.stringify(body.detail);
  } catch {
    // Not JSON; fall through to the status text.
  }
  return res.statusText || `HTTP ${res.status}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new ApiError(await detail(res), res.status);
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export interface RepoInfo {
  name: string;
  root: string;
  head_ref: string;
  head: string;
  manifest: boolean;
}

export interface Ref {
  name: string;
  sha: string;
  date: string;
}

export interface State {
  last_seen: Record<string, string>;
}

/** Lines of one file of a commit, numbered from 1. */
export interface SourcePage {
  path: string;
  commit: string;
  from: number;
  to: number;
  total: number;
  lines: string[];
}

/** The function or class that starts on a line: its whole docstring, and where it ends. */
export interface SymbolInfo {
  path: string;
  line: number;
  kind: string;
  doc: string;
  end_line: number;
}

const at = (commit: string, what: string, params: Record<string, string | number>): string =>
  `/api/snapshots/${encodeURIComponent(commit)}/${what}?${new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
  )}`;

export const api = {
  repo: () => request<RepoInfo>("/api/repo"),
  refs: (query = "") => request<Ref[]>(`/api/refs?query=${encodeURIComponent(query)}`),
  snapshots: () => request<SnapshotSummary[]>("/api/snapshots"),
  snapshot: (commit: string) => request<Snapshot>(`/api/snapshots/${encodeURIComponent(commit)}`),
  extract: (ref: string) => request<SnapshotSummary>("/api/extract", json({ ref })),
  diff: (base: string, head: string, mergeBase: boolean) =>
    request<Diff>(
      `/api/diff?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}${mergeBase ? "&merge_base=true" : ""}`,
    ),
  state: () => request<State>("/api/state"),
  markSeen: (repo: string, commit: string) =>
    request<State>("/api/state", { ...json({ last_seen: { [repo]: commit } }), method: "PUT" }),
  source: (commit: string, path: string, start = 1, end?: number) =>
    request<SourcePage>(at(commit, "source", end === undefined ? { path, start } : { path, start, end })),
  symbol: (commit: string, path: string, line: number) => request<SymbolInfo>(at(commit, "symbol", { path, line })),
};

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
