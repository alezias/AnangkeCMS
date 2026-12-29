// Which documents a rendered page shows. Only what is in `body` counts: its text, with the placeholders and the values of
// the inputs a person reads, and the addresses of its images. A render with markers is searched for them. A page whose
// marker render fails or runs out of markers is searched for the values themselves.

import { type DefaultTreeAdapterMap, parse } from 'parse5';
import type { ProbeToken } from 'preview-protocol';
import { markersIn } from './marker-error.ts';

type ChildNode = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];

/** A shorter value turns up in too many pages by chance to say that a page shows its document. */
export const SHORTEST_VALUE = 4;

/** Elements whose content is not text of the page. A template's content is no child of it, so it is not reached. */
const UNSHOWN = new Set(['script', 'style', 'noscript']);

/** The attributes that hold the address of an image, by element. */
const IMAGE_ATTRIBUTES = new Map([
  ['img', ['src', 'srcset']],
  ['source', ['src', 'srcset']],
  ['image', ['href']],
  ['video', ['poster']],
]);

/** The kinds of input whose value a person does not read. Any other kind, and none, is a text. */
const UNREAD_INPUTS = new Set([
  'hidden',
  'password',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
  'range',
  'color',
  'checkbox',
  'radio',
  'file',
  'image',
]);

export interface ShownParts {
  /** The text of the body, with every run of white space as one space. */
  text: string;
  /** Each piece of text of the body on its own, so that the markers of two elements do not run into one. */
  pieces: string[];
  /** The addresses of the body's images, percent escapes read. */
  images: string;
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function unescaped(address: string): string {
  return address.replace(/%([\da-f]{2})/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

function addressesOf({ tagName, attrs }: Element): string[] {
  const names = IMAGE_ATTRIBUTES.get(tagName);
  return attrs.flatMap(({ name, value }) => {
    if (names?.includes(name)) return [value];
    return name === 'style' ? (value.match(/url\([^)]*\)/g) ?? []) : [];
  });
}

/** The values a person reads that are attributes: a placeholder, and what an input shows. */
function wordsOf({ tagName, attrs }: Element): string[] {
  const type = attrs.find(({ name }) => name === 'type')?.value.toLowerCase();
  const read = tagName === 'input' && !UNREAD_INPUTS.has(type ?? 'text');
  return attrs.flatMap(({ name, value }) =>
    name === 'placeholder' || (read && name === 'value') ? [value] : [],
  );
}

/** The props of an island that only the browser draws: nothing else of it is in the page. */
function propsOf({ tagName, attrs }: Element): string[] {
  const value = (wanted: string) =>
    attrs.find(({ name }) => name === wanted)?.value;
  const props = value('props');
  return tagName === 'astro-island' &&
    value('client') === 'only' &&
    props !== undefined
    ? [props]
    : [];
}

export function shownParts(html: string): ShownParts {
  const text: string[] = [];
  const attributes: string[] = [];
  const images: string[] = [];
  const walk = (nodes: ChildNode[]): void => {
    for (const node of nodes) {
      if (!('tagName' in node)) {
        if (node.nodeName === '#text' && 'value' in node) text.push(node.value);
        continue;
      }
      const props = propsOf(node);
      attributes.push(...wordsOf(node), ...props);
      images.push(...addressesOf(node), ...props);
      if (!UNSHOWN.has(node.tagName)) walk(node.childNodes);
    }
  };
  // A parsed document always has its root and its body, unless it is a frameset.
  const root = parse(html).childNodes.find(
    (node): node is Element => node.nodeName === 'html',
  );
  walk(
    (root?.childNodes ?? []).flatMap((node) =>
      node.nodeName === 'body' && 'childNodes' in node ? node.childNodes : [],
    ),
  );
  return {
    text: collapse([text.join(''), ...attributes].join(' ')),
    pieces: [...text, ...attributes],
    images: unescaped(images.join(' ')),
  };
}

/** The documents whose markers stand in the body. */
export function shownByMarkers(
  html: string,
  tokens: Record<string, ProbeToken>,
): string[] {
  const { pieces, images } = shownParts(html);
  const found = new Set<string>();
  for (const marker of markersIn([...pieces, images].join(' '))) {
    if (Object.hasOwn(tokens, marker))
      found.add((tokens[marker] as ProbeToken).document);
  }
  return [...found].sort();
}

/** A line of Markdown as the page shows its words. Its HTML is read as the page's is: taking tags out by pattern
 *  leaves the halves of nested ones. */
function plainLine(line: string): string {
  const linked = line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  return collapse(
    shownParts(linked)
      .text.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
      .replace(/(?<!\\)[*_`~]/g, '')
      .replace(/\\([!-/:-@[-`{-~])/g, '$1'),
  );
}

const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|svg|avif|tiff)$/i;

/** Whether the images hold the file of a path: by its name without the extension, as a build renames a file to
 *  `name.hash.ext`. */
function holdsFile(images: string, path: string): boolean {
  const file = path.split(/[?#]/, 1)[0] as string;
  const name = file.slice(file.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return name.length >= SHORTEST_VALUE && images.includes(`/${stem}.`);
}

function holds(parts: ShownParts, value: string, kind: ProbeToken['kind']) {
  if (kind === 'markdown') {
    const pictures = [...value.matchAll(/!\[[^\]]*\]\(([^()\s]+)/g)];
    return (
      pictures.some(([, path = '']) => holdsFile(parts.images, path)) ||
      value.split(/\r?\n/).some((line) => {
        const words = plainLine(line);
        return words.length >= SHORTEST_VALUE && parts.text.includes(words);
      })
    );
  }
  if (kind === 'image' || IMAGE_FILE.test(value))
    return holdsFile(parts.images, value);
  const words = collapse(value);
  return words.length >= SHORTEST_VALUE && parts.text.includes(words);
}

/** The documents with a text or an image in the body. `values` holds the value of each token of a render that recorded
 *  them in place of marking them. */
export function shownByValues(
  html: string,
  tokens: Record<string, ProbeToken>,
  values: ReadonlyMap<string, string>,
): string[] {
  const parts = shownParts(html);
  const found = new Set<string>();
  for (const [marker, value] of values) {
    const { document, kind } = tokens[marker] as ProbeToken;
    if (!found.has(document) && holds(parts, value, kind)) found.add(document);
  }
  return [...found].sort();
}
