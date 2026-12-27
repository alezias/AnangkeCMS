// The click-to-field locator. It parses a probe render's HTML, records where
// each token appears (the chain of child-element indexes from body to the
// element that owns the text or the attribute, plus its tag name), and resolves
// those locators in the live DOM. Loaded as a separate chunk on the first
// probe, so the bridge entry stays within its size budget.
import {
  type FieldPath,
  type Landmark,
  PROBE_EXCLUDE_CAP,
  type ProbeKind,
  type ProbeOptions,
  type ProbeToken,
} from 'preview-protocol';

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
  /** The landmark element that holds the position. Missing when none does. */
  landmark?: Landmark;
  /** How the value is present there. Missing for a visible text. */
  presence?: Exclude<Presence, 'text'>;
}

/** How a value is present in an element. A label is a text that shows only in place of a picture or on demand. A carrier
 *  proves that the page reads the value and shows it to nobody. */
export type Presence = 'text' | 'picture' | 'label' | 'carrier';

/** What the probe HTML says about one token. */
export interface LocatedField {
  /** The locators of the token in the body (empty when it is head-only). */
  locators: Locator[];
  /** True when the token was found only in the head (metadata, not shown). */
  head: boolean;
  /** The owning element's visible text without tokens, for the string fallback. */
  text?: string;
  /** The same for an element that shows the field: around an attribute that only carries it, the text is another's. */
  shown?: string;
}

const ATTRIBUTES = [
  'src',
  'srcset',
  'href',
  'alt',
  'title',
  'aria-label',
  'value',
  'placeholder',
  'content',
];

