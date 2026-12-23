import type { ViewBox, ViewEdge } from "../model/view.ts";

export interface InspectorProps {
  box: ViewBox | null;
  edge: ViewEdge | null;
  /** Offered on a fold: open it back into one box per service. */
  onUnfold?: () => void;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Delta({ box }: { box: ViewBox }) {
  if (!box.changes) return null;
  return (
    <div className="deltas">
      <span className="delta delta-added">+{box.changes.added} added</span>
      <span className="delta delta-changed">~{box.changes.changed} changed</span>
      <span className="delta delta-removed">−{box.changes.removed} removed</span>
    </div>
  );
}

function BoxInspector({ box }: { box: ViewBox }) {
  const n = box.node;
  const fit = typeof n.fit === "number" ? `${Math.round(n.fit * 100)}%` : null;
  const platform = n.attrs.platform;
  const attrs = Object.entries(n.attrs).filter(
    ([, value]) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0),
  );

  return (
    <>
      <h2 className="inspector-title">{n.name}</h2>
      <div className="chips">
        <span className="chip chip-primary">{n.kind}</span>
        <span className="chip" title="declared: changed in the manifest, by a pin or a name · extracted: read from code · auto: derived">
          {n.source}
        </span>
        {n.tech && <span className="chip">{n.tech}</span>}
        {typeof platform === "string" && platform && <span className="chip">{platform}</span>}
        {fit && (
          <span className="chip" title="Share of these files' dependencies that stay inside the box">
            deps inside {fit}
          </span>
        )}
      </div>
      {box.state !== "unchanged" && (
        <p className={`state-line state-text-${box.state}`}>This box is {box.state} in the comparison.</p>
      )}
      <Delta box={box} />

      {n.badges.length > 0 && (
        <Section title="Community notes">
          <ul className="list">
            {n.badges.map((badge) => (
              <li key={`${badge.kind}-${badge.text}`}>{badge.text}</li>
            ))}
          </ul>
        </Section>
      )}
      {n.routes_exposed.length > 0 && (
        <Section title={`Routes exposed (${n.routes_exposed.length})`}>
          <ul className="list">
            {n.routes_exposed.map((route) => (
              <li key={route} className="mono">
                {route}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {n.routes_called.length > 0 && (
        <Section title={`Routes called (${n.routes_called.length})`}>
          <ul className="list">
            {n.routes_called.map((route) => (
              <li key={route} className="mono">
                {route}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {n.evidence.length > 0 && (
        <Section title="Evidence">
          <ul className="list list-wrap">
            {n.evidence.map((ev, i) => (
              <li key={`${ev.file}-${ev.line}-${i}`}>
                <span className="mono">
                  {ev.file}
                  {ev.line ? `:${ev.line}` : ""}
                </span>
                {ev.note && <span className="muted"> — {ev.note}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {n.files.length > 0 && (
        <Section title={`Files (${n.file_count})`}>
          <ul className="list">
            {n.files.slice(0, 60).map((file) => (
              <li key={file} className="mono" title={file}>
                {file}
              </li>
            ))}
            {n.files.length > 60 && <li className="muted">… and {n.files.length - 60} more</li>}
          </ul>
        </Section>
      )}
      {attrs.length > 0 && (
        <Section title="Details">
          <dl className="details">
            {attrs.map(([key, value]) => (
              <div key={key} className="details-row">
                <dt>{key}</dt>
                <dd>{Array.isArray(value) ? value.join(", ") : String(value)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      <div className="id-line mono">{n.id}</div>
    </>
  );
}

/** The fold: one box standing for every service the view uses. */
function FoldInspector({ box, onUnfold }: { box: ViewBox; onUnfold?: () => void }) {
  const folds = box.folds ?? [];
  return (
    <>
      <h2 className="inspector-title">{box.node.name}</h2>
      <div className="chips">
        <span className="chip chip-primary">services</span>
        <span className="chip" title="Several services in one box, so the map stays readable">
          folded
        </span>
      </div>
      {box.state !== "unchanged" && (
        <p className={`state-line state-text-${box.state}`}>A change among these services is {box.state} in the comparison.</p>
      )}
      <Delta box={box} />
      {onUnfold && (
        <p>
          <button type="button" className="btn" onClick={onUnfold}>
            Show each service
          </button>
        </p>
      )}
      <Section title={`Services (${folds.length})`}>
        <ul className="list list-wrap">
          {folds.map(({ box: service, usedBy }) => (
            <li key={service.id}>
              <span className={service.state === "unchanged" ? undefined : `state-text-${service.state}`}>{service.node.name}</span>
              <span className="muted"> — used by {usedBy.join(", ")}</span>
            </li>
          ))}
        </ul>
      </Section>
      <div className="id-line mono">{box.id}</div>
    </>
  );
}

function EdgeInspector({ edge }: { edge: ViewEdge }) {
  const links = `${edge.count} call${edge.count === 1 ? "" : "s"}`;
  const title =
    edge.kind === "http" && edge.routeCount > 0
      ? `${edge.routeCount} route${edge.routeCount === 1 ? "" : "s"} · ${links}`
      : `${edge.kind} · ${links}`;
  return (
    <>
      <h2 className="inspector-title">{title}</h2>
      <div className="chips">
        <span className="chip chip-primary">{edge.kind}</span>
        {edge.state !== "unchanged" && <span className="chip">{edge.state}</span>}
      </div>
      {edge.routes.length > 0 && (
        <Section title={`Routes (${edge.routeCount})`}>
          <ul className="list">
            {edge.routes.map((route) => (
              <li key={route} className="mono">
                {route}
              </li>
            ))}
            {edge.routeCount > edge.routes.length && <li className="muted">… and {edge.routeCount - edge.routes.length} more</li>}
          </ul>
        </Section>
      )}
      <Section title="Evidence">
        <ul className="list list-wrap">
          {edge.evidence.map((ev, i) => (
            <li key={`${ev.file}-${ev.line}-${i}`}>
              <span className="mono">
                {ev.file}
                {ev.line ? `:${ev.line}` : ""}
              </span>
              {ev.note && <span className="muted"> — {ev.note}</span>}
            </li>
          ))}
          {edge.evidence.length === 0 && <li className="muted">No file evidence recorded.</li>}
        </ul>
      </Section>
      <div className="id-line mono">
        {edge.src} → {edge.dst}
      </div>
    </>
  );
}

export function Inspector({ box, edge, onUnfold }: InspectorProps) {
  if (edge) {
    return (
      <div className="panel-body">
        <EdgeInspector edge={edge} />
      </div>
    );
  }
  if (!box) {
    return <div className="empty">Select a box or an arrow to see where it comes from.</div>;
  }
  return (
    <div className="panel-body">
      {box.folds ? <FoldInspector box={box} onUnfold={onUnfold} /> : <BoxInspector box={box} />}
    </div>
  );
}
