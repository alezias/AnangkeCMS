// The click-to-field locator. It parses a probe render's HTML, records where
// each token appears (the chain of child-element indexes from body to the
// element that owns the text or the attribute, plus its tag name), and resolves
// those locators in the live DOM. Loaded as a separate chunk on the first
// probe, so the bridge entry stays within its size budget.
import type {
  FieldPath,
  Landmark,
  ProbeKind,
  ProbeToken,
} from 'preview-protocol';
import { PROBE_NUMBER_BASE, probeToken } from 'preview-protocol';

/** A token the bridge must locate, by the chain of child-element indexes from
 *  body to the owning element, plus that element's tag name and, when the token
 *  came from an attribute, that attribute's name. */
export interface Locator {
  indexes: number[];
  tagName: string;
  attribute?: string;
  /** The hash (`wordsHash`, or `linkHash` for a link) of what the element or the attribute showed in the probe,
   *  without tokens. Missing when nothing is left. */
  words?: number;
  /** True when `words` counts the digits too: the probe showed no number token there. */
  digits?: boolean;
  /** The landmark element that holds the position. Missing when none does. */
  landmark?: Landmark;
}

/** What the probe HTML says about one token. */
export interface LocatedField {
  /** The locators of the token in the body (empty when it is head-only). */
  locators: Locator[];
  /** True when the token was found only in the head (metadata, not shown). */
  head: boolean;
  /** The owning element's visible text without tokens, for the string fallback. */
  text?: string;
}

const ATTRIBUTES = [
  'src',
  'srcset',
  'href',
  'alt',
  'title',
  'aria-label',
  'value',
  'content',
];

const LANDMARKS = 'header, nav, main, aside, footer';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** The token key that a run of digits stands for, or undefined when it is a number of the site's own. */
function numberKeyOf(
  digits: string,
  tokens: Record<string, ProbeToken>,
): string | undefined {
  const value = Number(digits);
  if (value < PROBE_NUMBER_BASE) return undefined;
  const key = probeToken(value - PROBE_NUMBER_BASE);
  return Object.hasOwn(tokens, key) ? key : undefined;
}

/** The token keys that appear in `text`: `xcms…x` tokens and number tokens. */
function tokenKeysIn(
  text: string,
  tokens: Record<string, ProbeToken>,
): string[] {
  const keys: string[] = [];
  for (const match of text.matchAll(/xcms([0-9a-z]+)x/gi)) {
    const key = `xcms${(match[1] as string).toLowerCase()}x`;
    if (Object.hasOwn(tokens, key)) keys.push(key);
  }
  for (const match of text.matchAll(/\d+/g)) {
    const key = numberKeyOf(match[0], tokens);
    if (key !== undefined) keys.push(key);
  }
  return keys;
}

