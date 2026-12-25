// What the report and the draft both read from the facts of a bundle and what was observed in it.
import { withoutBase } from 'cms-contract';
import { pageRoutes } from '../book/claims.ts';
import type { RouteRecord } from '../manifest/types.ts';
import type { BundleFacts } from './bundle.ts';
import type { Observed } from './observe.ts';

/** An address of the address book as the settings file writes one: without the site's base, and unescaped. */
export function siteAddress(base: string, path: string): string {
  const address = withoutBase(base, path);
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

/** The keys of the entries of one collection. */
export function entriesOf(facts: BundleFacts, collection: string): string[] {
  return facts.documents
    .map((document) => document.key)
    .filter((key) => key.startsWith(`${collection}/`));
}

/** The dynamic page routes with no getStaticPaths: their pages are rendered on demand, so no list has them. */
export function onDemandRoutes(routes: RouteRecord[]): string[] {
  return pageRoutes(routes)
    .filter((route) => route.dynamic && !route.hasStaticPaths)
    .map((route) => route.pattern);
}

/** Whether every route was listed and every page asked for was rendered. Without it, a document that was found at no
 *  address is not known to have no page. */
export function isComplete({ book, problems }: Observed): boolean {
  return (
    book.state === 'complete' &&
    book.failed.length === 0 &&
    problems.length === 0
  );
}

/** The documents read by name on every sampled page of every route: none when fewer than two routes were sampled. */
export function sitewideDocuments({ book }: Observed): string[] {
  const samples = book.routes.flatMap((route) => route.samples);
  const sampledRoutes = book.routes.filter((route) => route.samples.length > 0);
  const [first, ...rest] = samples;
  if (!first || sampledRoutes.length < 2) return [];
  return [...new Set(first.named)].filter((key) =>
    rest.every((sample) => sample.named.includes(key)),
  );
}
