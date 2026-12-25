# Blueprint

A read-only architecture map of a git ref, extracted deterministically from the
code, with a visual diff between two commits. It exists to re-onboard you on
this repository: what the systems are, what talks to what, and what a branch
added. MVP of phase 1 ("read-only map") from the Blueprint design.

Nothing here changes a repository. Every run works on a throwaway `git archive`
copy and writes only to `.blueprint/`. There is no LLM anywhere in it.

## Quick start

```
task blueprint:install      # uv + npm
task blueprint:dev          # API on :8001, web app on http://localhost:5174
```

`blueprint:dev` runs the web app with live reload and proxies `/api` to the
backend. To serve the built app from the backend alone, as one process:

```
npm --prefix blueprint/frontend run build
task blueprint:backend      # http://localhost:8001
```

Type a ref such as `main` and press **Extract** (about 3 s on this repository).
The first run installs nothing else; the map appears at the context level.

## Reading the map

- **Context view** (the repository): the systems, the people who use them
  (actors), what each deploys to, and one box for the services they use. A view
  opens filling the window, and never smaller than 80%: one that does not fit
  opens at 80% with a minimap, and **Fit** brings back as much as stays readable.
- **Services are folded.** One box stands for every service a view uses, named
  by how many there are and listing the most used. Click it to see them all and
  who uses each; **Services** in the legend, or the button in that list, gives
  each its own box again. What is *deployed to* always has its own box.
- **Open a box**: double-click one with a `›`. Repository › system › container ›
  component › file › functions and classes. The breadcrumb above the map takes
  you back.
- **A component opens to its files.** Each file is a box, named by where it is
  in the component, saying how many classes and functions it declares. The
  arrows between files are their imports and calls (`imports ×7`,
  `imports ×29 · calls ×12`). The components those files reach into sit at the
  side, and the packages they import are folded like services. The view is the
  densest of the levels: it often opens at 80% with a minimap, where arrows
  have no labels until you zoom or pick a file.
- **A file opens to what it declares**, in the order it declares it, under
  `method · L75 · in RecommendationEngine` lines. An arrow between two of them
  says the line the call is made on (`L144`, `as argument · L150 +1`). A
  function of another file is one box for that file, which opens the same way;
  a package is a box with its name. What only takes from this file sits on the
  right with what is called; what calls in stays on the left.
- **At a function** the inspector shows its whole docstring, the line it ends
  on, its code from the line it starts on (a screen at a time, then to the end
  of the function or the whole file), what it calls and what calls it, each
  line opening what it names. **Open in VS Code** sends the editor to the line;
  **Copy** gives the `path:line` for any other editor. At a file: what it
  declares, imports and is imported by, its packages and its first lines.
- **Which calls are arrows**: the ones written as a plain name (`build_context(ctx)`)
  or on `self` (`self._pick_alternatives(...)`). A call through a variable or
  an instance (`strategy.evaluate(ctx)`, `engine.decide(ctx)`) is not read from
  the code, so it has no arrow; the line above the map says so at that level.
  Imports between files are complete.
- **Comparing does not reach these two levels.** With a comparison on, the
  files and the functions are shown as they are, and nothing is marked or
  hidden.
- **Inspector**: click a box for its kind, source, routes, evidence
  (`file:line`) and files. Click an arrow for the calls behind it, for example
  `frontend/src/api/client.ts:81 — backend/app/routes/documents.py`. The
  inspector opens when something is picked and the map takes the whole window
  the rest of the time; the three tabs stay one click away on the rail.
- **A selection is a spotlight**: what the box is joined to keeps its arrows and
  labels, everything else steps back. Click the empty canvas to clear it.
- **Main lines**: only the arrows that step from one column to the next are
  drawn. An arrow that skips a column, or comes back, would have to go round the
  outside, so it is counted instead: each box says how many leave it (`→ 9`) and
  enter it (`← 21`). Hover a box to draw its counted arrows as curves beneath
  the boxes; click it to keep them drawn, in the spotlight. **Arrows** in the
  legend draws every arrow again, each round the outside as before. While
  comparing, an arrow that carries a change is drawn whatever the switch says.
  The repository view never counts: its overview is meant to be whole.
- **Compare**: *Merge-base with main* ("what did this branch add"), *Since
  last seen*, or *Another ref*. Added boxes are green, changed amber, and a
  removed one comes back as a red dashed ghost. A box also says how many
  changes sit inside it. *Hide unchanged boxes* leaves only what the branch
  touched. The **Changes** tab lists removed boxes and code-only files, the
  ones that changed without moving a box: read those.
