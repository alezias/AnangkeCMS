// The address above the preview and its back arrow: the pages the preview has shown in this session, and the parts of
// the address of the page on screen. The preview is on another origin, so the editor keeps its own list; nothing is
// stored. Pure.
import { withoutBase } from 'cms-contract';
import { decodeSegment, normalizePagePath, samePage } from './page-owner.ts';

/** Paths as the preview names them, with the site's base. */
export interface PageHistory {
  /** The pages gone through, the one on screen last: the back arrow walks this list. */
  readonly trail: readonly string[];
  /** Every page shown, also those gone back from: their addresses may be links. */
  readonly seen: readonly string[];
}

export const NO_HISTORY: PageHistory = { trail: [], seen: [] };

/** The history after the preview shows a page. A reload of the page, or the same page again, adds no step. */
export function pageShownIn(history: PageHistory, path: string): PageHistory {
  const last = history.trail.at(-1);
  const again = last !== undefined && samePage(last, path);
  return {
    trail: [...(again ? history.trail.slice(0, -1) : history.trail), path],
    seen: [...history.seen.filter((page) => !samePage(page, path)), path],
  };
}

/** The history without an address that shows no page. */
export function pageGoneFrom(history: PageHistory, path: string): PageHistory {
  const trail: string[] = [];
  for (const page of history.trail) {
    const last = trail.at(-1);
    if (samePage(page, path) || (last !== undefined && samePage(last, page)))
      continue;
    trail.push(page);
  }
  return {
    trail,
    seen: history.seen.filter((page) => !samePage(page, path)),
  };
}

/** The page one step back from the address the preview is on or on its way to, when there is one. From an address that
 *  is not the last page shown, as one with no page, that is the last page itself. */
export function backPageOf(
  history: PageHistory,
  current: string,
): string | undefined {
  const last = history.trail.at(-1);
  return last !== undefined && samePage(last, current)
    ? history.trail.at(-2)
    : last;
}

/** The history once the back arrow goes to a page of it: the steps after that page are dropped. */
export function wentBackTo(history: PageHistory, page: string): PageHistory {
  const at = history.trail
    .map((step) => samePage(step, page))
    .lastIndexOf(true);
  return { trail: history.trail.slice(0, at + 1), seen: history.seen };
}

const withoutQuery = (path: string): string => path.replace(/[?#].*$/s, '');

/** The pages whose addresses may be links, by normalized address, each as it is asked for without the base: the site's
 *  fixed pages, and the pages the preview has shown. */
export function knownPagesOf(
  fixed: readonly string[],
  seen: readonly string[],
  base: string | undefined,
): ReadonlyMap<string, string> {
  const pages = [
    ...seen.map((path) => withoutQuery(withoutBase(base, path))),
    ...fixed,
  ];
  return new Map(pages.map((page) => [normalizePagePath(page), page]));
}

/** One part of the address: its words, and the page it leads to when it is a link. */
export interface TrailPart {
  readonly name: string;
  readonly page?: string | undefined;
  /** The page on screen. */
  readonly current: boolean;
}

/** The address of a page (its path without the base) as the home name and the path's parts, decoded. A part is a link
 *  only when its address is a known page, and the page on screen never is. */
export function trailOf(
  path: string,
  known: ReadonlyMap<string, string>,
  home: string,
): readonly TrailPart[] {
  const segments = withoutQuery(path)
    .split('/')
    .filter((segment) => segment !== '');
  return [home, ...segments.map(decodeSegment)].map((name, at) => {
    const current = at === segments.length;
    const address = normalizePagePath(`/${segments.slice(0, at).join('/')}`);
    return { name, current, page: current ? undefined : known.get(address) };
  });
}
