/** "3h ago" for a timestamp; the input itself when it will not parse. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const seconds = Math.max(1, Math.round((Date.now() - then) / 1000));
  const units: [number, string][] = [
    [60, "s"],
    [60, "m"],
    [24, "h"],
    [7, "d"],
    [4.345, "w"],
    [12, "mo"],
    [Infinity, "y"],
  ];
  let value = seconds;
  for (const [factor, label] of units) {
    if (value < factor) return `${Math.round(value)}${label} ago`;
    value /= factor;
  }
  return iso;
}

export const shortSha = (sha: string): string => sha.slice(0, 7);

/** A ref to show: branches by name, any full commit sha by its first seven characters. */
export function refLabel(ref: string): string {
  return ref.replace(/\b[0-9a-f]{40}\b/gi, (sha) => shortSha(sha));
}

/** "1 file", "2 files"; the plural is named when it is not the noun with an s: plural(2, "class", "classes"). */
export function plural(count: number, noun: string, pluralNoun = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : pluralNoun}`;
}

/** The path from the root of the repository, and the line: what an editor is told to open. */
export function whereIs(path: string, line: number): string {
  return `${path}:${line}`;
}

/** A link that opens the file at a line in VS Code, or anything else that answers vscode://. */
export function editorLink(root: string, path: string, line: number): string {
  const whole = `${root.replace(/^\/+|\/+$/g, "")}/${path}`;
  return `vscode://file/${whole.split("/").map(encodeURIComponent).join("/")}:${line}`;
}
