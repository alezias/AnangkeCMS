// The document a page is about, from what the render saw. The first rule that
// finds exactly one document wins:
//   pages: the settings file names it for this address;
//   props: the one collection entry in the props of getStaticPaths;
//   read:  an entry read by name while the page rendered, whose id matches a param;
//   param: an entry of a collection getStaticPaths read whole, matching a param.
// When none does, the one the address book holds for the address, under the rule the book found it by.
// A paginated page is about its list, so only the settings file gives it one.
import { pageEntriesOf, settingsManifestSchema } from 'preview-contract';
import { isObject, type OwnDocument } from 'preview-protocol';
import type { DocumentRecord } from '../manifest/types.ts';
import { isDataProxy } from '../overlay/data-proxy.ts';
import { entryKey, splitKey } from '../overlay/keys.ts';
import { discoveredDocuments } from './discover.ts';
import { pathSegments } from './match-route.ts';

/** What a page render knows about its address and its getStaticPaths. */
export interface PageEvidence {
  /** The segments of the URL path after the site's base. */
  address: string[];
  params: Record<string, string | undefined>;
  /** The props of the matched path; empty for a page with no getStaticPaths. */
  props: Record<string, unknown>;
  /** The collections that getStaticPaths read whole. */
  pathCollections: string[];
  /** For a page whose getStaticPaths read none: the collections that the listing of the routes read, and the params of
   *  every address of the page's route. */
  kept?: {
    collections: string[];
    routeParams: Array<Record<string, string | undefined>>;
  };
}

/** A language folder, the first part of an id such as `en/about` or `pt-BR/about`. */
const LANGUAGE = /^[a-z]{2}(?:-(?:[a-z]{2}|[a-z]{4}|\d{3}))?$/i;

/** The forms of an id that an address may show, the strictest first. */
const FORMS: Array<(id: string) => string | undefined> = [
  (id) => id,
  (id) => {
    const [first = '', ...rest] = id.split('/');
    return rest.length > 0 && LANGUAGE.test(first) ? rest.join('/') : undefined;
  },
  (id) => id.slice(id.lastIndexOf('/') + 1),
];

/** The one key whose id is among `values`. The strictest form that matches
 *  decides, and within it the id of the most folders; a tie decides nothing. */
function matchOf(
  keys: Iterable<string>,
  values: ReadonlySet<string>,
): string | undefined {
  const all = [...keys];
  for (const form of FORMS) {
    let best: string[] = [];
    let depth = 0;
    for (const key of all) {
      const split = splitKey(key);
      const value = split && form(split.id);
      if (value === undefined || !values.has(value)) continue;
      const parts = value.split('/').length;
      if (parts > depth) {
        best = [key];
        depth = parts;
      } else if (parts === depth) best.push(key);
    }
    if (best.length > 0) return best.length === 1 ? best[0] : undefined;
  }
  return undefined;
}

/** Every form of the keys' ids that an address may show. */
export function idForms(keys: Iterable<string>): Set<string> {
  const forms = new Set<string>();
  for (const key of keys) {
    const split = splitKey(key);
    if (split === undefined) continue;
    for (const form of FORMS) {
      const value = form(split.id);
      if (value !== undefined) forms.add(value);
    }
  }
  return forms;
}

/** Whether a URL path shows the id of an entry: in one of its parts, or in what is left from one of them on. */
export function shownBy(pathname: string): (key: string) => boolean {
  // Every path is under the root.
  const segments = pathSegments(pathname, '/') as string[];
  const values = new Set([
    ...segments,
    ...segments.map((_, index) => segments.slice(index).join('/')),
  ]);
  return (key) => [...idForms([key])].some((form) => values.has(form));
}

/** Whether a route parameter shows one of these id forms. Without one, no render of the address can find its own
 *  document by a name or a parameter. */
export function paramsShow(
  params: PageEvidence['params'],
  forms: ReadonlySet<string>,
): boolean {
  return paramValues(params).some((value) => forms.has(value));
}

/** Each param value, and all of them in order (`fr/about` for `[lang]/[slug]`). */
function paramValues(params: PageEvidence['params']): string[] {
  const values = Object.values(params).filter(
    (value): value is string => value !== undefined,
  );
  return [...values, values.join('/')];
}

/** The key of a collection entry, if the value is one. A data module is not
 *  looked into: reading it would count as the page reading the file. */
