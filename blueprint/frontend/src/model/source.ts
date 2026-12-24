// What of a file's lines the inspector asks for.
//
// The API serves at most PAGE lines at a time. Something declared in a file is
// shown from its first line, up to a screen of it, and the rest is asked for
// when the reader wants it: to the end of what is being shown first, then to
// the end of the file.

import type { SourcePage } from "../api/client.ts";

/** Lines shown before the reader asks for more. */
export const SHOWN_FIRST = 60;
/** The most the API serves at once. */
export const PAGE = 200;

/** The first lines to show for something declared on `line` that ends on `end`, when that is known. */
export function firstWindow(line: number, end: number | null, shown = SHOWN_FIRST): { start: number; end: number } {
  return { start: line, end: Math.max(line, Math.min(end ?? line + shown - 1, line + shown - 1)) };
}

/** The lines to ask for after `page`, up to `limit` (the end of what is being shown) or the end of the file. */
export function nextPage(page: SourcePage, limit: number | null): { start: number; end: number } | null {
  const stop = Math.min(limit ?? page.total, page.total);
  if (page.to >= stop) return null;
  return { start: page.to + 1, end: Math.min(stop, page.to + PAGE) };
}
