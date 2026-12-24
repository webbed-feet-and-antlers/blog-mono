import assert from "node:assert/strict";
import { test } from "node:test";

import type { SourcePage } from "../api/client.ts";
import { PAGE, firstWindow, nextPage } from "./source.ts";

test("a function shows its first lines first, however long it is", () => {
  assert.deepEqual(firstWindow(75, 163), { start: 75, end: 134 }, "a long one is cut at sixty lines");
  assert.deepEqual(firstWindow(75, 90), { start: 75, end: 90 }, "a short one shows whole");
  assert.deepEqual(firstWindow(75, 163, 40), { start: 75, end: 114 });
  assert.deepEqual(firstWindow(75, null), { start: 75, end: 134 }, "where it ends not being known");
});

test("the next lines to ask for stop at what is being shown, or at the end of the file", () => {
  const page = (from: number, to: number, total: number): SourcePage => ({ path: "a.py", commit: "c", from, to, total, lines: [] });

  assert.deepEqual(nextPage(page(1, 40, 203), null), { start: 41, end: 203 }, "a whole file, the rest of it");
  assert.deepEqual(nextPage(page(75, 134, 203), 163), { start: 135, end: 163 }, "up to the end of the function");
  assert.equal(nextPage(page(135, 163, 203), 163), null, "the function is all there, the file is not");
  assert.deepEqual(nextPage(page(1, PAGE, 450), null), { start: 201, end: 400 }, "never more than the API serves at once");
  assert.equal(nextPage(page(1, 203, 203), null), null);
});
