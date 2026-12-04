// Text edits shared by the quick fixes. Pure: no LSP or `vscode` imports.

/** A replacement of the half-open range `[start, end)` of the text by `newText`. */
export interface TextChange {
  readonly start: number;
  readonly end: number;
  readonly newText: string;
}

/** A half-open range of the text. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Whether two ranges share a character. */
export function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * The changes of several fixes as one set: in document order, each distinct
 * change once (a long word in a run with `_` has the run's change), and a change
 * that overlaps one already kept is dropped, the wider one kept first.
 */
export function combineChanges(fixes: readonly { readonly change: TextChange }[]): TextChange[] {
  const ordered = [...fixes]
    .map((fix) => fix.change)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: TextChange[] = [];
  for (const change of ordered) {
    const last = kept.at(-1);
    if (last && last.start === change.start && last.end === change.end && last.newText === change.newText) continue;
    // Insertions (empty ranges) conflict with a change that covers their position.
    const reach = { start: change.start, end: Math.max(change.end, change.start + 1) };
    if (kept.some((other) => overlaps({ start: other.start, end: Math.max(other.end, other.start + 1) }, reach))) continue;
    kept.push(change);
  }
  return kept;
}

/** `text` with `changes` (in document order, not overlapping) applied. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  let result = '';
  let at = 0;
  for (const change of changes) {
    result += text.slice(at, change.start) + change.newText;
    at = change.end;
  }
  return result + text.slice(at);
}

/** Where `offset` of the original text is after `changes`, for an offset outside every changed range. */
export function shifted(offset: number, changes: readonly TextChange[]): number {
  let delta = 0;
  for (const change of changes) {
    if (change.end <= offset) delta += change.newText.length - (change.end - change.start);
  }
  return offset + delta;
}
