import assert from "node:assert/strict";
import { test } from "node:test";

import { editorLink, plural, whereIs } from "./format.ts";

test("a link opens the file at a line in an editor", () => {
  assert.equal(editorLink("/Users/nathan/blog-mono", "study-app/backend/app/recommend/engine.py", 75), "vscode://file/Users/nathan/blog-mono/study-app/backend/app/recommend/engine.py:75");
  // A trailing slash on the root is not a double slash in the link; odd characters are encoded piece by piece.
  assert.equal(editorLink("/srv/repo/", "site/src/pages/a b (1).tsx", 3), "vscode://file/srv/repo/site/src/pages/a%20b%20(1).tsx:3");
});

test("a link keeps a hash in a name from cutting the path short", () => {
  assert.equal(editorLink("/r", "docs/c#.md", 1), "vscode://file/r/docs/c%23.md:1");
});

test("what an editor is told: the path from the root, and the line", () => {
  assert.equal(whereIs("app/main.py", 12), "app/main.py:12");
});

test("nouns whose plural is not the noun with an s", () => {
  assert.equal(plural(1, "class", "classes"), "1 class");
  assert.equal(plural(2, "class", "classes"), "2 classes");
  assert.equal(plural(3, "file"), "3 files");
});