/** How a value is present at a position. An address that only contains the value, among other text, carries it. */
function presenceOf(
  owner: Element,
  attribute: string | undefined,
  content: string,
  kind: ProbeKind | undefined,
): Presence {
  switch (attribute) {
    case undefined:
      return owner.closest('script, style, template, noscript')
        ? 'carrier'
        : 'text';
    case 'alt':
    case 'title':
    case 'aria-label':
    case 'placeholder':
      return 'label';
    case 'src':
    case 'srcset':
      return kind === 'image' || kind === 'link' ? 'picture' : 'carrier';
    case 'href':
      return (kind === 'link'
        ? /^[^?]*#xcms\w+x$/i
        : /^(# |(mailto|tel):[^?]*)xcms\w+x$/i
      ).test(content)
        ? 'picture'
        : 'carrier';
    case 'value':
      return owner.tagName === 'INPUT' &&
        READ_INPUTS.test((owner as HTMLInputElement).type)
        ? 'text'
        : 'carrier';
    default:
      return 'carrier';
  }
}

/** The kinds of input whose value a person reads. */
const READ_INPUTS = /^(submit|button|reset|text|search|email|url|tel|number)$/;

const LANDMARKS = 'header, nav, main, aside, footer';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** The token keys that appear in `text`. */
function tokenKeysIn(
  text: string,
  tokens: Record<string, ProbeToken>,
): string[] {
  const keys: string[] = [];
  for (const match of text.matchAll(/xcms([0-9a-z]+)x/gi)) {
    const key = `xcms${(match[1] as string).toLowerCase()}x`;
    if (Object.hasOwn(tokens, key)) keys.push(key);
  }
  return keys;
}

/** The text with whitespace folded. */
export function fold(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** The text with every token removed and whitespace folded. */
function stripTokens(text: string): string {
  return fold(text.replace(/xcms[0-9a-z]+x/gi, ''));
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

/** The hash of a text's letters and digits. */
export function wordsHash(text: string): number {
  return textHash(letters(text));
}

/** The hash of a link's address as the site wrote it, without the token the probe put after it. */
export function linkHash(text: string): number {
  return textHash(text.replace(/(?:#|%23)?xcms[0-9a-z]+x/gi, ''));
}

/** Whether the element shows what the probe had at the same position. Every letter and digit must agree: `Alpha` is not
 *  `Alpha Beta`. A link's address is compared as it is. */
export function showsProbeText(
  element: Element,
  kind: ProbeKind,
  { attribute, words }: Locator,
): boolean {
  return (
    words === undefined ||
    words ===
      (kind === 'link' ? linkHash : wordsHash)(contentOf(element, attribute))
  );
}

/** Whether the element shows the value a field has in the draft. It tells apart two fields that swapped places in a
 *  sorted list, where the page and its render agree but the position now holds the other field.
 *  - A string is looked for by its first 40 letters and digits, without the markup the site may have rendered
 *    (images, link targets, HTML tags, entities). A string with no letter or digit at all cannot be told apart.
 *  - A link is looked for by the end of its href without the fragment. Of a value that is one Markdown link, the
 *    address counts.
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
    case 'link': {
      if (typeof value !== 'string') return false;
      const address = /^\[[^\]]*\]\((.*)\)$/.exec(value)?.[1] ?? value;
      const target = (address.split('#')[0] ?? '').trim().toLowerCase();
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

  const record = (token: string, owner: Element, attribute?: string): void => {
    const field: LocatedField = located.get(token) ?? {
      locators: [],
      head: false,
    };
    located.set(token, field);
    const content = contentOf(owner, attribute);
    const text = stripTokens(content);
    const landmark = landmarkOf(owner);
    const presence = presenceOf(owner, attribute, content, tokens[token]?.kind);
    field.locators.push({
      indexes: indexesOf(doc.body, owner),
      tagName: owner.tagName,
      ...(attribute === undefined ? {} : { attribute }),
      ...(text === ''
        ? {}
        : tokens[token]?.kind === 'link'
          ? { words: linkHash(content) }
          : { words: wordsHash(text) }),
      ...(landmark === undefined ? {} : { landmark }),
      ...(presence === 'text' ? {} : { presence }),
    });
    const visible = stripTokens(owner.textContent ?? '');
    if (!visible) return;
    field.text ??= visible;
    if (presence === 'text' || (presence === 'picture' && attribute === 'href'))
      field.shown ??= visible;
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

/** The tag names of the elements under `body`, in document order. What a `<noscript>` holds is left out, since a page
 *  that runs scripts holds it as text. */
function tagsOf(win: Window & typeof globalThis, html: string): string {
  const { body } = new win.DOMParser().parseFromString(html, 'text/html');
  return Array.from(body.getElementsByTagName('*'))
    .filter((element) => !element.parentElement?.closest('noscript'))
    .map((element) => element.tagName)
    .join();
}

/** The options of one more probe, when the probe's page has other elements than the render: a token changed what the
 *  page does (an icon name that is not found, for example). They add to `options` the fields whose token is in neither
 *  the body nor the head, of a document that has another field in the body. Undefined when the two pages agree, when no
 *  field is left to exclude, or when there are more than one probe may exclude. */
export function excludeUnlocated(
  win: Window & typeof globalThis,
  html: { probe: string; render: string },
  tokens: Record<string, ProbeToken>,
  located: Map<string, LocatedField>,
  options: ProbeOptions | undefined,
): ProbeOptions | undefined {
  if (tagsOf(win, html.probe) === tagsOf(win, html.render)) return undefined;
  // By field: a field with several tokens is located when any of them is.
  const fields = new Map<string, { token: ProbeToken; found: boolean }>();
  for (const [key, token] of Object.entries(tokens)) {
    const id = JSON.stringify([token.document, token.path]);
    const place = located.get(key);
    fields.set(id, {
      token,
      found:
        fields.get(id)?.found === true ||
        place?.head === true ||
        (place?.locators.length ?? 0) > 0,
    });
  }
  const exclude = new Map(Object.entries(options?.exclude ?? {}));
  let added = false;
  // A document with no field in the body is one the page reads and does not show, also when the head names one of its
  // fields: its fields stay, so that this is still said of them.
  const shownDocuments = new Set(
    Object.entries(tokens)
      .filter(([key]) => (located.get(key)?.locators.length ?? 0) > 0)
      .map(([, token]) => token.document),
  );
  for (const { token, found } of fields.values()) {
    if (found || !shownDocuments.has(token.document)) continue;
    exclude.set(token.document, [
      ...(exclude.get(token.document) ?? []),
      token.path,
    ]);
    added = true;
  }
  return added && [...exclude.values()].flat().length <= PROBE_EXCLUDE_CAP
    ? { ...options, exclude: Object.fromEntries(exclude) }
    : undefined;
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
  // It has no box of its own, and what it holds has: Astro wraps each island in one.
  if (style?.display === 'contents') return false;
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
 *  document: in a `frontmatter`, the `data` that every path starts with. */
export function nearness(
  path: FieldPath,
  other: FieldPath,
  frontmatter?: boolean,
): number {
  let depth = 0;
  while (depth < path.length && path[depth] === other[depth]) depth++;
  return typeof path[depth] === 'string' && depth > (frontmatter ? 1 : 0)
    ? depth
    : 0;
}
