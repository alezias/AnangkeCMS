// The text fallback of click-to-field: the string fields of the page's documents whose value equals the clicked text or
// contains it. Whitespace is folded and case ignored so the browser's collapsed element text finds a value written across
// lines. Pure, apart from reading the paths through the safe lookup.
import {
  branchOf,
  type FieldNode,
  type FieldSegment,
  type FieldTree,
} from 'cms-contract';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';

/** One document as the text search reads it: its current value, format and field tree. */
export interface SearchableDocument {
  readonly key: string;
  readonly format: string;
  readonly value: unknown;
  readonly tree: FieldTree;
}

/** One string field whose value matches the clicked text. `body` is a Markdown or MDX body, which has its own reveal. */
export interface TextFieldMatch {
  readonly document: string;
  readonly path: readonly FieldSegment[];
  readonly body: boolean;
  /** The value is an address (of a page, a file or a mail), which a page shows less than it shows a text. */
  readonly address: boolean;
}

/** A whole value that is an address: a web, mail or phone link, or a path. */
const ADDRESS = /^(?:(?:https?|mailto|tel):|\.{0,2}\/|#)\S*$/i;

/** Whether a whole value is an address. */
export function isAddress(value: string): boolean {
  return ADDRESS.test(value.trim());
}

/** The address of a Markdown link, which a page does not show. */
const LINK_ADDRESS = /\]\([^()\n]*\)/g;
const NOT_WORD = /[^\p{L}\p{N}]+/gu;

function lettersOf(value: string): string {
  return value.replace(NOT_WORD, '').toLowerCase();
}

/** Whether a text has a letter or a digit, without which it cannot be looked for in a body. */
export function hasWords(text: string): boolean {
  return lettersOf(text) !== '';
}

/**
 * Whether a body holds a text as the page shows it: by its letters and digits alone, with the addresses of links taken
 * out, so that bold text, quotes, list markers and links do not hide it.
 */
export function bodyHolds(body: string, text: string): boolean {
  return (
    fold(body).includes(fold(text)) ||
    (hasWords(text) &&
      lettersOf(body.replace(LINK_ADDRESS, ']')).includes(lettersOf(text)))
  );
}

/** Folds the whitespace and case of a text for comparison. */
function fold(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function walk(
  node: FieldNode,
  value: unknown,
  path: readonly FieldSegment[],
  document: string,
  needle: string,
  matches: TextFieldMatch[],
): void {
  if (node.hidden) return;
  switch (node.kind) {
    case 'string':
    case 'text':
    case 'markdown':
      if (typeof value === 'string' && fold(value).includes(needle))
        matches.push({
          document,
          path,
          body: false,
          address: isAddress(value),
        });
      return;
    case 'list':
      if (!Array.isArray(value)) return;
      for (let index = 0; index < value.length; index += 1)
        walk(
          node.item,
          value[index],
          [...path, index],
          document,
          needle,
          matches,
        );
      return;
    case 'group':
      for (const child of node.fields) {
        if (child.key === undefined) continue;
        walk(
          child,
          getPath(value, [child.key]),
          [...path, child.key],
          document,
          needle,
          matches,
        );
      }
      return;
    case 'union':
      for (const child of branchOf(node, value)?.fields ?? []) {
        if (child.key === undefined) continue;
        walk(
          child,
          getPath(value, [child.key]),
          [...path, child.key],
          document,
          needle,
          matches,
        );
      }
      return;
    default:
      return;
  }
}

/** The string fields of `documents` whose value equals `text` or contains it, in document and field order. A body also
 *  matches when its text does once the Markdown formatting is taken out. */
export function textMatchesOf(
  documents: readonly SearchableDocument[],
  text: string,
): readonly TextFieldMatch[] {
  const needle = fold(text);
  if (needle === '') return [];
  const matches: TextFieldMatch[] = [];
  for (const document of documents) {
    const markdown = isMarkdown(document.format);
    const data = dataOf(markdown, document.value);
    for (const field of document.tree.fields) {
      const key = field.key === undefined ? [] : [field.key];
      walk(
        field,
        getPath(data, key),
        fieldPathOf(markdown, field.key),
        document.key,
        needle,
        matches,
      );
    }
    if (document.tree.body !== undefined) {
      const body = getPath(document.value, ['body']);
      if (typeof body !== 'string') continue;
      if (bodyHolds(body, text))
        matches.push({
          document: document.key,
          path: ['body'],
          body: true,
          address: false,
        });
    }
  }
  return matches;
}
