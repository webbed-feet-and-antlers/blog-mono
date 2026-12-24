"""The real Graphify CLI on a small tree: the flags we rely on actually hold."""

import json
from pathlib import Path

from blueprint.sources.graphify import GraphifyShim


def test_real_graphify_extracts_a_tree_in_code_only_mode_without_clustering(tmp_path: Path):
    tree = tmp_path / "tree"
    files = {
        "svc/__init__.py": "",
        "svc/a.py": "from svc import b\n\n\ndef run():\n    return b.go()\n",
        "svc/b.py": "def go():\n    return 1\n",
        "web/app.ts": "import { x } from './lib';\n\nconsole.log(x);\n",
        "web/lib.ts": "export const x = 1;\n",
        ".agents/skills/demo/main.ts": "export const ignored = 1;\n",
    }
    for rel, body in files.items():
        path = tree / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body)
    out_dir = tmp_path / "out"

    graph = GraphifyShim(out_dir=out_dir).file_graph(tree)

    assert {"svc/a.py", "svc/b.py", "web/app.ts", "web/lib.ts"} <= graph.files
    assert graph.edges[("svc/a.py", "svc/b.py")].calls == 1
    assert graph.edges[("web/app.ts", "web/lib.ts")].imports >= 1
    assert not any(f.startswith(".agents/") for f in graph.files)
    # Graphify's own record of the run, and no clustering on the nodes.
    out = out_dir / "graphify-out"
    assert json.loads((out / ".graphify_build.json").read_text()) == {"code_only": True}
    raw = json.loads((out / "graph.json").read_text())
    assert not any("community" in node for node in raw["nodes"])
