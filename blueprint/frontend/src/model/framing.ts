import type { Rect } from "./layout.ts";

export interface Canvas {
  width: number;
  height: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** Air kept around a map that fits: a share of each side of the canvas. */
export const FIT_PADDING = 0.06;

/** No map opens smaller than this. Below it a 13px title is under 10px on screen. */
export const MIN_ZOOM = 0.8;

/** A small map is not blown up further than this. */
export const MAX_ZOOM = 1.5;

/** The zoom at which a map fills the canvas, its tighter side setting it. */
export function fitZoom(extent: Rect, canvas: Canvas, padding = FIT_PADDING): number {
  return Math.min(canvas.width / (extent.width * (1 + padding)), canvas.height / (extent.height * (1 + padding)));
}

/**
 * Where a map opens. One that fits fills the canvas; one that would have to
 * shrink below the floor opens at the floor with its middle in the middle, to
 * be panned. `fits` says which happened.
 */
export function startViewport(extent: Rect, canvas: Canvas, floor = MIN_ZOOM): Viewport & { fits: boolean } {
  const fit = fitZoom(extent, canvas);
  const zoom = Math.min(Math.max(fit, floor), MAX_ZOOM);
  return {
    zoom,
    fits: fit >= floor,
    x: (canvas.width - extent.width * zoom) / 2 - extent.x * zoom,
    y: (canvas.height - extent.height * zoom) / 2 - extent.y * zoom,
  };
}

/**
 * The viewport for a canvas that changed size under a picture that stays as
 * it is: the same zoom, and what was in the middle keeps its place. Selecting
 * a box opens the inspector, and that must not make the map jump.
 */
export function keepCentre(viewport: Viewport, before: Canvas, after: Canvas): Viewport {
  return {
    zoom: viewport.zoom,
    x: viewport.x + (after.width - before.width) / 2,
    y: viewport.y + (after.height - before.height) / 2,
  };
}
