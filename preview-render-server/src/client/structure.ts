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
const IMPORT_EXPORT = /^(?:import|export)\b/;
/** What the first line of a block starts with, by the block's kind. */
const STARTS: readonly (readonly [string, RegExp])[] = [
  ['table', /^\|/],
  ['quote', /^>/],
  ['ordered-list', /^\d+[.)][ \t]/],
  ['unordered-list', /^[-*+][ \t]/],
];

/** The kind of block a line outside a fence is or starts. Empty for one that is no block and ends a paragraph, undefined
 *  for a line of a paragraph. */
function kindOf(line: string): string | undefined {
  const text = line.trim();
  if (text.startsWith('<')) return 'html';
  if (!text || /^(?: {4}|\t)/.test(line)) return '';
  const heading = /^#{1,6}(?=[ \t])/.exec(text);
  if (heading) return `heading:${heading[0].length}`;
  return STARTS.find(([, start]) => start.test(text))?.[0];
}

/** The block kinds of a Markdown source in order, for invalidation. A fence
 *  is one block and its content is skipped; a run of plain lines is one
 *  paragraph, so typing inside it keeps the signature. */
export function blockSignature(source: string): string {
  const blocks: string[] = [];
  let fence: string | undefined;
  let paragraph = false;
  // The end of the source ends a paragraph, as a blank line does.
  for (const line of [...source.split(/\r?\n/), '']) {
    const text = line.trim();
    if (fence) {
      if (text.length >= fence.length && !text.replaceAll(fence.charAt(0), ''))
        fence = undefined;
      continue;
    }
    fence = FENCE_OPENER.exec(line)?.[1];
    if (!fence && IMPORT_EXPORT.test(text)) continue;
    const kind = fence ? 'fence' : kindOf(line);
    if (paragraph && kind !== undefined) blocks.push('paragraph');
    paragraph = kind === undefined;
    if (kind) blocks.push(kind);
  }
  return blocks.join('|');
}
