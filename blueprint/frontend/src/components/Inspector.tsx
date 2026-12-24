import { useEffect, useState } from "react";

import { api, messageOf, type SourcePage, type SymbolInfo } from "../api/client.ts";
import { fileAttrs, fileLinkNote, linkNote, ownerName, symbolAttrs, toldApart } from "../model/code.ts";
import { editorLink, plural, whereIs } from "../model/format.ts";
import { SHOWN_FIRST, firstWindow, nextPage } from "../model/source.ts";
import type { CodeGraph, CodeLink, CodeSymbol } from "../model/types.ts";
import type { ViewBox, ViewEdge } from "../model/view.ts";

/** Where the code is: the commit on screen, and the root of the repository it is checked out in. */
export interface Where {
  commit: string;
  root: string;
}

export interface InspectorProps {
  box: ViewBox | null;
  edge: ViewEdge | null;
  /** Offered on a fold: open it back into one box per service. */
  onUnfold?: () => void;
  /** What the files hold, for the levels under a component. */
  code?: CodeGraph | null;
  /** Open a level: a component to its files, a file to what it declares, picking a symbol when one is named. */
  onOpen?: (id: string, select?: string) => void;
  /** To read a file's code and to link into an editor; without it the inspector says what it knows and no more. */
  where?: Where | null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** A line of a list, which goes somewhere when there is somewhere to go. */
function Row({ onPick, title, children }: { onPick?: () => void; title?: string; children: React.ReactNode }) {
  return (
    <li>
      {onPick ? (
        <button type="button" className="row-pick" onClick={onPick} title={title}>
          {children}
        </button>
      ) : (
        <div className="row-plain" title={title}>
          {children}
        </div>
      )}
    </li>
  );
}

const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Lines of a file as they are in the commit, numbered as in an editor. */
function CodeLines({ page }: { page: SourcePage }) {
  return (
    <pre className="code">
      <code>
        {page.lines.map((text, i) => (
          <span key={page.from + i} className="code-line">
            <span className="code-no">{page.from + i}</span>
            {text || " "}
          </span>
        ))}
      </code>
    </pre>
  );
}

/** A path and line on the clipboard, and a word that says so. */
function CopyWhere({ at }: { at: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(at).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  return (
    <button type="button" className="btn" onClick={copy}>
      {copied ? "Copied" : `Copy ${at}`}
    </button>
  );
}

/**
 * Lines of a file, read from the commit, a screen at a time: from `start` to
 * `end` when that is known, or to the end of the file. An editor can be sent
 * to the first line.
 */
function SourceSection({
  where, path, start, end, shown, title, onWhole,
}: {
  where: Where;
  path: string;
  start: number;
  end: number | null;
  shown: number;
  title: string;
  /** Offered when only part of the file is being shown: show all of it. */
  onWhole?: () => void;
}) {
  const [pages, setPages] = useState<SourcePage[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const first = firstWindow(start, end, shown);
  useEffect(() => {
    let cancelled = false;
    api
      .source(where.commit, path, first.start, first.end)
      .then((page) => {
        if (!cancelled) setPages([page]);
      })
      .catch((e: unknown) => {
        if (!cancelled) setFailed(messageOf(e));
      });
    return () => {
      cancelled = true;
    };
  }, [where.commit, path, first.start, first.end]);
  const last = pages[pages.length - 1];
  const next = last ? nextPage(last, end) : null;
  const more = () =>
    next &&
    api
      .source(where.commit, path, next.start, next.end)
      .then((page) => setPages((all) => [...all, page]))
      .catch((e: unknown) => setFailed(messageOf(e)));

  return (
    <Section title={title}>
      {!last && !failed && <p className="muted">Reading the file…</p>}
      {failed && <p className="muted">The code could not be read: {failed}</p>}
      {pages.map((page) => (
        <CodeLines key={page.from} page={page} />
      ))}
      {last && (
        <div className="actions">
          {next && (
            <button type="button" className="btn" onClick={more}>
              Show more lines
            </button>
          )}
          {onWhole && last.to < last.total && (
            <button type="button" className="btn" onClick={onWhole}>
              Show the whole file
            </button>
          )}
          <a className="btn" href={editorLink(where.root, path, start)} target="_blank" rel="noreferrer">
            Open in VS Code
          </a>
          <CopyWhere at={whereIs(path, start)} />
        </div>
      )}
    </Section>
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

/** A file: what it declares, its first lines, what it imports, what imports it, and the packages it uses. */
function FileInspector({ box, code, onOpen, where }: { box: ViewBox; code: CodeGraph | null | undefined; onOpen?: InspectorProps["onOpen"]; where?: Where | null }) {
  const path = box.id;
  const file = code?.files.find((f) => f.path === path);
  const declared = code?.symbols.filter((s) => s.file === path) ?? [];
  const imports = code?.file_links.filter((l) => l.src === path) ?? [];
  const importedBy = code?.file_links.filter((l) => l.dst === path) ?? [];
  // Two __init__.py in one list are told apart by their folders.
  const names = toldApart([...imports.map((l) => l.dst), ...importedBy.map((l) => l.src)]);
  const open = onOpen ?? (() => undefined);
  const canOpen = Boolean(onOpen && code);

  return (
    <>
      <h2 className="inspector-title">{box.node.name}</h2>
      <div className="chips">
        <span className="chip chip-primary">file</span>
        {file && <span className="chip">{plural(file.lines, "line")}</span>}
        {file?.owner && onOpen && (
          <button type="button" className="chip chip-pick" onClick={() => open(file.owner as string)} title="Open the component this file is in">
            in {fileAttrs(box.node).owner_name || (file.owner as string)}
          </button>
        )}
      </div>
      {file?.doc && <p className="lede">{file.doc}</p>}
      {declared.length > 0 && (
        <Section title={`Functions and classes (${declared.length})`}>
          <ul className="list list-wrap">
            {declared.map((symbol) => (
              <Row key={symbol.id} onPick={canOpen ? () => open(path, symbol.id) : undefined} title={symbol.id.split("#")[1]}>
                <span className="mono">{symbol.name}</span>
                <span className="muted">
                  {" "}
                  — {symbol.kind} · L{symbol.line}
                  {symbol.owner ? ` · in ${ownerName(symbol.owner)}` : ""}
                </span>
              </Row>
            ))}
          </ul>
        </Section>
      )}
      {where && <SourceSection key={path} where={where} path={path} start={1} end={null} shown={40} title="Code" />}
      {imports.length > 0 && (
        <Section title={`Imports (${imports.length})`}>
          <ul className="list list-wrap">
            {imports.map((link) => (
              <Row key={link.dst} onPick={canOpen ? () => open(link.dst) : undefined} title={link.dst}>
                <span className="mono">{names.get(link.dst) ?? basename(link.dst)}</span>
                <span className="muted"> — {fileLinkNote(link.calls, link.imports)}</span>
              </Row>
            ))}
          </ul>
        </Section>
      )}
      {importedBy.length > 0 && (
        <Section title={`Imported by (${importedBy.length})`}>
          <ul className="list list-wrap">
            {importedBy.map((link) => (
              <Row key={link.src} onPick={canOpen ? () => open(link.src) : undefined} title={link.src}>
                <span className="mono">{names.get(link.src) ?? basename(link.src)}</span>
                <span className="muted"> — {fileLinkNote(link.calls, link.imports)}</span>
              </Row>
            ))}
          </ul>
        </Section>
      )}
      {(file?.packages.length ?? 0) > 0 && (
        <Section title="Packages">
          <ul className="list list-wrap">
            {file?.packages.map((name) => (
              <li key={name} className="mono">
                {name}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <div className="id-line mono">{path}</div>
    </>
  );
}

/** Where an end of a link is: a function with the class it is in, a file, or a package's name. */
function endOf(code: CodeGraph, id: string, external: boolean, here: string): { name: string; where: string; symbol: CodeSymbol | null; file: string | null } {
  if (external) return { name: id, where: "outside the tree", symbol: null, file: null };
  const symbol = code.symbols.find((s) => s.id === id) ?? null;
  if (symbol) {
    return {
      name: symbol.owner ? `${ownerName(symbol.owner)}.${symbol.name}` : symbol.name,
      // In this file the line it is declared on says more than the file's name.
      where: symbol.file === here ? `L${symbol.line}` : basename(symbol.file),
      symbol,
      file: symbol.file,
    };
  }
  return { name: basename(id), where: "", symbol: null, file: id };
}

/** A function or a class: what it does, its code, what it calls, what calls it, and what it inherits. */
function SymbolInspector({ box, code, onOpen, where }: { box: ViewBox; code: CodeGraph | null | undefined; onOpen?: InspectorProps["onOpen"]; where?: Where | null }) {
  const id = box.id;
  const file = id.slice(0, id.indexOf("#"));
  const attrs = symbolAttrs(box.node);
  const outgoing = code?.links.filter((l) => l.src === id) ?? [];
  const incoming = code?.links.filter((l) => l.dst === id && !l.external) ?? [];
  const isCall = (l: CodeLink) => l.relation === "calls" || l.relation === "indirect_call";
  const isInherits = (l: CodeLink) => l.relation === "inherits" || l.relation === "extends";
  const calls = outgoing.filter(isCall);
  const uses = outgoing.filter((l) => l.relation === "uses");
  const calledBy = incoming.filter(isCall);
  const inherits = outgoing.filter(isInherits);
  const inheritedBy = incoming.filter(isInherits);
  const open = onOpen ?? (() => undefined);
  const canOpen = Boolean(onOpen && code);
  // The whole docstring and where the declaration ends are read from the file;
  // undefined until that is known, null when it could not be.
  const [info, setInfo] = useState<SymbolInfo | null | undefined>(undefined);
  const [whole, setWhole] = useState(false);
  const commit = where?.commit;
  const line = attrs.line;
  useEffect(() => {
    let cancelled = false;
    setInfo(undefined);
    setWhole(false);
    if (!commit) {
      setInfo(null);
      return;
    }
    api
      .symbol(commit, file, line)
      .then((found) => {
        if (!cancelled) setInfo(found);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [commit, file, line]);

  /** The links as rows, each naming its other end; `end` is which end that is. */
  function rows(links: CodeLink[], end: "src" | "dst") {
    if (links.length === 0) return null;
    return (
      <ul className="list list-wrap">
        {links.map((link) => {
          const other = endOf(code as CodeGraph, end === "src" ? link.src : link.dst, end === "dst" && link.external, file);
          const target = other.symbol;
          const targetFile = other.file;
          let pick: (() => void) | undefined;
          if (canOpen && target) pick = () => open(target.file, target.id);
          else if (canOpen && targetFile) pick = () => open(targetFile);
          return (
            <Row key={`${link.src}|${link.dst}|${link.relation}`} onPick={pick} title={target ? target.id : (other.file ?? undefined)}>
              <span className="mono">{other.name}</span>
              <span className="muted">
                {" "}
                — {linkNote(link.relation, link.context, link.lines)}
                {other.where ? ` · ${other.where}` : ""}
              </span>
            </Row>
          );
        })}
      </ul>
    );
  }

  const doc = info?.doc || attrs.doc;

  return (
    <>
      <h2 className="inspector-title">{box.node.name}</h2>
      <div className="chips">
        <span className="chip chip-primary">{attrs.kind || "symbol"}</span>
        <span className="chip">L{line}</span>
        {attrs.owner && (
          <span className="chip" title={attrs.owner}>
            in {ownerName(attrs.owner)}
          </span>
        )}
        {info?.end_line !== undefined && info?.end_line !== null && info.end_line > line && (
          <span className="chip">
            to L{info.end_line}
          </span>
        )}
      </div>
      <p className="muted">
        In <span className="mono">{basename(file)}</span>.
      </p>
      <Section title="What it does">
        {doc ? (
          <p className="doc">{doc}</p>
        ) : (
          <p className="muted">No docstring.</p>
        )}
      </Section>
      {where && info !== undefined && (
        <SourceSection
          key={`${file}:${line}:${whole ? "whole" : "part"}`}
          where={where}
          path={file}
          start={whole ? 1 : line}
          end={whole || !info ? null : info.end_line}
          shown={SHOWN_FIRST}
          title="Code"
          onWhole={whole ? undefined : () => setWhole(true)}
        />
      )}
      <Section title={`Calls (${calls.length})`}>
        {rows(calls, "dst")}
        {calls.length === 0 && <p className="muted">No call written as a plain name or as self.x(). One made through a variable is not read.</p>}
      </Section>
      {calledBy.length > 0 && <Section title={`Called by (${calledBy.length})`}>{rows(calledBy, "src")}</Section>}
      {uses.length > 0 && <Section title={`Uses (${uses.length})`}>{rows(uses, "dst")}</Section>}
      {inherits.length > 0 && <Section title="Inherits">{rows(inherits, "dst")}</Section>}
      {inheritedBy.length > 0 && <Section title={`Inherited by (${inheritedBy.length})`}>{rows(inheritedBy, "src")}</Section>}
      <div className="id-line mono">{id}</div>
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

function edgeTitle(edge: ViewEdge): string {
  const what = edge.note || `${edge.count} call${edge.count === 1 ? "" : "s"}`;
  return edge.kind === "http" && edge.routeCount > 0
    ? `${edge.routeCount} route${edge.routeCount === 1 ? "" : "s"} · ${what}`
    : `${edge.kind} · ${what}`;
}

function EdgeInspector({ edge }: { edge: ViewEdge }) {
  return (
    <>
      <h2 className="inspector-title">{edgeTitle(edge)}</h2>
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

export function Inspector({ box, edge, onUnfold, code, onOpen, where }: InspectorProps) {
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
      {box.folds ? (
        <FoldInspector box={box} onUnfold={onUnfold} />
      ) : box.node.kind === "file" ? (
        <FileInspector box={box} code={code} onOpen={onOpen} where={where} />
      ) : box.node.kind === "symbol" ? (
        <SymbolInspector box={box} code={code} onOpen={onOpen} where={where} />
      ) : (
        <BoxInspector box={box} />
      )}
    </div>
  );
}
