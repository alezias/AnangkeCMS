import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SETTINGS_SCHEMA_URL } from 'preview-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressBook } from '../book/types.ts';
import type { BundleFacts } from './bundle.ts';
import {
  additionsTo,
  type Draft,
  draftSettings as draftWith,
  writeDraft,
} from './draft.ts';
import type { Pair } from './fixed-pages.ts';
import type { Observed } from './observe.ts';

type Listed = AddressBook['addresses'][number];

const at = (
  path: string,
  document?: string,
  rule: NonNullable<Listed['own']>['rule'] = 'props',
  route = '/blog/[id]',
): Listed => ({
  path,
  route,
  ...(document === undefined ? {} : { own: { document, rule } }),
});

function factsOf(
  keys: string[],
  collections: string[] = ['blog'],
  fixed: string[] = [],
  base = '/',
): BundleFacts {
  return {
    bundleId: 'b',
    siteCommit: null,
    base,
    documents: keys.map((key) => ({ key })),
    collections: Object.fromEntries(collections.map((name) => [name, {}])),
    routes: [
      { pattern: '/blog/[id]', dynamic: true },
      ...fixed.map((pattern) => ({ pattern, dynamic: false })),
    ],
    settings: undefined,
  } as unknown as BundleFacts;
}

function observedOf(
  addresses: Listed[],
  book: Partial<AddressBook> = {},
): Observed {
  return {
    book: {
      state: 'complete',
      addresses,
      routes: [],
      failed: [],
      ...book,
    },
    renders: new Map(),
    problems: [],
  };
}

const draftSettings = (
  facts: BundleFacts,
  observed: Observed,
  pairs: ReadonlyMap<string, Pair> = new Map(),
) => draftWith(facts, observed, pairs);

const two = ['blog/a', 'blog/b'];

describe('draftSettings: permalinks', () => {
  it('writes the one form of the addresses of every entry', () => {
    const draft = draftSettings(
      factsOf(two, ['blog'], [], '/docs'),
      observedOf([
        at('/docs/blog/a/', 'blog/a'),
        at('/docs/blog/b/', 'blog/b', 'read'),
        at('/docs/blog/c'),
      ]),
    );
    expect(draft).toStrictEqual({
      collections: { blog: { label: 'Blog', permalink: '/blog/{id}/' } },
      pages: {},
      guesses: [],
    });
  });

  it('finds an id with folders, as whole segments', () => {
    const draft = draftSettings(
      factsOf(['blog/en/a', 'blog/en/b']),
      observedOf([at('/en/a', 'blog/en/a'), at('/en/b', 'blog/en/b')]),
    );
    expect(draft.collections.blog).toStrictEqual({
      label: 'Blog',
      permalink: '/{id}',
    });
  });

  it.each([
    ['one entry only', ['blog/a'], [at('/blog/a', 'blog/a')], '1 of 1'],
    [
      'an entry with no address',
      ['blog/a', 'blog/b', 'blog/c'],
      [at('/blog/a', 'blog/a'), at('/blog/b', 'blog/b')],
      '2 of 3',
    ],
    [
      'an entry at two addresses',
      two,
      [
        at('/blog/a', 'blog/a'),
        at('/blog/a', 'blog/a'),
        at('/blog/b', 'blog/b'),
      ],
      '2 of 2',
    ],
    [
      'an address that does not show the id',
      two,
      [at('/blog/a', 'blog/a'), at('/blog/x', 'blog/b')],
      '2 of 2',
    ],
  ])('only guesses with %s', (_, keys, addresses, found) => {
    const draft = draftSettings(factsOf(keys), observedOf(addresses));
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toStrictEqual([
      `\`blog\`: the permalink may be \`/blog/{id}\` (the address list names ${found} entries).`,
    ]);
  });

  it('names both forms when the addresses have two', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([at('/blog/a', 'blog/a'), at('/news/b', 'blog/b')]),
    );
    expect(draft.guesses).toStrictEqual([
      '`blog`: the permalink may be `/blog/{id}` or `/news/{id}` (the address list names 2 of 2 entries).',
    ]);
  });

  it('only guesses while the list is not complete', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([at('/blog/a', 'blog/a'), at('/blog/b', 'blog/b')], {
        failed: ['/x'],
      }),
    );
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toHaveLength(1);
  });

  it.each([
    ['the id is not in the address', '/blog/first'],
    ['the id is only the start of a segment', '/blog/ab'],
    ['the id is the end of a segment', '/blog/xa'],
  ])('says nothing when %s', (_, address) => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([at(address, 'blog/a')]),
    );
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toStrictEqual([]);
  });

  it('only guesses the form of addresses found by a parameter alone, also when they cover every entry', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([
        at('/blog/a', 'blog/a', 'param'),
        at('/blog/b', 'blog/b', 'param'),
      ]),
    );
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toStrictEqual([
      '`blog`: the permalink may be `/blog/{id}` (2 of 2 entries found by a parameter alone).',
    ]);
  });

  it('names both forms of the addresses found by a parameter alone', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([
        at('/blog/a', 'blog/a', 'param'),
        at('/news/a', 'blog/a', 'param'),
      ]),
    );
    expect(draft.guesses).toStrictEqual([
      '`blog`: the permalink may be `/blog/{id}` or `/news/{id}` (1 of 2 entries found by a parameter alone).',
    ]);
  });

  it('does not say a collection has no page when a parameter found one that does not show the id', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([at('/blog/x', 'blog/a', 'param')]),
    );
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toStrictEqual([]);
  });

  it('leaves the addresses found by a parameter alone out of a form that is certain', () => {
    const draft = draftSettings(
      factsOf(two),
      observedOf([
        at('/blog/a', 'blog/a'),
        at('/blog/b', 'blog/b'),
        at('/tags/a', 'blog/a', 'param'),
      ]),
    );
    expect(draft.collections.blog).toStrictEqual({
      label: 'Blog',
      permalink: '/blog/{id}',
    });
    expect(draft.guesses).toStrictEqual([]);
  });

  it('is not sure of anything for a site with pages rendered on demand', () => {
    const facts = factsOf(['blog/a', 'blog/b', 'news/a'], ['blog', 'news']);
    facts.routes.push({
      pattern: '/live/[id]',
      type: 'page',
      dynamic: true,
      hasStaticPaths: false,
    } as unknown as BundleFacts['routes'][number]);
    const draft = draftSettings(
      facts,
      observedOf([at('/blog/a', 'blog/a'), at('/blog/b', 'blog/b')]),
    );
    expect(draft.collections.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.guesses).toStrictEqual([
      '`blog`: the permalink may be `/blog/{id}` (the address list names 2 of 2 entries).',
    ]);
  });

  it('does not say a collection has no page when a fixed page is paired with an entry of it', () => {
    const draft = draftSettings(
      factsOf(two, ['blog'], ['/about']),
      observedOf([at('/about', undefined, undefined, '/about')]),
      new Map([['/about', { document: 'blog/a', named: false }]]),
    );
    expect(draft.guesses).toStrictEqual([
      'pages: `/about` may be about `blog/a`.',
    ]);
  });

  it('does not say a collection has no page when that is not known, or it has no entry', () => {
    expect(
      draftSettings(factsOf(two), observedOf([], { state: 'unavailable' }))
        .guesses,
    ).toStrictEqual([]);
    expect(draftSettings(factsOf([]), observedOf([])).guesses).toStrictEqual(
      [],
    );
  });
});

