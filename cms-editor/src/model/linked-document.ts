// The document a clicked link points to: the one whose page is at the link's address, when that can be told. The address is
// resolved from the previewed page as a browser would, and only one of this site counts: the preview's origin or the live
// site's, under the site's base. Then the settings file's `pages` and the permalinks and names say whose page it is.
import { underBase, withoutBase } from 'cms-contract';
import { ownDocumentOf, samePage } from './page-owner.ts';

/** What the editor knows of the previewed page and of the site's addresses. */
export interface LinkedPage {
  /** The preview frame's address, for its origin. */
  readonly frameSrc: string | undefined;
  /** The previewed page's path, with the site's base. */
  readonly path: string | undefined;
  readonly base: string | undefined;
  readonly liveOrigin: string | undefined;
  /** The settings file's `pages`: each address, without the base, to the document it shows. */
  readonly pages: ReadonlyMap<string, string>;
  readonly documents: readonly string[];
  readonly permalinks: ReadonlyMap<string, string>;
}

export function linkedDocumentOf(
  href: string | undefined,
  {
    frameSrc,
    path,
    base,
    liveOrigin,
    pages,
    documents,
    permalinks,
  }: LinkedPage,
): string | undefined {
  // A link with only a query or a fragment, or with nothing, is not a link to another page.
  if (href === undefined || /^\s*([#?]|$)/.test(href)) return undefined;
  if (path === undefined || !URL.canParse(path, frameSrc)) return undefined;
  const here = new URL(path, frameSrc);
  if (!URL.canParse(href, here)) return undefined;
  const url = new URL(href, here);
  if (url.origin !== here.origin && url.origin !== liveOrigin) return undefined;
  if (underBase(base, url.pathname) !== url.pathname) return undefined;
  const address = withoutBase(base, url.pathname);
  for (const [named, key] of pages) if (samePage(named, address)) return key;
  return ownDocumentOf(address, documents, permalinks);
}
