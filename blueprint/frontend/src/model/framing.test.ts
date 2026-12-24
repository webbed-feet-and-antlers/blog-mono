import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_ZOOM, MIN_ZOOM, fitZoom, keepCentre, startViewport } from "./framing.ts";

const canvas = { width: 1396, height: 764 };

test("when the canvas changes size the map keeps its zoom, and what was in the middle stays in the middle", () => {
  // The inspector opened over the right-hand side of the window.
  const kept = keepCentre({ x: -120, y: 40, zoom: 0.9 }, canvas, { width: 1080, height: 764 });
  assert.equal(kept.zoom, 0.9);
  assert.equal(kept.x, -120 + (1080 - 1396) / 2);
  assert.equal(kept.y, 40);
  const taller = keepCentre({ x: 5, y: -300, zoom: 1 }, { width: 1080, height: 700 }, { width: 1080, height: 764 });
  assert.equal(taller.y, -300 + 32, "growing taller lifts the map by half the growth");
});

test("the zoom at which a map fills the canvas is set by its tighter side, with a little air around it", () => {
  // The overview of blog-mono as measured in the browser: 1022 by 781 in a 1080 by 764 canvas opened at 0.923.
  const overview = { x: 9, y: 31, width: 1022, height: 781.4 };
  assert.ok(Math.abs(fitZoom(overview, { width: 1080, height: 764 }) - 0.9223) < 0.001);
  // Tall rather than wide: the height decides.
  assert.ok(Math.abs(fitZoom({ x: 0, y: 0, width: 400, height: 800 }, canvas) - 764 / (800 * 1.06)) < 1e-9);
});

test("a map that would open too small to read opens at the floor instead, its middle in the middle", () => {
  // Study web app as laid out today: five layers make it 2380 wide.
  const extent = { x: 100, y: 50, width: 2380, height: 468 };
  const start = startViewport(extent, canvas);
  assert.equal(start.fits, false);
  assert.equal(start.zoom, MIN_ZOOM);
  assert.ok(start.x < 0 && start.y > 0, "it runs off both sides, with air above and below");
  assert.ok(Math.abs(extent.x * start.zoom + start.x + (extent.width * start.zoom) / 2 - canvas.width / 2) < 1e-9);
  assert.ok(Math.abs(extent.y * start.zoom + start.y + (extent.height * start.zoom) / 2 - canvas.height / 2) < 1e-9);
});

test("a map that fits opens filling the canvas, and says so", () => {
  const start = startViewport({ x: 0, y: 0, width: 1022, height: 782 }, canvas);
  assert.equal(start.fits, true);
  assert.ok(start.zoom > MIN_ZOOM && start.zoom < 1);
  // Filling: the tighter side spans the canvas less its air, and it is centred.
  assert.ok(Math.abs(782 * start.zoom - 764 / 1.06) < 1e-6);
  assert.ok(Math.abs(start.y - (764 - 782 * start.zoom) / 2) < 1e-9);
  assert.ok(Math.abs(start.x - (1396 - 1022 * start.zoom) / 2) < 1e-9);
});

test("a small map is not blown up past the ceiling", () => {
  const start = startViewport({ x: 0, y: 0, width: 264, height: 152 }, canvas);
  assert.equal(start.zoom, MAX_ZOOM);
  assert.equal(start.fits, true);
});
