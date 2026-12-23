# Blueprint

A read-only architecture map of a git ref, extracted deterministically, with a
visual diff between two commits. MVP of phase 1 ("read-only map") from the
Blueprint design: prove that a map of a messy repo can be derived from the code
and deploy manifests, and used to re-onboard ("what did this branch add?").

Status: MVP in progress. Nothing here changes a repository; every run works on
a throwaway `git archive` copy and writes only to `.blueprint/`.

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
