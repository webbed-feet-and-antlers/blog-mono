import { useState } from "react";

import type { Ref, RepoInfo } from "../api/client.ts";
import { ago, refLabel, shortSha } from "../model/format.ts";
import type { SnapshotSummary } from "../model/types.ts";

export type BaseChoice = { kind: "last_seen" } | { kind: "merge-base" } | { kind: "ref"; ref: string };

interface TopBarProps {
  repo: RepoInfo | null;
  snapshots: SnapshotSummary[];
  headCommit: string | null;
  headRef: string | null;
  refs: Ref[];
  lastSeen: string | null;
  base: BaseChoice | null;
  busy: string | null;
  onPickSnapshot: (commit: string) => void;
  onExtract: (ref: string) => void;
  onBase: (base: BaseChoice | null) => void;
  onMarkSeen: () => void;
}

export function TopBar(props: TopBarProps) {
  const [refInput, setRefInput] = useState("");
  const [compareRef, setCompareRef] = useState("");
  const snapshots = [...props.snapshots].sort((a, b) => b.generated_at.localeCompare(a.generated_at));
  const pressed = (kind: BaseChoice["kind"]) => props.base?.kind === kind;
  // A map made straight from a commit has no name beyond its sha; say it once.
  const named = (ref: string, commit: string) => {
    const name = refLabel(ref);
    const sha = shortSha(commit);
    return name.toLowerCase() === sha.toLowerCase() ? sha : `${name} ${sha}`;
  };
  const headLabel = props.headCommit && props.headRef ? named(props.headRef, props.headCommit) : null;

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" />
        Blueprint
        {props.repo && <span className="brand-repo">{props.repo.name}</span>}
      </div>

      <div className="group">
        <label className="group-label" htmlFor="snapshot">
          Map
        </label>
        <select
          id="snapshot"
          className="control"
          value={props.headCommit ?? ""}
          onChange={(e) => props.onPickSnapshot(e.target.value)}
          disabled={snapshots.length === 0}
        >
          {snapshots.length === 0 && <option value="">no maps yet</option>}
          {snapshots.map((s) => (
            <option key={s.commit} value={s.commit}>
              {named(s.ref, s.commit)} · {ago(s.generated_at)}
            </option>
          ))}
        </select>
        <input
          id="bp-refs"
          className="control control-ref"
          list="bp-ref-list"
          placeholder="ref or sha"
          value={refInput}
          onChange={(e) => setRefInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && refInput.trim()) props.onExtract(refInput.trim());
          }}
        />
        <datalist id="bp-ref-list">
          {props.refs.map((r) => (
            <option key={r.name} value={r.name}>
              {shortSha(r.sha)} · {ago(r.date)}
            </option>
          ))}
        </datalist>
        <button className="btn btn-primary" disabled={!refInput.trim() || props.busy !== null} onClick={() => props.onExtract(refInput.trim())}>
          Extract
        </button>
      </div>

      <div className="group">
        <span className="group-label">Compare</span>
        <div className="segmented">
          <button
            type="button"
            aria-pressed={pressed("last_seen")}
            disabled={!props.lastSeen || !props.headCommit}
            title={props.lastSeen ? `Since ${shortSha(props.lastSeen)}` : "Mark a map as seen first"}
            onClick={() => props.onBase({ kind: "last_seen" })}
          >
            Since last seen
          </button>
          <button
            type="button"
            aria-pressed={pressed("merge-base")}
            disabled={!props.headCommit}
            title="What this map adds on top of main"
            onClick={() => props.onBase({ kind: "merge-base" })}
          >
            Merge-base with main
          </button>
          <button
            type="button"
            aria-pressed={pressed("ref")}
            disabled={!props.headCommit}
            title="Compare with any ref"
            onClick={() => props.onBase({ kind: "ref", ref: compareRef.trim() })}
          >
            Another ref
          </button>
        </div>
        {pressed("ref") && (
          <input
            className="control control-ref"
            list="bp-ref-list"
            placeholder="base ref"
            value={compareRef}
            onChange={(e) => setCompareRef(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && compareRef.trim()) props.onBase({ kind: "ref", ref: compareRef.trim() });
            }}
          />
        )}
        {props.base && (
          <button type="button" className="btn" onClick={() => props.onBase(null)}>
            Clear
          </button>
        )}
      </div>

      <div className="group group-end">
        {headLabel && (
          <button type="button" className="btn" disabled={props.busy !== null} onClick={props.onMarkSeen}>
            Mark {headLabel} as seen
          </button>
        )}
      </div>
    </header>
  );
}