- **Mark as seen** stores the commit on screen as the baseline for *Since last
  seen*.
- **Coverage** tab: how many code files are on the map, what is unassigned, and
  every gap the pipeline knows about.

Edge colours: grey `code` (imports and calls), periwinkle `http` (a client
call joined to a route), dashed blue `external`, dotted purple `deploy`. Arrow
labels are drawn from 90% zoom up, where they can be read, and always for the
arrows of a hovered or picked box. A label that would sit under a box is moved
to the nearest clear point of its arrow; one with nowhere clear is drawn above
the boxes.

## Command line

```
uv --directory blueprint run blueprint snapshot --ref main
uv --directory blueprint run blueprint diff --base main --head origin/kg --merge-base
uv --directory blueprint run blueprint freeze --ref main
uv --directory blueprint run blueprint serve            # :8001
```

`task blueprint:snapshot -- <ref>` does the same for the default scratch
directory.

Two more routes of the local API read a file of the commit on screen, and
nothing else: the path has to be a code file of that map.

```
GET /api/snapshots/<commit>/source?path=<file>&start=1&end=200   # lines, at most 200 at a time
GET /api/snapshots/<commit>/symbol?path=<file>&line=75           # the docstring, and where it ends
```

## How the map is made

```
git ref ─archive→ tree ─┬─ Graphify ────→ symbol graph ─┬→ file graph (calls 3×, imports 1×)
                        │                                └→ code graph (files, functions, calls)
                        └─ adapters ───→ deployables, package roots, FastAPI
                                           routes, client /api calls, externals
        → units (system › container) → Leiden communities + a cut of the
          folder tree → components → snapshot JSON ── diff by identity ──→ view
```

Rules worth knowing when you look at a map:

- A **container** is a deployable (Dockerfile, Fly config, Pages workflow) or a
  package root. A Dockerfile stage that builds a JavaScript bundle and copies
  it into a later server stage makes **two** containers, the web app and the
  API.
- A **component** is a folder. Folders are scored for cohesion (do the files
  import each other?), narrow interfaces and agreement with the Leiden
  communities, then a cut of the folder tree picks the ones that are boxes.
  Communities never make boxes; when they disagree with the folders, the box
  gets a badge such as "5 of 16 files form separate clusters".
- **"deps inside"** on a box is the share of its files' dependencies that stay
  inside it. A flat layer such as `routes/` scores 0 by construction (the route
  files import outward and never each other). That is a property of the layer,
  not a fault.
- **Externals** are matched by a catalogue of env names, SDK packages and
  hosts (`src/blueprint/adapters/externals.default.yaml`), plus Graphify's
  external imports. Add an entry there when something new shows up as unknown.
- **Tests are left off the map**, and counted in coverage. They are left out
  of the code graph too.
- **The code graph is a second read of what Graphify found.** Each function
  and class keeps its line, the class or function it is declared in, and the
  docstring as Graphify summarised it (about 80 characters; the whole one is
  read from the file when it is asked for). Links keep every line they were
  seen on. A stored map grows from about 100 KB to about 1 MB with it.
- A **diff** matches boxes by id, then by file overlap with `git` renames, so a
  moved folder is *renamed* or *moved*, not a delete and an add. Every box on
  either side gets an entry.
- **A stored map counts only while it was made the way maps are made now.**
  Every map records what made it: Blueprint's own code, and the manifest. One
  made by an earlier version of either is taken again before it is shown or
  compared (about 3 s), so a comparison never shows the difference between two
  ways of making a map as if it were a change in the repository.

## The declared model: `architecture/manifest.yaml`

Generated by `blueprint freeze`, then edited by hand. Running `freeze` again
keeps what you edited; it only rewrites the identity of the boxes.

```yaml
containers:
  ctr-inkpens-study: {name: Study API}
components:
  cmp-inkpens-study-routes: {container: ctr-inkpens-study, folder: study-app/backend/app/routes,
    name: Routes, pinned: true}
actors:
- id: actor-reader
  name: Reader
  evidence: [site/src/pages/index.astro]
  uses: [sys-site]
```

- `name` renames any system, container or component.
- `pinned: true` keeps a folder as its own component however small, with its
  files fixed.
- An actor is something no adapter can infer: give it evidence (a file that
  shows it) and the boxes it `uses`. The arrows are marked as declared. The
  manifest is the checkout's, so it names the people of every branch: an actor
  is on a map only when that tree has a file cited as its evidence. One with
  nothing cited is on every map.