function keyOfEntry(value: unknown): string | undefined {
  if (!isObject(value) || isDataProxy(value)) return undefined;
  const { collection, id, data } = value;
  return typeof collection === 'string' &&
    typeof id === 'string' &&
    isObject(data)
    ? entryKey(collection, id)
    : undefined;
}

/** The keys of the entries in the props: the props themselves, or their direct values. */
function propKeys(props: Record<string, unknown>): string[] {
  const own = keyOfEntry(props);
  if (own !== undefined) return [own];
  if (isDataProxy(props)) return [];
  const keys = Object.values(props)
    .map(keyOfEntry)
    .filter((key) => key !== undefined);
  return [...new Set(keys)];
}

/** Whether the props hold the `page` that `paginate()` passes. */
export function isPaginated(props: Record<string, unknown>): boolean {
  if (isDataProxy(props)) return false;
  const { page } = props;
  return (
    isObject(page) &&
    !isDataProxy(page) &&
    Array.isArray(page.data) &&
    typeof page.currentPage === 'number' &&
    typeof page.lastPage === 'number'
  );
}

/** The settings file's `pages` of the build (its parsed settings.json, or undefined without one): each document by its
 *  address, written as the segments of a request read, so a slash at the end or an escaped letter makes no difference. */
export function declaredPagesOf(manifest: unknown): Map<string, string> {
  if (manifest === undefined) return new Map();
  const { settings } = settingsManifestSchema.parse(manifest);
  return new Map(
    pageEntriesOf(settings).flatMap(([address, { document }]) =>
      document === undefined
        ? []
        : [[(pathSegments(address, '/') ?? []).join('/'), document] as const],
    ),
  );
}

/** The collection that stands for what a route's getStaticPaths did not read, as on a site that keeps it in a module: the
 *  one with an entry for every address of the route, which has two or more. None, or several, decide nothing. */
function keptCollections(
  { collections, routeParams }: NonNullable<PageEvidence['kept']>,
  built: DocumentRecord[] | undefined,
  overlay: Record<string, unknown>,
): string[] {
  if (routeParams.length < 2) return [];
  // The names come with a request: one that is no collection, such as a document's key, has no entries.
  const fitting = [...new Set(collections)].filter((collection) => {
    const forms = idForms(
      discoveredDocuments([collection], built, overlay).filter(
        (key) => splitKey(key)?.collection === collection,
      ),
    );
    return routeParams.every((params) => paramsShow(params, forms));
  });
  return fitting.length === 1 ? fitting : [];
}

export function ownDocumentOf({
  evidence: { address, params, props, pathCollections, kept },
  pages,
  named,
  built,
  overlay,
  booked,
}: {
  evidence: PageEvidence;
  /** declaredPagesOf the build. */
  pages: ReadonlyMap<string, string>;
  /** Entries read by name while the page rendered. */
  named: Iterable<string>;
  /** documents.json, if the build wrote it. */
  built: DocumentRecord[] | undefined;
  overlay: Record<string, unknown>;
  /** What the address book holds for this address and route. */
  booked?: OwnDocument | undefined;
}): OwnDocument | undefined {
  const builtKeys = new Set(built?.map((document) => document.key));
  const exists = (key: string) =>
    Object.hasOwn(overlay, key) ? overlay[key] !== null : builtKeys.has(key);
  // A name that is no document is a typo or a deleted entry, so the evidence of the render decides.
  const declared = pages.get(address.join('/'));
  if (declared !== undefined && exists(declared))
    return { document: declared, rule: 'pages' };
  if (isPaginated(props)) return undefined;
  const values = paramValues(params);

  const inProps = propKeys(props).filter(exists);
  const fromProps =
    inProps.length === 1
      ? inProps[0]
      : matchOf(
          inProps,
          new Set([
            ...values,
            // Also a folder that is part of the route, as in `fr/[slug]`.
            ...address.map((_, index) => address.slice(index).join('/')),
          ]),
        );
  if (fromProps !== undefined) return { document: fromProps, rule: 'props' };

  const inParams = new Set(values);
  const read = matchOf(named, inParams);
  if (read !== undefined) return { document: read, rule: 'read' };

  const listed = matchOf(
    discoveredDocuments(
      kept ? keptCollections(kept, built, overlay) : pathCollections,
      built,
      overlay,
    ),
    inParams,
  );
  if (listed !== undefined) return { document: listed, rule: 'param' };
  // The book is of the saved site: a draft may have deleted its document since.
  return booked && exists(booked.document) ? booked : undefined;
}
