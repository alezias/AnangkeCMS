// The site's schema, read when the editor starts and shared by the All site content tree and the page's name. A successful
// answer is kept; a failure is not, so the next call reads again (the tree's "Try again" reads it again this way). The
// permalinks of its collections, the site's fixed pages, the documents its settings file's pages name, its base and the origin of
// its live address are in signals, empty until a read succeeds.
import { effect, type ReadonlySignal, signal } from '@preact/signals';
import {
  collectionOfKey,
  type NameContext,
  type SchemaBody,
} from 'cms-contract';
import type { ApiResult } from '../api/api.ts';

export interface SiteSchema {
  /** Reads the schema, or shares the read on its way, or answers with the kept successful answer. */
  load(): Promise<ApiResult<SchemaBody>>;
  /** The permalink template of each collection that has one, by collection name. */
  readonly permalinks: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The paths of the site's pages with no parameter. */
  readonly fixedPages: ReadonlySignal<readonly string[]>;
  /** The document the settings file's `pages` names for each address, by address without the base. */
  readonly pageDocuments: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The site's `base`, undefined for a site at the root. */
  readonly base: ReadonlySignal<string | undefined>;
  /** The origin of the address the live site is served at, when the site names one. */
  readonly liveOrigin: ReadonlySignal<string | undefined>;
  /** The schema's collections by name: a document's switch reads its collection's entry. Empty until a read succeeds. */
  readonly entries: ReadonlySignal<ReadonlyMap<string, CollectionEntry>>;
  /** What names a document beside its own values: the settings file's label and its collection's entry. Reading it in a
   *  render or a computed signal subscribes to the schema. */
  contextOf(key: string): NameContext;
}

type CollectionEntry = SchemaBody['collections'][number];

function originOfAddress(address: string | undefined): string | undefined {
  if (address === undefined || !URL.canParse(address)) return undefined;
  return new URL(address).origin;
}

/** The permalink template of each collection of a schema answer that has one, by collection name. A template is written
 *  without the site's base. */
export function permalinksOf(body: SchemaBody): ReadonlyMap<string, string> {
  return new Map(
    body.collections.flatMap((entry) =>
      entry.permalink === undefined
        ? []
        : [[entry.name, entry.permalink] as const],
    ),
  );
}

/**
 * Calls `schema.load()` each time `ready` turns true. The first read at start may answer while the site is still being built,
 * and nothing else would read again; a kept successful answer makes the later calls read nothing.
 */
export function loadWhenReady(
  schema: SiteSchema,
  ready: ReadonlySignal<boolean>,
): void {
  effect(() => {
    if (ready.value) void schema.load();
  });
}

export function createSiteSchema(
  read: () => Promise<ApiResult<SchemaBody>>,
): SiteSchema {
  const permalinks = signal<ReadonlyMap<string, string>>(new Map());
  const fixedPages = signal<readonly string[]>([]);
  const pageDocuments = signal<ReadonlyMap<string, string>>(new Map());
  const base = signal<string | undefined>(undefined);
  const liveOrigin = signal<string | undefined>(undefined);
  const entries = signal<ReadonlyMap<string, CollectionEntry>>(new Map());
  const documentLabels = signal<ReadonlyMap<string, string>>(new Map());
  let kept: Promise<ApiResult<SchemaBody>> | undefined;

  function onAnswer(answer: ApiResult<SchemaBody>): ApiResult<SchemaBody> {
    if (answer.ok) {
      entries.value = new Map(
        answer.body.collections.map((entry) => [entry.name, entry]),
      );
      permalinks.value = permalinksOf(answer.body);
      fixedPages.value = answer.body.fixedPages ?? [];
      pageDocuments.value = new Map(Object.entries(answer.body.pages ?? {}));
      documentLabels.value = new Map(
        Object.entries(answer.body.documents ?? {}).flatMap(
          ([key, { label }]) =>
            label === undefined ? [] : [[key, label] as const],
        ),
      );
      base.value = answer.body.base;
      liveOrigin.value = originOfAddress(answer.body.siteUrl);
    } else kept = undefined;
    return answer;
  }

  return {
    load() {
      if (kept === undefined)
        kept = read().then(onAnswer, (reason: unknown) => {
          kept = undefined;
          throw reason;
        });
      return kept;
    },
    permalinks,
    fixedPages,
    pageDocuments,
    base,
    liveOrigin,
    entries,
    contextOf(key) {
      const collection = collectionOfKey(key);
      const entry =
        collection === undefined ? undefined : entries.value.get(collection);
      return {
        label: documentLabels.value.get(key),
        collectionLabel: entry?.label,
        entry,
      };
    },
  };
}
