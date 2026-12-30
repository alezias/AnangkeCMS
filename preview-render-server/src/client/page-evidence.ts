// What the page shows of its content now, as the page map's evidence: the positions of a marker render that still hold,
// the texts that moved from theirs, and the marks the site put on the page.
import type { ProbeKind, ProbePictures, ProbeToken } from 'preview-protocol';

import {
  childReader,
  fold,
  isFolded,
  isHidden,
  type LocatedField,
  type Locator,
  landmarkOf,
  resolveLocator,
  samePath,
  shownHash,
  showsValue,
} from './locate.ts';
import {
  type Evidence,
  type Field,
  type PageContent,
  push,
} from './page-nodes.ts';
import { addressedPictures } from './page-pictures.ts';

/** What the bridge knows of the page's positions. */
export interface Positions {
  tokens: Readonly<Record<string, ProbeToken>>;
  located: ReadonlyMap<string, LocatedField>;
  /** Whether an element still shows what was located there. */
  trusted(element: Element, locator: Locator, token: ProbeToken): boolean;
  /** The field's value now, when it was edited after the probe ran; else undefined. */
  edited?(token: ProbeToken): unknown;
  /** The field that a `data-cms` mark names. */
  marked?(mark: string): Field | undefined;
  /** The fields that are found by the address of a picture. */
  pictures?: ProbePictures | undefined;
}

/** A position of a Markdown body: the element that shows the text of its first block. */
export interface Body extends Field {
  element: Element;
  /** The body starts with a list. */
  list?: true | undefined;
  /** The body starts with a quote. */
  quote?: true | undefined;
  /** The elements that show a mark of the document's end of body, and whether the body shows nothing after each one's
   *  block. */
  ends?: readonly { element: Element; last: boolean }[] | undefined;
}

/** Finds the deepest elements that show a text, as `matchText` does. The texts are read once, for the first one. */
function textFinder(
  all: () => readonly Element[],
): (text: string | undefined) => readonly Element[] {
  let index: Map<string, Element[]> | undefined;
  return (text) => {
    if (!index) {
      index = new Map();
      const texts = new Map<Element, string>();
      const elements = all();
      for (const element of elements)
        texts.set(element, fold(element.textContent));
      for (const element of elements) {
        const own = texts.get(element);
        // Most elements of a page can have no text, and none is looked for by that.
        if (
          !own ||
          Array.from(element.children).some((one) => texts.get(one) === own)
        )
          continue;
        push(index, own, element);
      }
    }
    return index.get(text as string) ?? [];
  };
}

/** Finds the elements with a position's tag name and landmark that show what the field says now: what the probe had
 *  there, or for an edited field its new value. For the probe's words the elements of a tag are read once per kind. */
function twinFinder(
  all: () => readonly Element[],
): (kind: ProbeKind, locator: Locator, value: unknown) => readonly Element[] {
  const read = new Map<string, Map<number, Element[]>>();
  const asProbed = (
    kind: ProbeKind,
    { tagName, words }: Locator,
  ): readonly Element[] => {
    const key = `${kind}:${tagName}`;
    let byWords = read.get(key);
    if (!byWords) {
      byWords = new Map();
      read.set(key, byWords);
      for (const element of all())
        if (element.tagName === tagName)
          push(byWords, shownHash(element, kind), element);
    }
    // A position that showed no text has no words, and no element is kept under none.
    return byWords.get(words as number) ?? [];
  };
  return (kind, locator, value) => {
    const shows = (element: Element): boolean =>
      value === undefined
        ? shownHash(element, kind) === locator.words
        : showsValue(element, kind, value);
    const candidates =
      value === undefined
        ? asProbed(kind, locator)
        : all().filter(
            (element) => element.tagName === locator.tagName && shows(element),
          );
    // As `textFinder` does, a wrapper is not taken for another element that shows the text of one in it.
    return candidates.filter(
      (element) =>
        landmarkOf(element) === locator.landmark &&
        !Array.from(element.children).some(shows),
    );
  };
}

/** The element that a person sees for one that has a value: a `<source>` has no box, its picture or player has. */
function seenOf(element: Element): Element {
  const player = element.localName === 'source' && element.parentElement;
  if (!player) return element;
  return (
    (player.localName === 'picture' && player.querySelector('img')) || player
  );
}

/** Whether a picture shows another of its files at this width. Its first source that fits the width is the one in use, or
 *  its image when none does. */
function isUnused(holder: Element, win: Window): boolean {
  const picture = holder.closest('picture');
  // An image has no `media`: it fits every width.
  const used =
    picture &&
    Array.from(picture.children).find(
      (one) => win.matchMedia((one as HTMLSourceElement).media ?? '').matches,
    );
  return !!used && used !== holder;
}

