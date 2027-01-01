// The report on a bundle: the level of each collection and what is missing for the next one, what the pages read, and
// what is not known. The levels are those of docs/own-site.md.
import { collectionOfKey } from 'cms-contract';
import { hiddenBySettings } from 'preview-contract';
import type { BundleFacts } from './bundle.ts';
import type { Counted, Coverage } from './coverage.ts';
import { entriesOf, isComplete, onDemandRoutes, siteAddress } from './facts.ts';
import type { Pair } from './fixed-pages.ts';
import { unnamedMarks } from './marks.ts';
import type { Observed } from './observe.ts';
import { schemaNotes } from './schema-notes.ts';

/** 1: built for the editor. 2: described by the settings file. 3: as it comes. */
export type Level = 1 | 2 | 3;

export interface CollectionReport {
  name: string;
  level: Level;
  entries: number;
  /** Entries found as some page's own document. */
  withPage: number;
  /** Each thing that is missing, with what the editor loses without it. */
  missing: string[];
}

export interface SiteReport {
  bundle: { id: string; commit: string | null };
  /** `none`: the site has no settings file. */
  settings: 'none' | 'read';
  /** The files the settings file keeps out of the editor. */
  hiddenFiles: number;
  collections: CollectionReport[];
  /** Names in the settings file that match nothing in the site. */
  unmatched: string[];
  warnings: string[];
  pages: {
    listed: number;
    /** Every route was listed and every page asked for was rendered. */
    complete: boolean;
    /** No address book at all. */
    unavailable: boolean;
    failed: { route: string; reason: string }[];
    notRendered: { path: string; reason: string }[];
    onDemand: string[];
    /** Set when the run stopped because jobs went unanswered: how many pages were then not rendered. */
    stopped?: { pages: number };
  };
  /** Sampled pages that read whole collections. */
  readsWhole: { path: string; collections: string[] }[];
  /** Rendered pages that read no document and have none of their own. */
  nothingToEdit: string[];
  /** Listed fixed pages with no document of their own. */
  fixedWithoutDocument: string[];
  sets: string[];
  /** The marks of the rendered pages that name nothing, each with one of its pages. */
  marks: { path: string; mark: string }[];
  /** By route, the fields of its sampled pages, each counted once on every page that reads its document. A route whose
   *  pages read no document is left out. Undefined when nothing could be counted: a development package is missing. */
  coverage: { route: string; pages: number; fields: Coverage }[] | undefined;
  /** Sampled pages whose fields could not be counted. */
  uncounted: string[];
}

/** A settings warning that says a name matches nothing. `--strict` fails on these. */
const UNMATCHED =
  / matches no | is no document| which is not a top-level boolean field| is ignored: it is not /;

const NAMES_SHOWN = 6;

function listed(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).join(', ');
  return names.length > NAMES_SHOWN
    ? `${shown} and ${names.length - NAMES_SHOWN} more`
    : shown;
}

function collectionReport(
  facts: BundleFacts,
  name: string,
  unmatched: readonly string[],
  owned: ReadonlySet<string>,
): CollectionReport {
  const all = facts.settings?.settings.collections ?? {};
  const entry = Object.hasOwn(all, name) ? all[name] : undefined;
  const { schema } = facts.collections[name] ?? {};
  const names = Object.keys(facts.collections);
  const notes = schemaNotes(schema, name, names);
  const label = entry?.label;
  const named =
    typeof label === 'string' ||
    label?.one !== undefined ||
    label?.many !== undefined;
  // The nearest name a warning offers is not what it is about.
  const wrong = unmatched.filter((warning) => {
    const [said = ''] = warning.split('; the nearest is ');
    return [
      `collections.${name}.`,
      `visibility "${name}" `,
      `"${name}/`,
      `"${name}.`,
    ].some((part) => said.includes(part));
  });
  const missing: string[] = [];
  if (!entry)
    missing.push(
      'no entry in anangke.json: its name and pages come from the code',
    );
  else if (!named) missing.push('no label: the editor names it by its folder');
  if (wrong.length > 0)
    missing.push('anangke.json names something of it that is not there');
  if (!schema)
    missing.push(
      'no schema the CMS can read: its forms are guessed from the saved values',
    );
  if (notes.untitled.length > 0)
    missing.push(
      `no title on ${listed(notes.untitled)}: the labels are made from the keys`,
    );
  for (const link of notes.plainLinks)
    missing.push(
      `${link.path} looks like a link to ${link.collection} without reference(): a click cannot offer to change which one is shown`,
    );
  const described = named && wrong.length === 0;
  const built =
    described &&
    schema !== undefined &&
    notes.untitled.length === 0 &&
    notes.plainLinks.length === 0;
  const entries = entriesOf(facts, name);
  return {
    name,
    level: built ? 1 : described ? 2 : 3,
    entries: entries.length,
    withPage: entries.filter((key) => owned.has(key)).length,
    missing,
  };
}

