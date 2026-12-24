// The site's schema, read when the editor starts and shared by the All content tree and the page's name. A successful
// answer is kept; a failure is not, so the next call reads again (the tree's "Try again" reads it again this way). The
// permalinks of its collections, the site's fixed pages and its base are in signals, empty until a read succeeds.
import { effect, type ReadonlySignal, signal } from '@preact/signals';
import { type SchemaBody, withoutBase } from 'cms-contract';
import type { ApiResult } from '../api/api.ts';

export interface SiteSchema {
  /** Reads the schema, or shares the read on its way, or answers with the kept successful answer. */
  load(): Promise<ApiResult<SchemaBody>>;
  /** The permalink template of each collection that has one, by collection name. */
  readonly permalinks: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The paths of the site's pages with no parameter. */
  readonly fixedPages: ReadonlySignal<readonly string[]>;
  /** The site's `base`, undefined for a site at the root. */
  readonly base: ReadonlySignal<string | undefined>;
}

/** The permalink template of each collection of a schema answer that has one, by collection name, without the site's base:
 *  as the pages are compared. */
export function permalinksOf(body: SchemaBody): ReadonlyMap<string, string> {
  return new Map(
    body.collections.flatMap((entry) =>
      entry.permalink === undefined
        ? []
        : [[entry.name, withoutBase(body.base, entry.permalink)] as const],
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
  const base = signal<string | undefined>(undefined);
  let kept: Promise<ApiResult<SchemaBody>> | undefined;

  function onAnswer(answer: ApiResult<SchemaBody>): ApiResult<SchemaBody> {
    if (answer.ok) {
      permalinks.value = permalinksOf(answer.body);
      fixedPages.value = answer.body.fixedPages ?? [];
      base.value = answer.body.base;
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
    base,
  };
}
