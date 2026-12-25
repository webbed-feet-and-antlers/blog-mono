import { useCallback, useEffect, useMemo, useState } from "react";

import { api, messageOf, type Ref, type RepoInfo } from "./api/client.ts";
import { MapCanvas } from "./canvas/MapCanvas.tsx";
import { TopBar, type BaseChoice } from "./components/TopBar.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { ComparePanel, CoveragePanel } from "./components/Panels.tsx";
import { detourCount, type Position } from "./model/flow.ts";
import { codeView, opensTo } from "./model/code.ts";
import { layout } from "./model/layout.ts";
import type { Diff, Snapshot, SnapshotSummary } from "./model/types.ts";
import { buildView, foldServices, hideUnchanged } from "./model/view.ts";

type Tab = "box" | "changes" | "coverage";

/** The side panel: closed, so the map has the whole window, or showing one tab. */
type Panel = "closed" | Tab;

const TABS: [Tab, string][] = [
  ["box", "Box"],
  ["changes", "Changes"],
  ["coverage", "Coverage"],
];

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
  const [panel, setPanel] = useState<Panel>("closed");
  // Services are folded into one box per view until the reader asks otherwise.
  const [foldOn, setFoldOn] = useState(true);
  // Main lines: an arrow that goes round the outside is counted on its boxes until a box is hovered or picked.
  const [mainLinesOn, setMainLinesOn] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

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
        setHoveredId(null);
        setOverrides({});
        setPanel("closed");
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
          setPanel("changes");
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

  // Under a component the view is its files, under a file what it declares;
  // everywhere else it is the map's own view of the level.
  const fullView = useMemo(
    () => (snapshot ? (codeView(snapshot, focusId) ?? buildView(snapshot, focusId, diff, baseSnapshot)) : null),
    [snapshot, focusId, diff, baseSnapshot],
  );
  const view = useMemo(() => {
    if (!fullView) return null;
    const shown = foldOn ? foldServices(fullView) : fullView;
    // A comparison does not reach the levels under a component: nothing there is marked as changed.
    return diff && hideUnchangedOn && !fullView.code ? hideUnchanged(shown) : shown;
  }, [fullView, diff, hideUnchangedOn, foldOn]);
  const placed = useMemo(() => (view ? layout(view) : null), [view]);
  const box = view?.boxes.find((b) => b.id === selectedId) ?? null;
  const edge = view?.edges.find((e) => e.id === selectedEdge) ?? null;
  // Whether there is anything to fold comes from the unfolded view.
  const foldable = useMemo(() => (fullView ? foldServices(fullView) !== fullView : false), [fullView]);
  // How many arrows of this view go round the outside: the ones main lines counts.
  const long = useMemo(() => (view && placed ? detourCount(view, placed) : 0), [view, placed]);

  // Opening a level, or clicking the empty canvas, closes the panel: the map
  // has the window again. Picking a box or an arrow opens it on that.
  const drill = useCallback((id: string) => {
    setFocusId(id);
    setSelectedId(null);
    setSelectedEdge(null);
    setHoveredId(null);
    setPanel("closed");
  }, []);
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      setSelectedEdge(null);
      setPanel("box");
    } else {
      setPanel("closed");
    }
  }, []);
  const selectEdge = useCallback((id: string | null) => {
    setSelectedEdge(id);
    if (id) {
      setSelectedId(null);
      setPanel("box");
    } else {
      setPanel("closed");
    }
  }, []);
  const closePanel = useCallback(() => {
    setSelectedId(null);
    setSelectedEdge(null);
    setPanel("closed");
  }, []);
  // From the inspector: open a level and, when a symbol is named, pick it there.
  // A file with nothing declared in it opens where it is held instead.
  const open = useCallback(
    (id: string, select?: string) => {
      const file = snapshot?.code?.files.find((f) => f.path === id);
      const target = file && !opensTo(snapshot as Snapshot, id) ? (file.owner ?? id) : id;
      setFocusId(target);
      setSelectedEdge(null);
      setSelectedId(select ?? null);
      setPanel(select ? "box" : "closed");
    },
    [snapshot],
  );
  // Folding is a new picture: whatever was selected may no longer be on it.
  const toggleFold = useCallback(() => {
    setFoldOn((on) => !on);
    closePanel();
  }, [closePanel]);
  const move = useCallback((id: string, position: Position) => {
    setOverrides((previous) => ({ ...previous, [id]: position }));
  }, []);
  const toggleArrows = useCallback(() => setMainLinesOn((on) => !on), []);

  // The line above the map says how to go deeper from where it is, and where the rest of the arrows are.
  const levelHint =
    view?.code === "symbols"
      ? "Arrows follow calls written as a plain name or self.x(); calls through a variable are not shown yet"
      : view?.code === "files"
        ? "Double-click a file to see its functions"
        : "Double-click a box with › to open it";
  const notes = [levelHint];
  if (view?.code && comparing) notes.push("comparing does not reach this level yet");
  if (mainLinesOn && long > 0) notes.push("arrows that go round the outside are counted on the boxes (→ 9 · ← 21); hover a box to draw them");
  const hint = notes.join(" · ");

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

      <div className={`main${panel === "closed" ? "" : " panel-open"}`}>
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
              <span className="crumb-hint">{hint}</span>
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
                fold={{ available: foldable, on: foldOn, onToggle: toggleFold }}
                mainLines={mainLinesOn}
                arrows={{ available: long > 0, on: mainLinesOn, onToggle: toggleArrows }}
                hoveredId={hoveredId}
                onHover={setHoveredId}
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

        {panel === "closed" ? (
          <aside className="rail">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" className="rail-button" onClick={() => setPanel(id)}>
                {label}
              </button>
            ))}
          </aside>
        ) : (
          <aside className="sidebar">
            <div className="tabs" role="tablist">
              {TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={panel === id}
                  onClick={() => setPanel(id)}
                  className={panel === id ? "active" : undefined}
                >
                  {label}
                </button>
              ))}
              <button type="button" className="tabs-close" aria-label="Close the panel" title="Close" onClick={closePanel}>
                ×
              </button>
            </div>
            <div className="panel" role="tabpanel">
              {panel === "box" && (
                <Inspector
                  box={box}
                  edge={edge}
                  code={snapshot?.code}
                  onOpen={open}
                  where={repo && snapshot ? { commit: snapshot.commit, root: repo.root } : null}
                  onUnfold={foldOn ? toggleFold : undefined}
                />
              )}
              {panel === "changes" &&
                (diff ? (
                  <ComparePanel diff={diff} baseSnapshot={baseSnapshot} hideUnchanged={hideUnchangedOn} onHideUnchanged={setHideUnchangedOn} />
                ) : (
                  <div className="empty">Pick a comparison above to see what changed.</div>
                ))}
              {panel === "coverage" &&
                (snapshot ? <CoveragePanel snapshot={snapshot} /> : <div className="empty">Extract a map first.</div>)}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
