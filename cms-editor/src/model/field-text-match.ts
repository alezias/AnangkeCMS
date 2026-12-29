// The text fallback of click-to-field: the string fields of the page's documents whose value equals the clicked text or
// contains it, and the templates and numbers the page could have written the text from. Whitespace is folded and case ignored so the browser's collapsed element text finds a value written across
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

/** A Markdown link, which a page shows by its text: `[text](address)`. */
const LINK = /\[([^[\]\n]*)\]\([^()\n]*\)/gu;
/** An HTML tag, which a page does not show. */
const TAG = /<\/?[A-Za-z][^<>\n]*>/gu;
/**
 * A pair of marks around its text, which a page shows without the marks. A sign opens only before a character that is
 * not a space, and closes only after one, so `2 * 3 * 4` is not formatting. An underscore does not pair inside a word, so
 * `snake_case_names` is not formatting either. Each pattern takes no mark of its own kind inside, so it is linear.
 */
const MARKS = [
  /\*\*(?=[^\s*])([^*\n]*)(?<=[^\s*])\*\*/gu,
  /(?<![\p{L}\p{M}\p{N}])__(?=[^\s_])([^_\n]*)(?<=[^\s_])__(?![\p{L}\p{M}\p{N}])/gu,
  /~~(?=[^\s~])([^~\n]*)(?<=[^\s~])~~/gu,
  /`([^`\n]+)`/gu,
  /\*(?=[^\s*])([^*\n]*)(?<=[^\s*])\*/gu,
  /(?<![\p{L}\p{M}\p{N}])_(?=[^\s_])([^_\n]*)(?<=[^\s_])_(?![\p{L}\p{M}\p{N}])/gu,
];

/** A value with its formatting taken out: links keep their text, and the marks and tags a page does not show are gone.
 *  An address is returned as it is, since its underscores and stars are part of it. */
function unformatted(value: string): string {
  if (isAddress(value)) return value;
  let plain = value.replace(LINK, '$1');
  // A tag can show only once the tag inside it is gone (`<<b>x</b>>`), so tags are taken out until none is left.
  let before: string;
  do {
    before = plain;
    plain = plain.replace(TAG, '');
  } while (plain !== before);
  // A pair that holds another pair (bold italic) waits for the inner one, so the marks are taken out in two rounds.
  for (let round = 0; round < 2; round += 1)
    for (const mark of MARKS) plain = plain.replace(mark, '$1');
  return plain;
}

/** The folded text a comparison reads from a value: with its formatting taken out when that holds `needle`, as
 *  written otherwise. The value itself is not changed. */
function comparedOf(value: string, needle: string): string {
  const plain = fold(unformatted(value));
  return plain.includes(needle) ? plain : fold(value);
}

type Visit = (
  node: FieldNode,
  value: unknown,
  path: readonly FieldSegment[],
) => void;

function walk(
  node: FieldNode,
  value: unknown,
  path: readonly FieldSegment[],
  visit: Visit,
): void {
  if (node.hidden) return;
  switch (node.kind) {
    case 'list':
      if (!Array.isArray(value)) return;
      for (let index = 0; index < value.length; index += 1)
        walk(node.item, value[index], [...path, index], visit);
      return;
    case 'group':
      for (const child of node.fields) {
        if (child.key === undefined) continue;
        walk(child, getPath(value, [child.key]), [...path, child.key], visit);
      }
      return;
    case 'union':
      for (const child of branchOf(node, value)?.fields ?? []) {
        if (child.key === undefined) continue;
        walk(child, getPath(value, [child.key]), [...path, child.key], visit);
      }
      return;
    default:
      visit(node, value, path);
  }
}

/** Visits each value of a document's fields that is not a container; the body is not one of them. */
function walkDocument(document: SearchableDocument, visit: Visit): void {
  const markdown = isMarkdown(document.format);
  const data = dataOf(markdown, document.value);
  for (const field of document.tree.fields) {
    const key = field.key === undefined ? [] : [field.key];
    walk(field, getPath(data, key), fieldPathOf(markdown, field.key), visit);
  }
}

function isText(node: FieldNode): boolean {
  return (
    node.kind === 'string' || node.kind === 'text' || node.kind === 'markdown'
  );
}

/** The string fields of `documents` whose value equals `text` or contains it, in document and field order, as written or
 *  with its formatting taken out. A body also matches when its text does once the Markdown formatting is taken out. */
export function textMatchesOf(
  documents: readonly SearchableDocument[],
  text: string,
): readonly TextFieldMatch[] {
  const needle = fold(text);
  if (needle === '') return [];
  const matches: TextFieldMatch[] = [];
  for (const document of documents) {
    walkDocument(document, (node, value, path) => {
      if (
        isText(node) &&
        typeof value === 'string' &&
        comparedOf(value, needle).includes(needle)
      )
        matches.push({
          document: document.key,
          path,
          body: false,
          address: isAddress(value),
        });
    });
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

/** The string fields of `documents` whose value starts with `text`, as written or with its formatting taken out. A body is
 *  not one of them: only a field starts with a text the site cut short. */
export function textStartsOf(
  documents: readonly SearchableDocument[],
  text: string,
): readonly TextFieldMatch[] {
  const needle = fold(text);
  if (needle === '') return [];
  const matches: TextFieldMatch[] = [];
  for (const document of documents) {
    walkDocument(document, (node, value, path) => {
      if (
        isText(node) &&
        typeof value === 'string' &&
        (fold(unformatted(value)).startsWith(needle) ||
          fold(value).startsWith(needle))
      )
        matches.push({
          document: document.key,
          path,
          body: false,
          address: isAddress(value),
        });
    });
  }
  return matches;
}

const WORD_END = /[\p{L}\p{M}\p{N}]$/u;
const WORD_START = /^[\p{L}\p{M}\p{N}]/u;

/** How closely a value holds a text: 0 when it is the text, as written or with its formatting taken out, 1 when it holds
 *  it as whole words, 2 only as part of a word. A value that does not hold it letter for letter is a body that holds it
 *  through its formatting: whole words. */
export function closenessOf(value: string, text: string): 0 | 1 | 2 {
  const needle = fold(text);
  const whole = comparedOf(value, needle);
  if (whole === needle) return 0;
  let at = whole.indexOf(needle);
  if (at < 0) return 1;
  for (; at >= 0; at = whole.indexOf(needle, at + 1)) {
    const cutBefore =
      WORD_START.test(needle) && WORD_END.test(whole.slice(0, at));
    const cutAfter =
      WORD_END.test(needle) && WORD_START.test(whole.slice(at + needle.length));
    if (!cutBefore && !cutAfter) return 1;
  }
  return 2;
}

/** A place a template fills: `{name}`, `{{name}}`, `%{name}`, `%s` or `%d`. */
const PLACEHOLDER = /%[sd]|%?\{\{[^{}]*\}\}|%?\{[^{}]*\}/;
const LETTER = /\p{L}/u;

/** Whether a text is a template with each of its places filled, as written or with its formatting taken out. */
function fills(template: string, text: string): boolean {
  return (
    filledBy(fold(template), text) ||
    filledBy(fold(unformatted(template)), text)
  );
}

/** Whether a text fills a folded template: its fixed words in order, with something in each place. */
function filledBy(template: string, text: string): boolean {
  const [first = '', ...rest] = template.split(PLACEHOLDER);
  const last = rest.pop();
  if (last === undefined || !LETTER.test([first, ...rest, last].join('')))
    return false;
  const needle = fold(text);
  if (!needle.startsWith(first) || !needle.endsWith(last)) return false;
  let end = first.length;
  for (const part of rest) {
    const at = needle.indexOf(part, end + 1);
    if (at < 0) return false;
    end = at + part.length;
  }
  return needle.length - last.length > end;
}

/** The string fields of `documents` whose value is a template that `text` fills. */
export function filledMatchesOf(
  documents: readonly SearchableDocument[],
  text: string,
): readonly TextFieldMatch[] {
  const matches: TextFieldMatch[] = [];
  for (const document of documents)
    walkDocument(document, (node, value, path) => {
      if (
        isText(node) &&
        typeof value === 'string' &&
        !isAddress(value) &&
        fills(value, text)
      )
        matches.push({
          document: document.key,
          path,
          body: false,
          address: false,
        });
    });
  return matches;
}

/** The currency codes a price is commonly written with. Any three capitals would also take words such as "TOP". */
const CODES =
  'AED|ARS|AUD|BRL|CAD|CHF|CLP|CNY|COP|CZK|DKK|EUR|GBP|HKD|HUF|INR|JPY|KRW|MXN|NOK|NZD|PEN|PLN|SEK|SGD|USD|ZAR';
/** A currency sign with its letters, a percent sign, or one of those codes next to a number or a sign. */
const UNIT = new RegExp(
  `(?:\\b[A-Z]{1,3})?\\p{Sc}|%|(?<![A-Za-z])(?:${CODES})(?=\\s*[-\\u2212\\d\\p{Sc}])|(?<=[\\d\\p{Sc}]\\s*)(?:${CODES})(?![A-Za-z])`,
  'gu',
);
const FORMATTED = /^-?\d(?:[\d.,'\s]*\d)?$/;
const PLAIN = /^-?\d+(?:\.\d+)?$/;

/** The values a formatted number can stand for: none when the text is not one, two when one separator before three
 *  digits can mark thousands or decimals. */
function numbersOf(text: string): readonly number[] {
  const bare = text
    .replace(UNIT, '')
    .replace(/\u2212/g, '-')
    .trim();
  if (!FORMATTED.test(bare)) return [];
  const digits = bare.replace(/['\s]/g, '');
  const whole = Number(digits.replace(/[.,]/g, ''));
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','));
  if (last < 0) return [whole];
  const mark = digits.charAt(last);
  if (digits.indexOf(mark) !== last) return [whole];
  const decimal = Number(
    `${digits.slice(0, last).replace(/[.,]/g, '')}.${digits.slice(last + 1)}`,
  );
  const mixed = digits.includes(mark === '.' ? ',' : '.');
  return mixed || digits.length - last !== 4 ? [decimal] : [whole, decimal];
}

/** The fields of a document that hold the number a formatted text shows, as a number or written plainly. */
export function numberMatchesOf(
  document: SearchableDocument,
  text: string,
): readonly TextFieldMatch[] {
  const values = numbersOf(text);
  const matches: TextFieldMatch[] = [];
  walkDocument(document, (node, value, path) => {
    const held =
      node.kind === 'number'
        ? value
        : isText(node) && typeof value === 'string' && PLAIN.test(value.trim())
          ? Number(value)
          : undefined;
    if (typeof held === 'number' && values.includes(held))
      matches.push({
        document: document.key,
        path,
        body: false,
        address: false,
      });
  });
  return matches;
}
