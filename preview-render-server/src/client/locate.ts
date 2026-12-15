// The click-to-field locator. It parses a probe render's HTML, records where
// each token appears (the chain of child-element indexes from body to the
// element that owns the text or the attribute, plus its tag name), and resolves
// those locators in the live DOM. Loaded as a separate chunk on the first
// probe, so the bridge entry stays within its size budget.
import type { FieldPath, ProbeKind, ProbeToken } from 'preview-protocol';
import { PROBE_NUMBER_BASE, probeToken } from 'preview-protocol';

/** A token the bridge must locate, by the chain of child-element indexes from
 *  body to the owning element, plus that element's tag name and, when the token
 *  came from an attribute, that attribute's name. */
export interface Locator {
  indexes: number[];
  tagName: string;
  attribute?: string;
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

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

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
    const value = Number(match[0]);
    if (value >= PROBE_NUMBER_BASE) {
      const key = probeToken(value - PROBE_NUMBER_BASE);
      if (Object.hasOwn(tokens, key)) keys.push(key);
    }
  }
  return keys;
}

/** The text with every token (string or number) removed and whitespace folded. */
function stripTokens(text: string): string {
  return text
    .replace(/xcms[0-9a-z]+x/gi, '')
    .replace(/\d{9,}/g, (digits) =>
      Number(digits) >= PROBE_NUMBER_BASE ? '' : digits,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text folded for comparison: whitespace collapsed and case ignored. */
function fold(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Whether the element still shows a value of this kind, before its locator is
 *  used for a click or a scroll. Image and Markdown locations rely on the tag
 *  check alone; links compare the href without its fragment; a string or text
 *  contains the current value (or its first 40 characters when longer); a
 *  number contains its digits. */
export function matchesValue(
  element: Element,
  kind: ProbeKind,
  value: unknown,
  attribute?: string,
): boolean {
  const content =
    attribute === undefined
      ? (element.textContent ?? '')
      : (element.getAttribute(attribute) ?? '');
  switch (kind) {
    case 'string': {
      if (typeof value !== 'string') return false;
      const first = value.length > 40 ? value.slice(0, 40) : value;
      const needle = fold(first);
      return needle !== '' && fold(content).includes(needle);
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
      return fold(content).includes(String(value));
    }
    case 'link': {
      if (typeof value !== 'string') return false;
      const target = fold(value.split('#')[0] ?? '');
      if (target === '') return false;
      const href = element.getAttribute(attribute ?? 'href');
      if (href === null) return false;
      const current = fold(href.split('#')[0] ?? '');
      return current.endsWith(target);
    }
    case 'image':
    case 'markdown':
      return true;
  }
}

/** The chain of child-element indexes from `body` to `element`. Empty when the
 *  element is not under the body. */
function indexesOf(body: Element, element: Element): number[] {
  const chain: number[] = [];
  let node: Element = element;
  while (node !== body) {
    const parent = node.parentElement;
    if (!parent) return [];
    const index = Array.prototype.indexOf.call(parent.children, node);
    if (index < 0) return [];
    chain.push(index);
    node = parent;
  }
  return chain.reverse();
}

/** Records `text` (the element's visible text without tokens) on a field, once. */
function recordText(field: LocatedField, element: Element): void {
  if (field.text !== undefined) return;
  const stripped = stripTokens(element.textContent ?? '');
  if (stripped !== '') field.text = stripped;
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

  const record = (
    token: string,
    owner: Element | null,
    attribute?: string,
  ): void => {
    if (owner === null) return;
    let field = located.get(token);
    if (field === undefined) {
      field = { locators: [], head: false };
      located.set(token, field);
    }
    field.locators.push({
      indexes: indexesOf(doc.body, owner),
      tagName: owner.tagName,
      ...(attribute === undefined ? {} : { attribute }),
    });
    recordText(field, owner);
  };

  const visit = (node: Node, inHead: boolean): void => {
    if (node.nodeType === TEXT_NODE) {
      const text = node.nodeValue ?? '';
      for (const token of tokenKeysIn(text, tokens)) {
        if (inHead) headTokens.add(token);
        else record(token, node.parentElement);
      }
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    const element = node as Element;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      for (const token of tokenKeysIn(value, tokens)) {
        if (inHead) headTokens.add(token);
        else record(token, element, name);
      }
    }
    for (const attribute of Array.from(element.attributes)) {
      if (!attribute.name.startsWith('data-')) continue;
      for (const token of tokenKeysIn(attribute.value, tokens)) {
        if (inHead) headTokens.add(token);
        else record(token, element, attribute.name);
      }
    }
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

/** The deepest elements whose visible text exactly equals `text`, for the
 *  string fallback. One match focuses, several are listed, none says so. */
export function matchText(doc: Document, text: string): Element[] {
  const folded = (value: string | null) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  return Array.from(doc.body.getElementsByTagName('*')).filter(
    (element) =>
      folded(element.textContent) === text &&
      !Array.from(element.children).some(
        (child) => folded(child.textContent) === text,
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
