// The fixed pages that the address book gives no document: a route with no getStaticPaths has no props, so no build
// rule can name one. The editor then picks it from what the page read, and the report asks the editor's own rule.
import { withoutBase } from 'cms-contract';
import type { BundleFacts } from './bundle.ts';
import type { Observed } from './observe.ts';

/** The editor's rule for a page's own document (cms-editor/src/model/page-owner.ts). The command hands it in: the
 *  renderer does not import the editor. */
export type OwnDocumentRule = (
  path: string,
  documents: readonly string[],
  permalinks: ReadonlyMap<string, string>,
) => string | undefined;

export interface Pair {
  document: string;
  /** The page asked for the document by name while it rendered. */
  named: boolean;
}

/** By the path of the address book, the document the editor picks for each such page that rendered. */
export function pairFixedPages(
  facts: BundleFacts,
  { book, renders }: Observed,
  ownDocument: OwnDocumentRule,
): Map<string, Pair> {
  const fixed = new Set(
    facts.routes
      .filter((route) => !route.dynamic)
      .map((route) => route.pattern),
  );
  const permalinks = new Map(
    Object.entries(facts.settings?.settings.collections ?? {}).flatMap(
      ([name, { permalink }]) =>
        typeof permalink === 'string' ? [[name, permalink] as const] : [],
    ),
  );
  const samples = book.routes.flatMap((route) => route.samples);
  const pairs = new Map<string, Pair>();
  for (const { path, route, own } of book.addresses) {
    const read = renders.get(path)?.documents;
    if (own || !fixed.has(route) || !read) continue;
    const document = ownDocument(
      withoutBase(facts.base, path),
      read,
      permalinks,
    );
    if (document === undefined) continue;
    const named = samples.some(
      (sample) => sample.path === path && sample.named.includes(document),
    );
    pairs.set(path, { document, named });
  }
  return pairs;
}
