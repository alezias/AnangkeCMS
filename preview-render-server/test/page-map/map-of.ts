// The page map of a real render in a real browser, from the positions of its marker render, as the bridge builds it.
import {
  isObject,
  type ProbeResult,
  type RenderResponse,
} from 'preview-protocol';
import { inject } from 'vitest';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
  showsProbeText,
  showsValue,
} from '../../src/client/locate.ts';
import { evidenceOf, isUnseen } from '../../src/client/page-evidence.ts';
import { bothWays } from './page-of.ts';

/** Draws a render in a frame of its own, with the site's styles and without its scripts. */
const draw = async (html: string): Promise<Window & typeof globalThis> => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const script of page.querySelectorAll(
    'script:not([type="application/json"], [type="application/ld+json"])',
  )) {
    // Its place counts: a position is a chain of indexes.
    script.replaceWith(page.createElement('script'));
  }
  const base = page.createElement('base');
  base.href = inject('baseUrl');
  page.head.prepend(base);
  const frame = document.createElement('iframe');
  frame.width = '1280';
  frame.height = '900';
  const loaded = new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
  });
  frame.srcdoc = `<!doctype html>${page.documentElement.outerHTML}`;
  document.body.append(frame);
  await loaded;
  return frame.contentWindow as Window & typeof globalThis;
};

const valueAt = (value: unknown, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (at, key) =>
      Array.isArray(at) || isObject(at)
        ? (at as Record<string | number, unknown>)[key]
        : undefined,
    value,
  );

/** What the map reads of a marker render. */
export type Marked = Pick<RenderResponse, 'html'> & {
  own?: RenderResponse['own'] | undefined;
  probe?: Pick<ProbeResult, 'tokens' | 'references' | 'skipped'> | undefined;
};

/** The map of a render, by the positions of a marker render. `drafts` are the documents the render has unsaved, and
 *  `hidden` says which elements a person does not see. */
export async function mapOf(
  now: Pick<RenderResponse, 'html'> | undefined,
  marked: Marked | undefined,
  drafts: Record<string, unknown> = {},
  hidden: (element: Element) => boolean = isUnseen,
) {
  if (!now || !marked) throw new Error('no render of the page');
  const win = await draw(now.html);
  const tokens = marked.probe?.tokens ?? {};
  const located = buildLocators(win, marked.html, tokens);
  const hashes = hashPositions(
    win,
    now.html,
    [...located.values()].flatMap(({ locators }) => locators),
    marked.html,
  );
  const found = evidenceOf(win.document, {
    tokens,
    located,
    trusted: (element, locator, { kind, document: key, path }) => {
      const hash = hashes.get(elementKey(locator.tagName, locator.indexes));
      if (kind === 'image' || kind === 'markdown') return hash !== undefined;
      const value = valueAt(drafts[key], path);
      return (
        hash === elementHash(element) &&
        (showsProbeText(element, kind, locator) ||
          showsValue(element, kind, value, locator.attribute))
      );
    },
  });
  const map = bothWays({
    ...found,
    body: win.document.body,
    references: marked.probe?.references ?? [],
    own: marked.own?.document,
    hidden,
  });
  const fields = [
    ...Object.values(tokens),
    ...Object.entries(marked.probe?.skipped ?? {}).flatMap(([key, list]) =>
      list.map((path) => ({ document: key, path })),
    ),
  ];
  return { map, evidence: found.evidence, fields };
}