/** The text with whitespace folded. */
export function fold(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** The text with every token (string or number) removed and whitespace folded. */
function stripTokens(text: string, tokens: Record<string, ProbeToken>): string {
  return fold(
    text
      .replace(/xcms[0-9a-z]+x/gi, '')
      .replace(/\d{9,}/g, (digits) =>
        numberKeyOf(digits, tokens) === undefined ? digits : '',
      ),
  );
}

/** A 32-bit hash (FNV-1a) of a text with whitespace folded. */
function textHash(source: string): number {
  const text = fold(source);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

/** What an element shows: the attribute's value, or its text. The content of a `<noscript>` is left out of the text:
 *  it is raw text in a page that runs scripts, and elements in a parsed render. */
function contentOf(element: Element, attribute?: string): string {
  if (attribute !== undefined) return element.getAttribute(attribute) ?? '';
  let text = element.textContent ?? '';
  for (const { textContent } of Array.from(
    element.querySelectorAll('noscript'),
  ))
    text = text.replace(textContent ?? '', '');
  return text;
}

/** The hash of an element's text with whitespace folded. A short hash stands in for the text itself, so a position's
 *  check needs one number and not a copy of the page. */
export function elementHash(element: Element): number {
  return textHash(contentOf(element));
}

/** Text reduced to its letters and digits, case ignored. */
function letters(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

/** The hash of a text's letters, with its digits or without them. */
export function wordsHash(text: string, digits = false): number {
  const plain = letters(text);
  return textHash(digits ? plain : plain.replace(/\p{N}/gu, ''));
}

/** The hash of a link's address as the site wrote it, without the token the probe put after it. */
export function linkHash(text: string): number {
  return textHash(text.replace(/(?:#|%23)?xcms[0-9a-z]+x/gi, ''));
}

/** Whether the element shows what the probe had at the same position. Every letter must agree: `Alpha` is not
 *  `Alpha Beta`. The digits must agree too, unless the probe showed a number token there. A link's address is compared
 *  as it is. */
export function showsProbeText(
  element: Element,
  kind: ProbeKind,
  { attribute, words, digits }: Locator,
): boolean {
  if (words === undefined) return true;
  const content = contentOf(element, attribute);
  return (
    words === (kind === 'link' ? linkHash(content) : wordsHash(content, digits))
  );
}

/** Whether the element shows the value a field has in the draft. It tells apart two fields that swapped places in a
 *  sorted list, where the page and its render agree but the position now holds the other field.
 *  - A string is looked for by its first 40 letters and digits, without the markup the site may have rendered
 *    (images, link targets, HTML tags, entities). A string with no letter or digit at all cannot be told apart.
 *  - A number is looked for by its digits, a link by the end of its href without the fragment.
 *  - An image or a Markdown block is not compared. */
export function showsValue(
  element: Element,
  kind: ProbeKind,
  value: unknown,
  attribute?: string,
): boolean {
  const content = contentOf(element, attribute);
  switch (kind) {
    case 'string': {
      if (typeof value !== 'string' || value.trim() === '') return false;
      const plain = value.replace(
        /!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)|<\/?[a-z][^>]*>|&#?\w+;/gi,
        ' ',
      );
      return letters(content).includes(letters(plain).slice(0, 40));
    }
    case 'number':
      return Number.isFinite(value) && content.includes(String(value));
    case 'link': {
      if (typeof value !== 'string') return false;
      const target = (value.split('#')[0] ?? '').trim().toLowerCase();
      const href = element.getAttribute(attribute ?? 'href') ?? '';
      const current = (href.split('#')[0] ?? '').trim().toLowerCase();
      return target !== '' && current.endsWith(target);
    }
    case 'image':
    case 'markdown':
      return true;
  }
}

/** The key of a position: its tag name and index chain. */
export function elementKey(tagName: string, indexes: number[]): string {
  return `${tagName}:${indexes.join('.')}`;
}

/** The chain of child-element indexes from `body` to `element`. Empty when the
 *  element is not under the body. */
export function indexesOf(body: Element, element: Element): number[] {
  const chain: number[] = [];
  let node: Element = element;
  while (node !== body) {
    const parent = node.parentElement;
    if (!parent) return [];
    chain.push(Array.prototype.indexOf.call(parent.children, node));
    node = parent;
  }
  return chain.reverse();
}

/** The outermost landmark around an element: a menu's `<nav>` inside the site's `<header>` is in the header, and an
 *  article's own `<header>` inside `<main>` is in the main part. */
function landmarkOf(element: Element): Landmark | undefined {
  let found: Element | undefined;
  for (let node: Element | null = element; node; node = node.parentElement)
    if (node.matches(LANDMARKS)) found = node;
  return found?.localName as Landmark | undefined;
}

/** Parses the probe HTML and locates every token of `tokens` that appears in
 *  the body or the head. A token found in the body carries its locators and
 *  `head: false`; one found only in the head is `head: true`; one found nowhere
 *  (a value that decided a branch, or text the site transformed past the token)
 *  has no locators and `head: false`. */
export function buildLocators(
  win: Window & typeof globalThis,
  html: string,
  tokens: Record<string, ProbeToken>,
): Map<string, LocatedField> {
  const doc = new win.DOMParser().parseFromString(html, 'text/html');
  const located = new Map<string, LocatedField>();
  const headTokens = new Set<string>();
  const numbers = Object.keys(tokens)
    .filter((key) => tokens[key]?.kind === 'number')
    .map((key) =>
      String(PROBE_NUMBER_BASE + Number.parseInt(key.slice(4, -1), 36)),
    );

  const record = (token: string, owner: Element, attribute?: string): void => {
    const field: LocatedField = located.get(token) ?? {
      locators: [],
      head: false,
    };
    located.set(token, field);
    const content = contentOf(owner, attribute);
    const text = stripTokens(content, tokens);
    // A site can format a number token (`1,000,000,007`), so it is looked for in the letters and digits alone.
    const shown = letters(content.replace(/xcms[0-9a-z]+x/gi, ' '));
    const digits = !numbers.some((number) => shown.includes(number));
    const landmark = landmarkOf(owner);
    field.locators.push({
      indexes: indexesOf(doc.body, owner),
      tagName: owner.tagName,
      ...(attribute === undefined ? {} : { attribute }),
      ...(text === ''
        ? {}
        : tokens[token]?.kind === 'link'
          ? { words: linkHash(content) }
          : { words: wordsHash(text, digits), ...(digits ? { digits } : {}) }),
      ...(landmark === undefined ? {} : { landmark }),
    });
    const visible = stripTokens(owner.textContent ?? '', tokens);
    if (visible) field.text ??= visible;
  };

  const visit = (node: Node, inHead: boolean): void => {
    const place = (text: string, owner: Element, attribute?: string): void => {
      for (const token of tokenKeysIn(text, tokens)) {
        if (inHead) headTokens.add(token);
        else record(token, owner, attribute);
      }
    };
    if (node.nodeType === TEXT_NODE && node.parentElement)
      place(node.nodeValue ?? '', node.parentElement);
    if (node.nodeType !== ELEMENT_NODE) return;
    const element = node as Element;
    const names = element
      .getAttributeNames()
      .filter((name) => name.startsWith('data-'));
    for (const name of [...ATTRIBUTES, ...names])
      place(element.getAttribute(name) ?? '', element, name);
    for (const child of Array.from(element.childNodes)) visit(child, inHead);
  };

  for (const child of Array.from(doc.body.childNodes)) visit(child, false);
  for (const child of Array.from(doc.head.childNodes)) visit(child, true);

  for (const token of Object.keys(tokens)) {
    if (located.has(token)) continue;
    located.set(token, {
      locators: [],
      head: headTokens.has(token),
    });
  }
  return located;
}

/** Follows a locator's indexes from body; the element must keep its tag name.
 *  Undefined when the chain breaks or the tag no longer matches. */
export function resolveLocator(
  doc: Document,
  locator: Locator,
): Element | undefined {
  let node: Element = doc.body;
  for (const index of locator.indexes) {
    const next = node.children[index];
    if (next === undefined) return undefined;
    node = next as Element;
  }
  return node.tagName === locator.tagName ? node : undefined;
}

/** Whether two renders have the same child elements at every level on the way to a position. When they do not, the
 *  same indexes can reach another element: a template that branches on a value renders another shape for a token. */
function sameShape(a: Element, b: Element, indexes: number[]): boolean {
  const tags = (element: Element): string =>
    Array.from(element.children, (child) => child.tagName).join();
  let [left, right]: (Element | undefined)[] = [a, b];
  for (const index of indexes) {
    if (!left || !right || tags(left) !== tags(right)) return false;
    left = left.children[index];
    right = right.children[index];
  }
  return true;
}

/** The hash of the text that each position has in a render's HTML, by position key. A position is left out, so it is
 *  never trusted, when its element is missing from that render or has another tag name there, or when the probe's
 *  HTML, where the position was found, has another shape on the way to it. */
export function hashPositions(
  win: Window & typeof globalThis,
  html: string,
  locators: Iterable<Locator>,
  probeHtml: string,
): Map<string, number> {
  const parser = new win.DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const probe = parser.parseFromString(probeHtml, 'text/html');
  const hashes = new Map<string, number>();
  for (const locator of locators) {
    const element = resolveLocator(doc, locator);
    if (
      element !== undefined &&
      sameShape(doc.body, probe.body, locator.indexes)
    )
      hashes.set(
        elementKey(locator.tagName, locator.indexes),
        elementHash(element),
      );
  }
  return hashes;
}

/** The deepest elements whose visible text exactly equals `text`, for the
 *  string fallback. One match focuses, several are listed, none says so. */
export function matchText(doc: Document, text: string): Element[] {
  return Array.from(doc.body.getElementsByTagName('*')).filter(
    (element) =>
      fold(element.textContent) === text &&
      !Array.from(element.children).some(
        (child) => fold(child.textContent) === text,
      ),
  );
}

/** Whether one element is itself hidden: the `hidden` attribute, computed `display: none` or `visibility: hidden`, or
 *  no layout box (no client rects, or a zero-size box). */
function isElementHidden(element: Element): boolean {
  const html = element as HTMLElement;
  if (html.hidden === true) return true;
  const style = element.ownerDocument?.defaultView?.getComputedStyle(element);
  if (style?.display === 'none' || style?.visibility === 'hidden') return true;
  if (html.getClientRects().length === 0) return true;
  const box = html.getBoundingClientRect();
  return box.width === 0 && box.height === 0;
}

/** Whether an element is hidden: any of the hidden rules on it or an ancestor, or inside a closed `<details>` (its
 *  content outside the `<summary>`). The `<details>` element itself stays visible through its `<summary>`. */
export function isHidden(element: Element): boolean {
  let node: Element | null = element;
  while (node) {
    if (isElementHidden(node)) return true;
    if (
      node.tagName === 'DETAILS' &&
      node !== element &&
      !(node as HTMLDetailsElement).open
    ) {
      const summary = node.querySelector(':scope > summary');
      if (summary === null || !summary.contains(element)) return true;
    }
    node = node.parentElement;
  }
  return false;
}

/** The nearest ancestor (or the element itself) that is not hidden. */
export function visibleAncestor(element: Element): Element {
  let node: Element = element;
  while (node.parentElement && isHidden(node)) node = node.parentElement;
  return node;
}

/** Whether two field paths name the same field. */
export function samePath(a: FieldPath, b: FieldPath): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

/** How near a relative `other` is to the field at `path`: the length of the path to the list item or group that holds
 *  both, or 0 when it is not a relative. Another item of a list is none, and neither is a field that shares only the
 *  document (for a Markdown document, its frontmatter). */
export function nearness(path: FieldPath, other: FieldPath): number {
  let depth = 0;
  while (depth < path.length && path[depth] === other[depth]) depth++;
  const root = path[0] === 'data' ? 1 : 0;
  return typeof path[depth] === 'string' && depth > root ? depth : 0;
}

/** The elements that hold the text of one Markdown block. */
const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, th, td, pre';

/** The top element of a rendered body's first block, from the element that shows its text: the list of an item, the table
 *  of a cell, or the block itself. With `list`, the body starts with a list, whose items can hold paragraphs. The
 *  element's parent is the body's container. */
export function firstBlock(element: Element, list?: boolean): Element {
  const block = element.closest(list ? 'li' : TEXT_BLOCKS) ?? element;
  return (
    (block.matches('li, th, td') && block.closest('ul, ol, table')) || block
  );
}

/** The Markdown block around a clicked element, no larger than `within`. */
export function blockOf(element: Element, within: Element): Element {
  const block = element.closest(TEXT_BLOCKS);
  return block !== null && within.contains(block) ? block : within;
}

/** A block's text with whitespace folded, and the position of `caret` in it when the block holds it. */
export function blockText(
  block: Element,
  caret: Pick<CaretPosition, 'offsetNode' | 'offset'> | null | undefined,
): { text: string; offset?: number } {
  const text = fold(block.textContent);
  const node = caret?.offsetNode;
  if (node?.nodeType !== TEXT_NODE || !block.contains(node)) return { text };
  const before = block.ownerDocument.createRange();
  before.setStart(block, 0);
  // A render between the click and its answer can have made the text shorter.
  before.setEnd(
    node,
    Math.min(caret?.offset ?? 0, node.nodeValue?.length ?? 0),
  );
  // The mark keeps a space at the end from being cut off.
  const offset = fold(`${before}|`).length - 1;
  return { text, offset: Math.min(offset, text.length) };
}
