// Where the preview goes when a document opens, from the server's answer about the document's page. Paths are without the
// site's base. Pure.
import { ownDocumentOf, samePage } from 'cms-contract';
import type { ShownFields } from './field-map.ts';
import { ownPagePathOf } from './page-memory.ts';

/** How a document was opened: from All site content, or from anywhere else that is not the page itself or its list. */
export type OpenedFrom = 'content' | 'elsewhere';

/** Whether the probe located a field of a document in the body of the page on screen. */
export function isLocated(
  key: string,
  evidence: ShownFields | undefined,
): boolean {
  return (evidence?.documents.get(key)?.body.length ?? 0) > 0;
}

/**
 * Whether the page on screen shows a document: the probe located a field of it in the body. When the probe does not know,
 * because it has not answered or did not look for every field, a page that reads the document counts.
 */
export function pageShows(
  key: string,
  evidence: ShownFields | undefined,
  reads: readonly string[],
): boolean {
  if (isLocated(key, evidence)) return true;
  const found = evidence?.documents.get(key);
  if (
    found !== undefined &&
    found.allocated.length > 0 &&
    found.skipped.length === 0
  )
    return false;
  return reads.includes(key);
}

/**
 * The page to take the preview to when a document opened, or undefined to stay. `page` is the document's page. From All
 * site content a document goes to a page of its own; any other stays on a page that shows it.
 */
export function pageToShow({
  key,
  opened,
  page,
  current,
  named,
  permalinks,
  shows,
}: {
  readonly key: string;
  readonly opened: OpenedFrom;
  readonly page: string;
  readonly current: string;
  readonly named: ReadonlyMap<string, string>;
  readonly permalinks: ReadonlyMap<string, string>;
  readonly shows: boolean;
}): string | undefined {
  if (samePage(page, current)) return undefined;
  const own =
    ownPagePathOf(key, named, permalinks) !== undefined ||
    ownDocumentOf(page, [key], permalinks) === key;
  return (opened === 'content' && own) || !shows ? page : undefined;
}