describe('draftSettings: pages', () => {
  const fixed = ['/', '/about', '/contact', '/team', '/named'];
  const facts = () => factsOf([], [], fixed);
  /** A fixed page as the book lists it: no getStaticPaths, so no document but one the settings file names. */
  const listed = (path: string) => at(path, undefined, undefined, path);
  const sampled = (path: string, named: string[]) => ({
    route: path,
    pages: 1,
    samples: [{ path, named }],
  });

  it('writes a paired page read by name, and guesses the others', () => {
    const draft = draftSettings(
      facts(),
      observedOf(
        [
          listed('/'),
          listed('/about'),
          listed('/contact'),
          listed('/team'),
          at('/named', 'pages/named', 'pages', '/named'),
          at('/blog/a', 'blog/a'),
        ],
        {
          routes: [
            sampled('/', ['s/menu', 'home/a']),
            sampled('/about', ['s/menu']),
            sampled('/contact', ['s/menu', 'pages/coming-soon']),
            sampled('/team', ['s/menu', 'team/a', 'team/b']),
          ],
        },
      ),
      new Map([
        ['/', { document: 'home/a', named: true }],
        ['/about', { document: 'pages/about', named: false }],
      ]),
    );
    expect(draft.pages).toStrictEqual({ '/': 'home/a' });
    expect(draft.guesses).toStrictEqual([
      'pages: `/about` may be about `pages/about`.',
      'pages: `/contact` may be about `pages/coming-soon`.',
      '`s/menu` is read by name on every sampled page, so the whole site may share it ("shared": true on its collection).',
    ]);
  });

  it('leaves out an address the file cannot hold, and guesses nothing for a page that reads nothing', () => {
    const draft = draftSettings(
      factsOf([], [], ['/a//b', '/c']),
      observedOf([listed('/a//b'), listed('/c')]),
      new Map([['/a//b', { document: 'pages/a', named: true }]]),
    );
    expect(draft).toStrictEqual({ collections: {}, pages: {}, guesses: [] });
  });
});

