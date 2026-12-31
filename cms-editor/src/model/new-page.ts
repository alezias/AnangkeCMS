// The pure rules of New page: the kinds it offers, the address a new page will have, what a new page still misses before
// the preview can draw it, and whether the preview, asked for it, showed it.
import {
  collectionName,
  type FieldSegment,
  type FieldTree,
  normalizePagePath,
  permalinkOf,
  type SchemaBody,
  samePage,
  withBase,
} from 'cms-contract';
import { entryOf } from './click-also.ts';
import { creatableCollections, rootTypesOf } from './document-actions.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { missingFields } from './missing.ts';
import { getPath } from './paths.ts';

type SchemaEntry = SchemaBody['collections'][number];

/** A kind of page New page can make: a collection whose documents each have a page of their own. */
export interface PageKind {
  readonly collection: string;
  /** One page of the kind, as the site names it, else the collection's name. */
  readonly name: string;
  /** The address the site declares for its pages. Without one only the site's code says where a page is. */
  readonly permalink: string | undefined;
  /** The types a page of a kind whose root is a union can take; empty for any other kind. */
  readonly types: readonly string[];
}

/** The kinds offered, in the schema's order: the collections a new document can be created in that have a permalink, or
 *  whose entries have pages (`withPages`). */
export function pageKindsOf(
  entries: readonly SchemaEntry[],
  withPages: ReadonlySet<string> = new Set(),
): readonly PageKind[] {
  const creatable = new Set(creatableCollections(entries));
  return entries.flatMap((entry) =>
    creatable.has(entry.name) &&
    (entry.permalink !== undefined || withPages.has(entry.name))
      ? [
          {
            collection: entry.name,
            name: entry.singular ?? collectionName(entry.name, entry.label),
            permalink: entry.permalink,
            types: rootTypesOf(entry),
          },
        ]
      : [],
  );
}

/** The address a page of a kind will have, with the site's base. Undefined for a kind with no permalink: it is not known
 *  before the page exists, and it is never guessed. */
export function newPageAddress(
  kind: PageKind,
  id: string,
  base: string | undefined,
): string | undefined {
  return kind.permalink === undefined
    ? undefined
    : withBase(base, permalinkOf(kind.permalink, id));
}

/** What the names of a document's fields are read from. */
export interface NamedDocument {
  readonly key: string;
  readonly format: Parameters<typeof isMarkdown>[0];
  readonly tree: FieldTree;
  readonly value: unknown;
}

/** The labels of the fields at these paths of a document, each one once. `item` names a row that has no title. */
export function fieldNamesOf(
  document: NamedDocument,
  paths: readonly (readonly FieldSegment[])[],
  labels: {
    readonly item: (position: number) => string;
    readonly address: string;
    readonly join: (trail: readonly string[]) => string;
  },
): readonly string[] {
  const names = paths.map((path) => {
    const { trail } = entryOf(document, path, labels);
    return trail.length === 0 ? '' : labels.join(trail);
  });
  return [...new Set(names)].filter((name) => name !== '');
}

/** The required fields a document leaves empty, by path: while there is one, the preview cannot draw it. */
export function unfilledOf(
  document: NamedDocument,
): readonly (readonly FieldSegment[])[] {
  const markdown = isMarkdown(document.format);
  return missingFields(
    document.tree,
    dataOf(markdown, document.value),
    getPath(document.value, ['body']),
    markdown ? ['data'] : [],
  );
}

/** What the preview shows, as far as the answer to "did the new page show?" reads it. */
export interface PreviewSeen {
  readonly frameLoads: number;
  readonly loading: boolean;
  readonly frameText?: string | undefined;
  readonly path?: string | undefined;
  readonly renderedPath?: string | undefined;
  readonly lastValid: boolean;
  readonly unanswered: boolean;
  readonly noPage?: boolean | undefined;
  readonly renderFailure?: string | undefined;
  readonly pageMissing: boolean;
}

/**
 * What came of asking the preview for `path`, when `loads` pages had been loaded. `shown`: the page was drawn. `elsewhere`:
 * the load ended on another address, on a page that is not there, on an error, or on a page that never answered. Undefined
 * while it is not known.
 */
export function outcomeOf(
  seen: PreviewSeen,
  path: string,
  loads: number,
): 'shown' | 'elsewhere' | undefined {
  if (
    seen.renderedPath !== undefined &&
    samePage(seen.renderedPath, path) &&
    !seen.lastValid
  )
    return 'shown';
  if (seen.frameLoads <= loads || seen.loading || seen.frameText !== undefined)
    return undefined;
  if (seen.unanswered) return 'elsewhere';
  if (seen.path === undefined) return undefined;
  return !samePage(seen.path, path) ||
    seen.noPage === true ||
    seen.renderFailure !== undefined ||
    seen.pageMissing
    ? 'elsewhere'
    : undefined;
}

/** An address as it compares with another: a trailing slash, an encoded letter, a capital, a query and a fragment do not make
 *  another page. */
const comparedAddress = (address: string): string =>
  normalizePagePath(address.replace(/[?#].*$/s, '')).toLowerCase();

/** Whether an address, with the site's base, is that of a page the editor knows: one of the site's fixed pages (named
 *  without the base), or one the preview has shown (with it). */
export function isKnownAddress(
  address: string,
  {
    fixed,
    seen,
    base,
  }: {
    readonly fixed: readonly string[];
    readonly seen: readonly string[];
    readonly base: string | undefined;
  },
): boolean {
  const wanted = comparedAddress(address);
  return [...fixed.map((page) => withBase(base, page)), ...seen].some(
    (page) => comparedAddress(page) === wanted,
  );
}
