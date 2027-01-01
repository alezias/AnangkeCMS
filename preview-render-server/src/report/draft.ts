// The first settings file of a site, from what its bundle shows. Only what is certain goes in the file; a guess is said,
// for a person to decide. The file is written into the developer's own checkout and never over one that exists.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectionName, withoutTrailingSlash } from 'cms-contract';
import {
  addressProblem,
  pageEntriesOf,
  parseSettings,
  permalinkProblem,
  SETTINGS_FILE,
  SETTINGS_SCHEMA_URL,
  type SiteSettings,
} from 'preview-contract';
import type { BundleFacts } from './bundle.ts';
import {
  entriesOf,
  isComplete,
  siteAddress,
  sitewideDocuments,
} from './facts.ts';
import type { Pair } from './fixed-pages.ts';
import type { Observed } from './observe.ts';

interface DraftCollection {
  label?: string;
  permalink?: string;
}

export interface Draft {
  collections: Record<string, DraftCollection>;
  pages: Record<string, string>;
  /** What may be so but is not sure enough to write. */
  guesses: string[];
}

/** The permalink an address shows for an entry's id: the id once, as whole segments. */
function templateOf(address: string, id: string): string | undefined {
  const at = address.lastIndexOf(`/${id}`);
  if (at === -1) return undefined;
  const after = address.slice(at + id.length + 1);
  if (after !== '' && !after.startsWith('/')) return undefined;
  const template = `${address.slice(0, at)}/{id}${after}`;
  return permalinkProblem(template) === undefined ? template : undefined;
}

/** The forms of the addresses found for a collection's entries: each template, how many addresses fit one, and whether
 *  every entry has a single address. */
function formsOf(
  addresses: ReadonlyMap<string, string[]>,
  collection: string,
): { templates: string[]; fitting: number; single: boolean } {
  const templates = new Set<string>();
  let fitting = 0;
  let single = true;
  for (const [key, list] of addresses) {
    const id = key.slice(collection.length + 1);
    if (list.length > 1) single = false;
    for (const address of list) {
      const template = templateOf(address, id);
      if (template !== undefined) {
        templates.add(template);
        fitting += 1;
      }
    }
  }
  return { templates: [...templates], fitting, single };
}

const either = (templates: readonly string[]): string =>
  templates.map((template) => `\`${template}\``).join(' or ');

/** The permalink of a collection when every one of its entries, two or more, has one address of that one form. */
function permalinkOf(
  facts: BundleFacts,
  observed: Observed,
  collection: string,
  pairs: ReadonlyMap<string, Pair>,
  guesses: string[],
): string | undefined {
  const entries = entriesOf(facts, collection);
  if (entries.length === 0) return undefined;
  const addresses = new Map<string, string[]>();
  // An address found by a parameter alone is a likely page, but not a certain one.
  const byParam = new Map<string, string[]>();
  for (const { path: at, own } of observed.book.addresses) {
    if (!own || !entries.includes(own.document)) continue;
    const found = own.rule === 'param' ? byParam : addresses;
    const list = found.get(own.document) ?? [];
    list.push(siteAddress(facts.base, at));
    found.set(own.document, list);
  }
  const complete = isComplete(facts, observed);
  if (addresses.size === 0 && byParam.size > 0) {
    const { templates } = formsOf(byParam, collection);
    if (templates.length > 0)
      guesses.push(
        `\`${collection}\`: the permalink may be ${either(templates)} (${byParam.size} of ${entries.length} entries found by a parameter alone).`,
      );
    return undefined;
  }
  if (addresses.size === 0) {
    const paired = [...pairs.values()].some(({ document }) =>
      entries.includes(document),
    );
    if (complete && !paired)
      guesses.push(
        `\`${collection}\`: none of its entries was found as a page's own document. If they have no page, set "permalink": false.`,
      );
    return undefined;
  }
  const { templates, fitting, single } = formsOf(addresses, collection);
  const [template] = templates;
  // Addresses that are not made from the id: the address book knows them, and no template can.
  if (template === undefined) return undefined;
  const total = [...addresses.values()].flat().length;
  const certain =
    complete &&
    single &&
    templates.length === 1 &&
    fitting === total &&
    addresses.size === entries.length &&
    entries.length > 1;
  if (certain) return template;
  guesses.push(
    `\`${collection}\`: the permalink may be ${either(templates)} (the address list names ${addresses.size} of ${entries.length} entries).`,
  );
  return undefined;
}

/** The fixed pages whose document the editor picks and the page asks for by name, and a guess for each other one the
 *  editor picks a document for, or that reads one entry by name. */