const draft = (): Draft => ({
  collections: { blog: { label: 'Blog', permalink: '/blog/{id}' } },
  pages: { '/about/': 'blog/a', '/': 'blog/b' },
  guesses: ['not written'],
});

describe('additionsTo', () => {
  it('gives the keys and the addresses the settings lack', () => {
    expect(
      additionsTo(
        {
          collections: { blog: { label: 'Posts' } },
          pages: { '/about': 'x/y' },
        },
        draft(),
      ),
    ).toStrictEqual({
      collections: { blog: { permalink: '/blog/{id}' } },
      pages: { '/': 'blog/b' },
    });
  });

  it('offers the document of an address the file only names, under that name', () => {
    expect(
      additionsTo(
        {
          pages: { '/about': { label: 'About us' }, '/': { document: 'x/y' } },
        },
        draft(),
      )?.pages,
    ).toStrictEqual({ '/about': { document: 'blog/a', label: 'About us' } });
  });

  it('gives all of it to empty settings', () => {
    const { collections, pages } = draft();
    expect(additionsTo({}, draft())).toStrictEqual({ collections, pages });
  });

  it('gives only what is missing on one side', () => {
    const all = { '/about': 'x/y', '/': 'x/y' };
    expect(additionsTo({ pages: all }, draft())?.pages).toStrictEqual({});
    expect(
      additionsTo(
        { collections: { blog: { label: 'B', permalink: false } } },
        draft(),
      )?.collections,
    ).toStrictEqual({});
  });

  it('gives nothing to settings that have it all', () => {
    expect(
      additionsTo(
        {
          collections: { blog: { label: 'B', permalink: false } },
          pages: { '/about': 'x/y', '/': 'x/y' },
        },
        draft(),
      ),
    ).toBeUndefined();
  });
});

describe('writeDraft', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'report-draft-'));
    writeFileSync(path.join(dir, 'package.json'), '{}');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const file = () => path.join(dir, 'anangke.json');
  const whole = {
    $schema: SETTINGS_SCHEMA_URL,
    version: 1,
    collections: { blog: { label: 'Blog', permalink: '/blog/{id}' } },
    pages: { '/about/': 'blog/a', '/': 'blog/b' },
  };

  it('writes the file where there is none, without the guesses', () => {
    expect(writeDraft(dir, draft())).toStrictEqual([
      `Wrote ${file()}. Read it before you commit it.`,
      'The labels are made from the folder names, so change them to the words your editors use.',
    ]);
    expect(readFileSync(file(), 'utf8')).toBe(
      `${JSON.stringify(whole, null, 2)}\n`,
    );
  });

  it('writes no empty table', () => {
    writeDraft(dir, { collections: {}, pages: {}, guesses: [] });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toStrictEqual({
      $schema: SETTINGS_SCHEMA_URL,
      version: 1,
    });
  });

  it('leaves a file that exists and says what it would add', () => {
    const own = '{ "version": 1, "pages": { "/": "x/y", "/about": "x/y" } }';
    writeFileSync(file(), own);
    expect(writeDraft(dir, draft())).toStrictEqual([
      `${file()} exists and was not changed. The draft would add:`,
      ...JSON.stringify(
        {
          $schema: SETTINGS_SCHEMA_URL,
          version: 1,
          collections: whole.collections,
        },
        null,
        2,
      ).split('\n'),
    ]);
    expect(readFileSync(file(), 'utf8')).toBe(own);
  });

  it('says so when a file that exists lacks nothing', () => {
    writeDraft(dir, draft());
    expect(writeDraft(dir, draft())).toStrictEqual([
      `${file()} exists. The draft has nothing to add to it.`,
    ]);
  });

  it('refuses a folder with no package.json', () => {
    rmSync(path.join(dir, 'package.json'));
    expect(() => writeDraft(dir, draft())).toThrow(
      new Error(
        `--draft needs the folder of your site, the one with its package.json: ${dir} has none.`,
      ),
    );
    expect(existsSync(file())).toBe(false);
  });

  it('refuses a folder inside the data of the CMS', () => {
    const clone = path.join(dir, '.cms', 'site', 'repo');
    mkdirSync(clone, { recursive: true });
    writeFileSync(path.join(clone, 'package.json'), '{}');
    expect(() => writeDraft(clone, draft())).toThrow(
      new Error(
        `--draft writes into your own checkout, never into the CMS's clone: ${clone} is inside a .cms folder.`,
      ),
    );
    expect(existsSync(path.join(clone, 'anangke.json'))).toBe(false);
  });

  it('writes nothing that would stop a build', () => {
    expect(() =>
      writeDraft(dir, {
        collections: {},
        pages: { nowhere: 'x/y' },
        guesses: [],
      }),
    ).toThrow(/^anangke\.json: /);
    expect(existsSync(file())).toBe(false);
  });
});
