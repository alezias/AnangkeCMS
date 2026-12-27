// What the page shows of its content now, as the page map's evidence: the positions of a marker render that still hold,
// the texts that moved from theirs, and the marks the site put on the page.
import type { ProbeToken } from 'preview-protocol';

import {
  isHidden,
  type LocatedField,
  type Locator,
  matchText,
  resolveLocator,
} from './locate.ts';
import type { Evidence, Field, PageContent } from './page-nodes.ts';

/** What the bridge knows of the page's positions. */
export interface Positions {
  tokens: Readonly<Record<string, ProbeToken>>;
  located: ReadonlyMap<string, LocatedField>;
  /** Whether an element still shows what was located there. */
  trusted(element: Element, locator: Locator, token: ProbeToken): boolean;
  /** The field that a `data-cms` mark names. */
  marked?(mark: string): Field | undefined;
}

/** The evidence that a page holds, by the positions of its last marker render. */
export function evidenceOf(
  doc: Document,
  { tokens, located, trusted, marked }: Positions,
): Required<Pick<PageContent, 'evidence' | 'doubted' | 'head' | 'markdown'>> {
  const evidence: Evidence[] = [];
  const doubted: (Field & { element: Element })[] = [];
  const head: Field[] = [];
  const markdown = new Set<string>();
  for (const [token, { locators, text, head: isHead }] of located) {
    const entry = tokens[token];
    if (!entry) continue;
    const { document, path, kind } = entry;
    if (entry.frontmatter) markdown.add(document);
    if (isHead) head.push({ document, path });
    let found = false;
    for (const locator of locators) {
      const element = resolveLocator(doc, locator);
      if (!element) continue;
      if (!trusted(element, locator, entry)) {
        doubted.push({ document, path, element });
        continue;
      }
      found = true;
      evidence.push({
        document,
        path,
        element,
        presence: locator.presence ?? 'text',
        attribute: locator.attribute,
        source: 'marker',
      });
    }
    // A text that is on the page once is found wherever it stands.
    if (found || text === undefined || (kind !== 'string' && kind !== 'link'))
      continue;
    const [element, other] = matchText(doc, text);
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
  return { evidence, doubted, head, markdown };
}

/** Whether a person sees nothing of an element: it is hidden, or a text for screen readers only, cut to a point. */
export function isUnseen(element: Element): boolean {
  if (isHidden(element)) return true;
  // An element with no box of its own is as visible as what it holds.
  if (element.getClientRects().length === 0) return false;
  const { width, height } = element.getBoundingClientRect();
  return width <= 1 && height <= 1 && !element.querySelector('img, svg');
}