function fixedPages(
  facts: BundleFacts,
  observed: Observed,
  pairs: ReadonlyMap<string, Pair>,
  sitewide: readonly string[],
  guesses: string[],
): Record<string, string> {
  const fixed = new Set(
    facts.routes
      .filter((route) => !route.dynamic)
      .map((route) => route.pattern),
  );
  const pages: [string, string][] = [];
  for (const { path: at, route, own } of observed.book.addresses) {
    // An address with a document of its own has it from the settings file, which holds it already.
    if (!fixed.has(route) || own) continue;
    const address = siteAddress(facts.base, at);
    if (addressProblem(address) !== undefined) continue;
    const pair = pairs.get(at);
    if (pair?.named) {
      pages.push([address, pair.document]);
      continue;
    }
    const named = observed.book.routes
      .flatMap((sampled) => sampled.samples)
      .find((sample) => sample.path === at)
      ?.named.filter((key) => !sitewide.includes(key));
    const guess =
      pair?.document ?? (named?.length === 1 ? named[0] : undefined);
    if (guess !== undefined)
      guesses.push(`pages: \`${address}\` may be about \`${guess}\`.`);
  }
  return Object.fromEntries(pages);
}

export function draftSettings(
  facts: BundleFacts,
  observed: Observed,
  pairs: ReadonlyMap<string, Pair>,
): Draft {
  const guesses: string[] = [];
  const collections = Object.fromEntries(
    Object.keys(facts.collections).map((name) => {
      const permalink = permalinkOf(facts, observed, name, pairs, guesses);
      const entry: DraftCollection = {
        label: collectionName(name),
        ...(permalink === undefined ? {} : { permalink }),
      };
      return [name, entry];
    }),
  );
  const sitewide = sitewideDocuments(observed);
  const pages = fixedPages(facts, observed, pairs, sitewide, guesses);
  for (const document of sitewide)
    guesses.push(
      `\`${document}\` is read by name on every sampled page, so the whole site may share it ("shared": true on its collection).`,
    );
  return { collections, pages, guesses };
}

/** What goes in `pages` for an address: its document, with the name the file already gives the address when it has one. */
type PageEntry = string | { document: string; label: string };

interface Additions {
  collections: Draft['collections'];
  pages: Record<string, PageEntry>;
}

/** What the draft would add to a file that has these settings, or undefined when nothing. An address the file only names
 *  still lacks its document. */
export function additionsTo(
  settings: SiteSettings,
  draft: Draft,
): Additions | undefined {
  const known = new Map(Object.entries(settings.collections ?? {}));
  const collections = Object.entries(draft.collections).flatMap(
    ([name, entry]) => {
      const has = known.get(name) ?? {};
      const missing = Object.entries(entry).filter(
        ([key]) => !Object.hasOwn(has, key),
      );
      return missing.length === 0
        ? []
        : [[name, Object.fromEntries(missing) as DraftCollection] as const];
    },
  );
  const addresses = new Map(
    pageEntriesOf(settings).map(([address, entry]) => [
      withoutTrailingSlash(address),
      { address, ...entry },
    ]),
  );
  const pages = Object.entries(draft.pages).flatMap(
    ([address, document]): [string, PageEntry][] => {
      const has = addresses.get(withoutTrailingSlash(address));
      if (has === undefined) return [[address, document]];
      // Under the file's own spelling of the address, so that its entry is replaced and not repeated.
      return has.document === undefined && has.label !== undefined
        ? [[has.address, { document, label: has.label }]]
        : [];
    },
  );
  return collections.length === 0 && pages.length === 0
    ? undefined
    : {
        collections: Object.fromEntries(collections),
        pages: Object.fromEntries(pages),
      };
}

/** The draft as the text of a settings file. */
function fileText({ collections, pages }: Additions): string {
  const file = {
    $schema: SETTINGS_SCHEMA_URL,
    version: 1,
    ...(Object.keys(collections).length === 0 ? {} : { collections }),
    ...(Object.keys(pages).length === 0 ? {} : { pages }),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Writes the draft into the site folder, or says what it would add to the file that is there. The folder is the one of
 *  the site's package.json, and never one inside the CMS's own data, whose clone the CMS does not write settings to. */
export function writeDraft(folder: string, draft: Draft): string[] {
  if (!existsSync(path.join(folder, 'package.json')))
    throw new Error(
      `--draft needs the folder of your site, the one with its package.json: ${folder} has none.`,
    );
  if (realpathSync(folder).split(path.sep).includes('.cms'))
    throw new Error(
      `--draft writes into your own checkout, never into the CMS's clone: ${folder} is inside a .cms folder.`,
    );
  const file = path.join(folder, SETTINGS_FILE);
  const text = fileText(draft);
  // The build's own check, so the report never writes a file that stops a build.
  parseSettings(text);
  if (!existsSync(file)) {
    writeFileSync(file, text, { flag: 'wx' });
    return [
      `Wrote ${file}. Read it before you commit it.`,
      'The labels are made from the folder names, so change them to the words your editors use.',
    ];
  }
  const additions = additionsTo(
    parseSettings(readFileSync(file, 'utf8')).settings,
    draft,
  );
  return additions === undefined
    ? [`${file} exists. The draft has nothing to add to it.`]
    : [
        `${file} exists and was not changed. The draft would add:`,
        ...fileText(additions).trimEnd().split('\n'),
      ];
}