On the map, a box is **declared** only when the manifest changed it by a name
or a pin; **extracted** is read from code; **auto** is derived.

## What it does not do

- No incremental extraction: every map is a full run (about 3 s here).
- No call through a variable or an instance. Graphify, which reads the code
  without running it or typing it, follows `f(x)` and `self.m(x)` and nothing
  else, so `strategy.evaluate(ctx)` has no arrow. A type-aware resolver would:
  Jedi, tried on the study backend, followed both of the calls above and took
  8 s for 56 files (13 s cold), where the whole repository maps in 3 s. That
  was too slow to do on every map, so it is not done; the way to have it is to
  resolve one file when it is opened.
- Refs must exist locally; run `git fetch` for a remote branch.
- Identity is the folder plus file overlap. Graphify's symbol ids are
  path-derived and change on rename, so they are never used for identity.
- Cross-language edges exist only through the HTTP join. An SPA call with no
  matching route shows up as a coverage gap rather than a guessed arrow.
- The parameter knobs in `src/blueprint/model/params.py` are tuned to this
  repository's size.

## Checks

```
task blueprint:check                                            # type-check
task blueprint:test                                             # pytest + node:test
uv --directory blueprint run pytest tests/ -m slow              # maps HEAD twice
```

The slow test is opt-in: it runs the real pipeline on the checkout twice and
asserts every box has evidence, most code files are on the map, and both runs
give the same map.

## Graphify notes (M0 check, 2026-12-23)

Graphify (`graphifyy` 0.9.132) supplies the code-level graph behind
`sources/graphify.py`. It is run as a CLI, in code-only mode:

```
graphify extract <tree> --code-only --no-cluster --out <dir>
```

`--code-only` is mandatory: without it Graphify calls an LLM for docs whenever
a provider key is in the environment. What the run on this repository showed
(425 files, 5.6 s, 3,123 nodes, 7,568 edges):

- `graph.json` has `nodes` and `edges` (not `links`) and **no `graph` metadata**:
  there is no `schema_version` or `graphify_version` in the file. The shim
  validates by shape and records the installed version itself.
- Nodes carry `id`, `label`, `file_type` (`code` | `rationale` | `concept`),
  `source_file`, `source_location` (`"L42"`), and for file-level nodes
  `source_location == "L1"`. Ids are `path_stem_entity`: path-derived, so a
  rename changes them. Blueprint never keys identity on them.
- Edges carry `source`, `target`, `relation`, `confidence`
  (`EXTRACTED` | `INFERRED`), and sometimes `weight`, `context`,
  `confidence_score`. `contains` links a file to its symbols. `calls`,
  `imports`, `imports_from`, `inherits`, `uses` link files once collapsed.
- `imports_from` edges point at `ref_<package>` nodes for external packages
  (`ref_clerk_clerk_react`), which is a file-precise source for externals.
- Symbol coverage was 100% for `.py`, `.ts`, `.tsx` and `.astro` under
  `study-app`, `site` and `embeddings`.
- No cross-language edges by design; the SPA-to-API edge comes from
  `adapters/http_routes.py` + `adapters/http_clients.py`.
- Its cache lives under the `--out` directory (`graphify-out/cache/`), so it
  stays inside `.blueprint/`. It honours `.gitignore` but still parses
  `.agents/` skill templates, which must be excluded.

What the symbol level looks like, which the code graph is read by
(`symbol_graph()`, beside `collapse()`):

- A function or class is a code node with `_callable`; a class also has
  `_callable_class`, and so does a TypeScript interface, so an interface is
  shown as a class. A method is written `.decide()` and a function `decide()`;
  a `method` edge joins a method to its class, and `contains` joins a function
  to the function it is declared in.
- The node that stands for a file sits at `L1` and has no `_callable`. Its
  label is its basename, or a path, or its whole path, so it is found by its
  line, never by its name.
- A `calls` edge has the line of the call in `source_location` and any other
  lines in `also_seen`. A call made at the top level of a module starts at the
  file's own node. A target outside the tree is a node marked `external`, one
  whose id starts with `ref_`, or one with no `source_file`.
- A `rationale` node holds the first 80 characters of a docstring and points at
  what it describes with `rationale_for`.
- Only a call on a plain name or on `self` is followed: in
  `recommend/engine.py`, `decide()` makes 25 calls and has one arrow.
