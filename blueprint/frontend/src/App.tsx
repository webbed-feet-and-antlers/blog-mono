import { useCallback, useEffect, useMemo, useState } from "react";

import { api, messageOf, type Ref, type RepoInfo } from "./api/client.ts";
import { MapCanvas } from "./canvas/MapCanvas.tsx";
import { TopBar, type BaseChoice } from "./components/TopBar.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { ComparePanel, CoveragePanel } from "./components/Panels.tsx";
import type { Position } from "./model/flow.ts";
import { layout } from "./model/layout.ts";
import type { Diff, Snapshot, SnapshotSummary } from "./model/types.ts";
import { buildView, hideUnchanged } from "./model/view.ts";

type Tab = "box" | "changes" | "coverage";

export default function App() {
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [refs, setRefs] = useState<Ref[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [lastSeen, setLastSeen] = useState<string | null>(null);

  const [headCommit, setHeadCommit] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  const [base, setBase] = useState<BaseChoice | null>(null);
  const [diff, setDiff] = useState<Diff | null>(null);
  const [baseSnapshot, setBaseSnapshot] = useState<Snapshot | null>(null);
  const [comparing, setComparing] = useState(false);
  const [hideUnchangedOn, setHideUnchangedOn] = useState(false);

  const [focusId, setFocusId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Position>>({});
  const [tab, setTab] = useState<Tab>("box");

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // What exists already: the repo, stored maps, refs, and what was last seen.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [info, stored, allRefs, state] = await Promise.all([api.repo(), api.snapshots(), api.refs(), api.state()]);
        if (cancelled) return;
        setRepo(info);
        setSnapshots(stored);
        setRefs(allRefs);
        setLastSeen(state.last_seen[info.name] ?? null);
        // Open the map of what is checked out; otherwise the newest one.
        const newest = [...stored].sort((a, b) => b.generated_at.localeCompare(a.generated_at));
        const current = newest.find((s) => s.commit === info.head) ?? newest.find((s) => s.ref === info.head_ref) ?? newest[0];
        setHeadCommit((previous) => previous ?? current?.commit ?? null);
      } catch (e) {
        if (!cancelled) setError(`Cannot reach the Blueprint API on port 8001 — ${messageOf(e)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The map on screen follows the chosen snapshot.
  useEffect(() => {
    if (!headCommit) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    api
      .snapshot(headCommit)
      .then((loaded) => {
        if (cancelled) return;
        setSnapshot(loaded);
        setFocusId(loaded.root);
        setSelectedId(null);
        setSelectedEdge(null);
        setOverrides({});
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(messageOf(e));
      });
    return () => {
      cancelled = true;
    };
  }, [headCommit]);

  // A comparison is asked for by name and resolved by the API.
  useEffect(() => {
    if (!headCommit || !base) {
      setDiff(null);
      setBaseSnapshot(null);
      setComparing(false);
      return;
    }
    let cancelled = false;
    const baseRef = base.kind === "last_seen" ? "last_seen" : base.kind === "merge-base" ? "main" : base.ref;
    setComparing(true);
    setBusy("Comparing…");
    (async () => {
      try {
        const result = await api.diff(baseRef, headCommit, base.kind === "merge-base");
        const from = await api.snapshot(result.base_commit);
        if (cancelled) return;
        setDiff(result);
        setBaseSnapshot(from);
      } catch (e) {
        if (cancelled) return;
        setDiff(null);
        setBaseSnapshot(null);
        setError(messageOf(e));
      } finally {
        if (!cancelled) {
          setBusy(null);
          setTab("changes");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [headCommit, base]);

  const extract = async (ref: string) => {
    setBusy(`Mapping ${ref}…`);
    setError(null);
    try {
      const summary = await api.extract(ref);
      const [stored, allRefs] = await Promise.all([api.snapshots(), api.refs()]);
      setSnapshots(stored);
      setRefs(allRefs);
      setHeadCommit(summary.commit);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };

  const markSeen = async () => {
    if (!repo || !snapshot) return;
    try {
      await api.markSeen(repo.name, snapshot.commit);
      setLastSeen(snapshot.commit);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const fullView = useMemo(
    () => (snapshot ? buildView(snapshot, focusId, diff, baseSnapshot) : null),
    [snapshot, focusId, diff, baseSnapshot],
  );
  const view = useMemo(
    () => (fullView && diff && hideUnchangedOn ? hideUnchanged(fullView) : fullView),
    [fullView, diff, hideUnchangedOn],
  );
  const placed = useMemo(() => (view ? layout(view) : null), [view]);
  const box = view?.boxes.find((b) => b.id === selectedId) ?? null;
  const edge = view?.edges.find((e) => e.id === selectedEdge) ?? null;

  const drill = useCallback((id: string) => {
    setFocusId(id);
    setSelectedId(null);
    setSelectedEdge(null);
  }, []);
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      setSelectedEdge(null);
      setTab("box");
    }
  }, []);
  const selectEdge = useCallback((id: string | null) => {
    setSelectedEdge(id);
    if (id) {
      setSelectedId(null);
      setTab("box");
    }
  }, []);
  const move = useCallback((id: string, position: Position) => {
    setOverrides((previous) => ({ ...previous, [id]: position }));
  }, []);

  return (
    <div className="app">
      <TopBar
        repo={repo}
        snapshots={snapshots}
        headCommit={headCommit}
        headRef={snapshot?.ref ?? null}
        refs={refs}
        lastSeen={lastSeen}
        base={base}
        busy={busy}
        onPickSnapshot={setHeadCommit}
        onExtract={extract}
        onBase={setBase}
        onMarkSeen={markSeen}
      />

      {error && (
        <div className="banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      {busy && (
        <div className="banner banner-busy" role="status">
          {busy}
        </div>
      )}

      <div className="main">
        <section className="stage">
          {view && (
            <nav className="crumbs" aria-label="Map level">
              {view.crumbs.map((crumb, i) => (
                <span key={crumb.id} className="crumb">
                  {i > 0 && <span className="crumb-sep">›</span>}
                  <button
                    type="button"
                    className={i === view.crumbs.length - 1 ? "current" : undefined}
                    onClick={() => drill(crumb.id)}
                    title={crumb.kind}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
              <span className="crumb-hint">Double-click a box with › to open it</span>
            </nav>
          )}
          <div className="canvas-wrap">
            {snapshot && view && placed ? (
              <MapCanvas
                view={view}
                placed={placed}
                competing={comparing && diff !== null}
                selectedId={selectedId}
                selectedEdge={selectedEdge}
                overrides={overrides}
                onSelect={select}
                onSelectEdge={selectEdge}
                onDrill={drill}
                onMove={move}
              />
            ) : (
              <div className="empty">
                <h2>No map yet</h2>
                <p>Type a ref such as <span className="mono">main</span> above and press Extract.</p>
              </div>
            )}
          </div>
        </section>

        <aside className="sidebar">
          <div className="tabs" role="tablist">
            {(
              [
                ["box", "Box"],
                ["changes", "Changes"],
                ["coverage", "Coverage"],
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={tab === id ? "active" : undefined}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="panel" role="tabpanel">
            {tab === "box" && <Inspector box={box} edge={edge} />}
            {tab === "changes" &&
              (diff ? (
                <ComparePanel diff={diff} baseSnapshot={baseSnapshot} hideUnchanged={hideUnchangedOn} onHideUnchanged={setHideUnchangedOn} />
              ) : (
                <div className="empty">Pick a comparison above to see what changed.</div>
              ))}
            {tab === "coverage" &&
              (snapshot ? <CoveragePanel snapshot={snapshot} /> : <div className="empty">Extract a map first.</div>)}
          </div>
        </aside>
      </div>
    </div>
  );
}
