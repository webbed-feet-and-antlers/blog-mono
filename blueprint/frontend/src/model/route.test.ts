import assert from "node:assert/strict";
import { test } from "node:test";

import { curveMid, curvePath } from "./route.ts";

const numbers = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);

test("a curve leaves its box sideways and arrives sideways, bowing out over half its length", () => {
  const d = curvePath({ x: 300, y: 100 }, { x: 700, y: 300 }, false);
  assert.ok(d.startsWith("M 300 100 C "));
  assert.deepEqual(numbers(d), [300, 100, 500, 100, 500, 300, 700, 300]);
});

test("a curve that comes back leaves to the right and arrives from the right", () => {
  const d = curvePath({ x: 700, y: 300 }, { x: 300, y: 100 }, true);
  assert.deepEqual(numbers(d), [700, 300, 900, 300, 500, 100, 300, 100]);
});

test("a short curve still bows, by at least 60px", () => {
  assert.deepEqual(numbers(curvePath({ x: 300, y: 100 }, { x: 340, y: 140 }, false)), [300, 100, 360, 100, 280, 140, 340, 140]);
});

test("the label of a curve sits at its middle", () => {
  assert.deepEqual(curveMid({ x: 300, y: 100 }, { x: 700, y: 300 }, false), { x: 500, y: 200 });
  // One that comes back bulges to the right, and so does its middle.
  assert.deepEqual(curveMid({ x: 700, y: 300 }, { x: 300, y: 100 }, true), { x: 650, y: 200 });
});