/** The evidence that a page holds, by the positions of its last marker render. */
export function evidenceOf(
  doc: Document,
  { tokens, located, trusted, edited, marked, pictures }: Positions,
): Required<Pick<PageContent, 'evidence' | 'doubted' | 'head' | 'markdown'>> & {
  bodies: Body[];
} {
  const evidence: Evidence[] = [];
  const doubted: (Field & { element: Element })[] = [];
  const head: Field[] = [];
  const markdown = new Set<string>();
  const bodies: Body[] = [];
  const ends: { document: string; element: Element; last: boolean }[] = [];
  /** The text positions that no longer hold, beside one of their token that does: each is looked for on its own. */
  const lost: (Field & {
    kind: ProbeKind;
    locator: Locator;
    value: unknown;
  })[] = [];
  let elements: Element[] | undefined;
  const all = (): Element[] =>
    (elements ??= Array.from(doc.body.getElementsByTagName('*')));
  const find = textFinder(all);
  const childrenOf = childReader();
  for (const [token, { locators, shown, head: isHead }] of located) {
    const entry = tokens[token];
    if (!entry) continue;
    const { document, path, kind, end } = entry;
    // The mark at the end of a body says where the body stops, and is no position of it.
    if (end) {
      for (const locator of locators) {
        const element = resolveLocator(doc, locator, childrenOf);
        if (element && !locator.attribute && trusted(element, locator, entry))
          ends.push({ document, element, last: end === 'last' });
      }
      continue;
    }
    const isBody = kind === 'markdown' && String(path) === 'body';
    if (entry.frontmatter || isBody) markdown.add(document);
    if (isHead) head.push({ document, path });
    let found = false;
    let foundText = false;
    const lostTexts: Locator[] = [];
    for (const locator of locators) {
      const isText = !locator.attribute && !locator.presence;
      const holder = resolveLocator(doc, locator, childrenOf);
      if (!holder || !trusted(holder, locator, entry)) {
        if (holder) doubted.push({ document, path, element: seenOf(holder) });
        if (isText) lostTexts.push(locator);
        continue;
      }
      const element = seenOf(holder);
      found = true;
      foundText ||= isText;
      const { presence = 'text', attribute } = locator;
      if (isBody && !attribute)
        bodies.push({
          document,
          path,
          element,
          list: entry.list,
          quote: entry.quote,
        });
      evidence.push({
        document,
        path,
        element,
        presence,
        attribute,
        source: 'marker',
        ...(presence === 'picture' &&
          isUnused(holder, doc.defaultView as Window) && { unused: true }),
      });
    }
    if (kind !== 'string' && kind !== 'link') continue;
    const value = edited?.(entry);
    // Positions come in page order: a lost one can stand before the one that holds.
    if (foundText)
      for (const locator of lostTexts)
        lost.push({ document, path, kind, locator, value });
    // A text that is on the page once is found wherever it stands. The probe's text of an edited field is old, and
    // another element can show it now.
    if (found || value !== undefined) continue;
    const [element, other] = find(shown);
    if (element && !other)
      evidence.push({
        document,
        path,
        element,
        presence: 'text',
        source: 'marker',
        searched: true,
      });
  }
  for (const element of doc.body.querySelectorAll('[data-cms]')) {
    const field = marked?.(element.getAttribute('data-cms') as string);
    if (field)
      evidence.push({ ...field, element, presence: 'text', source: 'mark' });
  }
  // A template that compares a value draws another shape around one place in the marker render, and leaves the others
  // as they are.
  const twinsOf = twinFinder(all);
  for (const { document, path, kind, locator, value } of lost) {
    // An element where a marker's text holds is that position's place in the marker render, so not the lost one.
    const [element, other] = twinsOf(kind, locator, value).filter(
      (twin) =>
        !evidence.some(
          (one) =>
            one.element === twin &&
            ((one.source === 'marker' &&
              one.presence === 'text' &&
              !one.searched) ||
              (one.document === document && samePath(one.path, path))),
        ),
    );
    if (element && !other)
      evidence.push({
        document,
        path,
        element,
        presence: 'text',
        source: 'marker',
        searched: true,
      });
  }
  for (const { holder, ...found } of addressedPictures(
    doc.body,
    pictures,
    evidence,
    seenOf,
  ))
    evidence.push({
      ...found,
      presence: 'picture',
      source: 'address',
      ...(isUnused(holder, doc.defaultView as Window) && { unused: true }),
    });
  for (const body of bodies) {
    const own = ends.filter((one) => one.document === body.document);
    if (own.length > 0) body.ends = own;
  }
  return { evidence, doubted, head, markdown, bodies };
}

/** Whether a person sees nothing of an element: it is hidden, or a text for screen readers only, cut to a point. */
export function isUnseen(element: Element): boolean {
  if (isHidden(element)) return true;
  // An element with no box of its own is as visible as what it holds.
  if (element.getClientRects().length === 0) return false;
  const { width, height } = element.getBoundingClientRect();
  return width <= 1 && height <= 1 && !element.querySelector('img, svg');
}

/** Whether an element is in a panel that something on the page opens: a closed `<details>`, one with `hidden`, or one that a
 *  script has folded to no height or width. What has no box of its own can leave the element around it flat, so a flat one
 *  then says nothing. */
export function isInClosedPanel(element: Element): boolean {
  let node = element.getClientRects().length ? element : null;
  while (node && !isFolded(node)) node = node.parentElement;
  return !!(node ?? element.closest('details:not([open]), [hidden]'));
}

/** The nearest element around one, or itself, that a person sees. */
export function visibleAncestor(element: Element): Element {
  let node = element;
  while (node.parentElement && isUnseen(node)) node = node.parentElement;
  return node;
}
