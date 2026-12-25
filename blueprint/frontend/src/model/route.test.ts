import assert from "node:assert/strict";
import { test } from "node:test";

import { curveAt, curveMid, curvePath } from "./route.ts";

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

test("a curve can be walked from one box to the other, for a label looking for room", () => {
  const from = { x: 300, y: 100 };
  const to = { x: 700, y: 300 };
  assert.deepEqual(curveAt(from, to, false, 0), from);
  assert.deepEqual(curveAt(from, to, false, 1), to);
  assert.deepEqual(curveAt(from, to, false, 0.5), curveMid(from, to, false));
  const xs = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => curveAt(from, to, false, t).x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b), "it only ever heads towards its box");
  // It leaves and arrives level, so it climbs as a slope that eases at both ends: what it has climbed a quarter of the way is what it has left three quarters of the way.
  for (const t of [0.25, 0.1]) assert.ok(Math.abs(curveAt(from, to, false, t).y + curveAt(from, to, false, 1 - t).y - 400) < 1e-9);
});
