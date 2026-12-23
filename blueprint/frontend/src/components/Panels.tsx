import { ago, refLabel } from "../model/format.ts";
import type { Diff, Snapshot } from "../model/types.ts";

export function CoveragePanel({ snapshot }: { snapshot: Snapshot }) {
  const c = snapshot.coverage;
  const share = c.code_files ? c.assigned / c.code_files : 0;
  const unassigned = Object.values(snapshot.unassigned).reduce((sum, files) => sum + files.length, 0);
  const units = Object.entries(c.units);

  return (
    <div className="panel-body">
      <section className="section">
        <h3>Code files</h3>
        <div className="stat">
          <span>On the map</span>
          <b>
            {c.assigned} / {c.code_files}
          </b>
        </div>
        <div className="bar">
          <span style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        <div className="stat">
          <span>Tests (left off the map)</span>
          <b>{c.tests}</b>
        </div>
        <div className="stat">
          <span>Unassigned</span>
          <b>{unassigned}</b>
        </div>
        <div className="stat">
          <span>Not parsed</span>
          <b>{c.unparsed.length}</b>
        </div>
      </section>

      {units.length > 0 && (
        <section className="section">
          <h3>Per container</h3>
          <table className="table">
            <thead>
              <tr>
                <th>unit</th>
                <th>files</th>
                <th>parts</th>
                <th>unparsed</th>
              </tr>
            </thead>
            <tbody>
              {units.map(([id, u]) => (
                <tr key={id}>
                  <td className="mono" title={id}>
                    {id.replace(/^ctr-/, "")}
                  </td>
                  <td>{u.code_files}</td>
                  <td>{u.components}</td>
                  <td>{u.unparsed || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {c.unparsed.length > 0 && (
        <section className="section">
          <h3>Not parsed ({c.unparsed.length})</h3>
          <ul className="list">
            {c.unparsed.map((file) => (
              <li key={file} className="mono" title={file}>
                {file}
              </li>
            ))}
          </ul>
        </section>
      )}

      {unassigned > 0 && (
        <section className="section">
          <h3>Unassigned ({unassigned})</h3>
          {Object.entries(snapshot.unassigned).map(([folder, files]) => (
            <details key={folder} className="details-group">
              <summary>
                <span className="mono">{folder}</span> <span className="muted">({files.length})</span>
              </summary>
              <ul className="list">
                {files.map((file) => (
                  <li key={file} className="mono" title={file}>
                    {file}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}

      {snapshot.gaps.length > 0 && (
        <section className="section">
          <h3>Coverage gaps ({snapshot.gaps.length})</h3>
          <ul className="list">
            {snapshot.gaps.map((gap) => (
              <li key={`${gap.adapter}-${gap.reason}`} title={gap.files.join("\n")}>
                <span className="chip">{gap.adapter}</span> {gap.reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <h3>This map</h3>
        <dl className="details">
          <div className="details-row">
            <dt>ref</dt>
            <dd className="mono">
              {snapshot.ref} @ {snapshot.commit.slice(0, 7)}
            </dd>
          </div>
          <div className="details-row">
            <dt>generated</dt>
            <dd>{ago(snapshot.generated_at)}</dd>
          </div>
          {Object.entries(snapshot.tool).map(([key, value]) => (
            <div key={key} className="details-row">
              <dt>{key.replace(/_/g, " ")}</dt>
              <dd className="mono">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export function ComparePanel({
  diff,
  baseSnapshot,
  hideUnchanged,
  onHideUnchanged,
}: {
  diff: Diff;
  baseSnapshot: Snapshot | null;
  hideUnchanged: boolean;
  onHideUnchanged: (value: boolean) => void;
}) {
  const nodes = Object.values(diff.nodes);
  const count = (state: string) => nodes.filter((change) => change.state === state).length;
  const arrowChanges = ["added", "changed", "removed"]
    .map((state) => {
      const n = Object.values(diff.edges).filter((change) => change.state === state).length;
      return n ? `${n} ${state}` : null;
    })
    .filter((text): text is string => text !== null);
  const removed = nodes.filter((change) => change.state === "removed");
  const nameOf = (id: string) => baseSnapshot?.nodes.find((n) => n.id === id)?.name ?? id;

  return (
    <div className="panel-body">
      <section className="section">
        <h3>From → to</h3>
        <div className="mono compare-line">
          {refLabel(diff.base_ref)} <span className="muted">@ {diff.base_commit.slice(0, 7)}</span>
        </div>
        <div className="mono compare-line">
          {refLabel(diff.head_ref)} <span className="muted">@ {diff.head_commit.slice(0, 7)}</span>
        </div>
      </section>

      <section className="section">
        <h3>Boxes</h3>
        <div className="deltas">
          <span className="delta delta-added">+{count("added")} added</span>
          <span className="delta delta-changed">~{count("changed") + count("renamed") + count("moved")} changed</span>
          <span className="delta delta-removed">−{removed.length} removed</span>
        </div>
        {arrowChanges.length > 0 && (
          <p className="muted">Arrows: {arrowChanges.join(", ")}.</p>
        )}
        <label className="toggle">
          <input type="checkbox" checked={hideUnchanged} onChange={(e) => onHideUnchanged(e.target.checked)} />
          Hide unchanged boxes
        </label>
      </section>

      {removed.length > 0 && (
        <section className="section">
          <h3>Removed ({removed.length})</h3>
          <ul className="list">
            {removed.map((change) => (
              <li key={change.id}>
                <span className="state-text-removed">{nameOf(change.id)}</span> <span className="muted mono">{change.id}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <h3>Code-only: read this code</h3>
        <p className="muted">Files that changed without adding, removing or moving a box.</p>
        {diff.code_only.length === 0 && <p className="muted">None.</p>}
        {diff.code_only.map((group) => (
          <details key={group.component} className="details-group">
            <summary>
              <span className="mono">{group.component}</span> <span className="muted">({group.files.length})</span>
            </summary>
            <ul className="list">
              {group.files.map(([status, file]) => (
                <li key={file}>
                  <span className="status">{status}</span> <span className="mono" title={file}>{file}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  );
}