/** The notes on sets that look like lists, each with its document where the collection has only one. */
function setNotes(facts: BundleFacts): string[] {
  const names = Object.keys(facts.collections);
  return names.flatMap((name) => {
    const entries = entriesOf(facts, name);
    const [only] = entries;
    const where = entries.length === 1 && only ? only : name;
    return schemaNotes(facts.collections[name]?.schema, name, names).sets.map(
      ({ path, parts }) =>
        `\`${where}\`: \`${path}\` has ${parts} parts of one kind and is not a list. Editors cannot add, remove or reorder them. Make it a list if they should.`,
    );
  });
}

/** How many files hold a document the settings file keeps out of the editor. */
function hiddenFileCount({ documents, settings }: BundleFacts): number {
  const hidden = hiddenBySettings(settings?.settings);
  const collections = new Set(hidden.collections);
  const single = new Set(hidden.documents);
  return new Set(
    documents
      .filter(
        ({ key }) =>
          single.has(key) || collections.has(collectionOfKey(key) ?? ''),
      )
      .map(({ key, file }) => file ?? key),
  ).size;
}

function coverageByRoute(
  { book }: Observed,
  { coverage }: Counted,
): NonNullable<SiteReport['coverage']> {
  return book.routes.flatMap(({ route, samples }) => {
    const pages = samples.flatMap(({ path }) => coverage.get(path) ?? []);
    const sum = (name: keyof Coverage): number =>
      pages.reduce((total, page) => total + page[name], 0);
    return pages.every((page) => !Object.values(page).some(Boolean))
      ? []
      : [
          {
            route,
            pages: pages.length,
            fields: {
              own: sum('own'),
              near: sum('near'),
              unsure: sum('unsure'),
              page: sum('page'),
              none: sum('none'),
            },
          },
        ];
  });
}

export function siteReport(
  facts: BundleFacts,
  observed: Observed,
  pairs: ReadonlyMap<string, Pair>,
  counted: Counted | undefined,
): SiteReport {
  const { book, renders, problems } = observed;
  const warnings = facts.settings?.warnings ?? [];
  const unmatched = warnings.filter((warning) => UNMATCHED.test(warning));
  const owned = new Set([
    ...book.addresses.flatMap(({ own }) => (own ? [own.document] : [])),
    ...[...pairs.values()].map(({ document }) => document),
  ]);
  const fixed = new Set(
    facts.routes
      .filter((route) => !route.dynamic)
      .map((route) => route.pattern),
  );
  const address = (path: string): string => siteAddress(facts.base, path);
  // A page can have a document that its render did not read, as on a site that keeps a collection in a module.
  const withDocument = new Set([
    ...book.addresses.flatMap(({ path, own }) => (own ? [path] : [])),
    ...pairs.keys(),
  ]);
  const failed = new Set(book.failed);
  return {
    bundle: { id: facts.bundleId, commit: facts.siteCommit },
    settings: facts.settings ? 'read' : 'none',
    hiddenFiles: hiddenFileCount(facts),
    collections: Object.keys(facts.collections)
      .sort()
      .map((name) => collectionReport(facts, name, unmatched, owned)),
    unmatched,
    warnings: warnings.filter((warning) => !UNMATCHED.test(warning)),
    pages: {
      listed: book.addresses.length,
      complete: isComplete(facts, observed),
      unavailable: book.state === 'unavailable',
      failed: book.failed.map((route) => ({
        route,
        reason:
          problems.find((problem) => problem.target === route)?.reason ??
          'the list could not be read',
      })),
      notRendered: problems
        .filter((problem) => !failed.has(problem.target))
        .map(({ target, reason }) => ({ path: address(target), reason })),
      onDemand: onDemandRoutes(facts.routes),
      ...(observed.stopped === undefined ? {} : { stopped: observed.stopped }),
    },
    readsWhole: book.routes
      .flatMap((route) => route.samples)
      .flatMap(({ path }) => {
        const collections = renders.get(path)?.collections ?? [];
        return collections.length === 0
          ? []
          : [{ path: address(path), collections }];
      }),
    nothingToEdit: [...renders]
      .filter(
        ([path, render]) =>
          render.documents.length === 0 && !withDocument.has(path),
      )
      .map(([path]) => address(path)),
    fixedWithoutDocument: book.addresses
      .filter(
        ({ path, route, own }) => fixed.has(route) && !own && !pairs.has(path),
      )
      .map(({ path }) => address(path)),
    sets: setNotes(facts),
    marks: unnamedMarks(facts, renders).map(({ path, mark }) => ({
      path: address(path),
      mark,
    })),
    coverage: counted && coverageByRoute(observed, counted),
    uncounted: counted?.uncounted.map(address) ?? [],
  };
}
