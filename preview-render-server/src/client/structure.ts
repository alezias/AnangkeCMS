// Whether a draft edit can change the page's element structure, as opposed to
// only a field's text. Locators stay valid across it only when the element tree
// cannot have moved; a value edit is checked on use instead.

import { isObject } from 'preview-protocol';

/** Whether a value holds nothing: a missing value, null, the empty text, or an empty list or object. */
function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isObject(value)) return Object.keys(value).length === 0;
  return false;
}

/** A stable text for deep equality, independent of object key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** Each key that one of the two objects has, with its value in both. */
export function valuePairs(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): [key: string, before: unknown, after: unknown][] {
  const valueIn = (object: Record<string, unknown>, key: string): unknown =>
    Object.hasOwn(object, key) ? object[key] : undefined;
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].map(
    (key) => [key, valueIn(before, key), valueIn(after, key)],
  );
}

/** Whether two equal-length lists hold the same items in a different order. */
function isReordered(before: readonly unknown[], after: readonly unknown[]) {
  const beforeKeys = before.map(canonical);
  const afterKeys = after.map(canonical);
  if (beforeKeys.every((key, index) => key === afterKeys[index])) return false;
  return [...beforeKeys].sort().join('\n') === [...afterKeys].sort().join('\n');
}

/** Whether a draft change is structural: a list or union-block item added,
 *  removed or moved, or a value going from empty to non-empty or back. A value
 *  edit that keeps the shape is not structural. */
export function structuralChange(before: unknown, after: unknown): boolean {
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) return true;
    if (isReordered(before, after)) return true;
    return before.some((item, index) => structuralChange(item, after[index]));
  }
  if (isObject(before) && isObject(after)) {
    if (isEmpty(before) !== isEmpty(after)) return true;
    return valuePairs(before, after).some(([, left, right]) =>
      structuralChange(left, right),
    );
  }
  return isEmpty(before) !== isEmpty(after);
}

const FENCE_OPENER = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})[ \t]+/;
const LIST_MARKER = /^[-*+][ \t]+/;
const ORDERED_LIST_MARKER = /^\d+[.)][ \t]+/;
const IMPORT_EXPORT = /^(?:import|export)\b/;

/** The block kinds of a Markdown source in order, for invalidation. A fence
 *  is one block and its content is skipped; a run of plain lines is one
 *  paragraph, so typing inside it keeps the signature. */
export function blockSignature(source: string): string {
  const lines = source.split(/\r?\n/);
  const blocks: string[] = [];
  let fence: { char: string; length: number } | undefined;
  let paragraph = false;
  // Ends the paragraph before a block of another kind, or before a line that is no block.
  const flush = (kind?: string): void => {
    if (paragraph) blocks.push('paragraph');
    paragraph = false;
    if (kind !== undefined) blocks.push(kind);
  };
  for (const line of lines) {
    if (fence !== undefined) {
      const current = fence;
      const trimmed = line.trim();
      if (
        trimmed.length >= current.length &&
        [...trimmed].every((char) => char === current.char)
      )
        fence = undefined;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === '') {
      flush();
      continue;
    }
    const opener = FENCE_OPENER.exec(line);
    if (opener !== null) {
      flush('fence');
      const run = opener[1] as string;
      fence = { char: run[0] as string, length: run.length };
      continue;
    }
    if (IMPORT_EXPORT.test(trimmed)) continue;
    if (trimmed.startsWith('<')) {
      flush('html');
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) {
      flush();
      continue;
    }
    if (trimmed.startsWith('|')) {
      flush('table');
      continue;
    }
    const heading = HEADING.exec(trimmed);
    if (heading !== null) {
      flush(`heading:${(heading[1] as string).length}`);
      continue;
    }
    if (trimmed.startsWith('>')) {
      flush('quote');
      continue;
    }
    if (ORDERED_LIST_MARKER.test(trimmed)) {
      flush('ordered-list');
      continue;
    }
    if (LIST_MARKER.test(trimmed)) {
      flush('unordered-list');
      continue;
    }
    paragraph = true;
  }
  flush();
  return blocks.join('|');
}
