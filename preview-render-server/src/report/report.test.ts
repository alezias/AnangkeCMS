import type { SiteSettings } from 'preview-contract';
import { describe, expect, it } from 'vitest';
import type { AddressBook } from '../book/types.ts';
import { unmatchedNames } from '../site-settings.ts';
import type { BundleFacts } from './bundle.ts';
import type { Observed } from './observe.ts';
import { siteReport } from './report.ts';

const titled = (name: string) => ({ type: 'string', title: name });
const schemaOf = (properties: Record<string, unknown>) => ({
  schema: { type: 'object', properties },
});

function factsOf({
  collections = {},
  keys = [],
  settings,
  warnings = [],
}: {
  collections?: BundleFacts['collections'];
  keys?: string[];
  settings?: SiteSettings;
  warnings?: string[];
}): BundleFacts {
  return {
    bundleId: 'b1',
    siteCommit: 'abc',
    base: '/docs',
    documents: keys.map((key) => ({ key })),
    collections,
    routes: [
      { pattern: '/', type: 'page', dynamic: false },
      { pattern: '/about', type: 'page', dynamic: false },
      {
        pattern: '/live/[id]',
        type: 'page',
        dynamic: true,
        hasStaticPaths: false,
      },
    ],
    settings: settings === undefined ? undefined : { settings, warnings },
  } as unknown as BundleFacts;
}

function observedOf(
  book: Partial<AddressBook> = {},
  rest: Partial<Observed> = {},
): Observed {
  return {
    book: {
      state: 'complete',
      addresses: [],
      routes: [],
      failed: [],
      ...book,
    },
    renders: new Map(),
    problems: [],
    ...rest,
  };
}

const collectionOf = (facts: BundleFacts, observed = observedOf()) =>
  siteReport(facts, observed).collections[0];

const NO_ENTRY =
  'no entry in anangke.json: its name and pages come from the code';
const NO_NEW =
  'no "new" label: the button for a new one does not use the site\'s words';

describe('siteReport: levels', () => {
  const blog = { blog: schemaOf({ title: titled('Title') }) };

  it('is tier 3 with no settings file, and counts the entries with a page', () => {
    const report = siteReport(
      factsOf({ collections: blog, keys: ['blog/a', 'blog/b'] }),
      observedOf({
        addresses: [
          {
            path: '/docs/blog/a',
            route: '/x',
            own: { document: 'blog/a', rule: 'props' },
          },
        ],
      }),
    );
    expect(report.settings).toBe('none');
    expect(report.collections).toStrictEqual([
      {
        name: 'blog',
        level: 3,
        entries: 2,
        withPage: 1,
        missing: [NO_ENTRY],
      },
    ]);
  });

  it('is tier 1 with a label, titled fields and no plain link', () => {
    const facts = factsOf({
      collections: blog,
      settings: {
        collections: { blog: { label: { one: 'Post', new: 'New post' } } },
      },
    });
    expect(siteReport(facts, observedOf()).settings).toBe('read');
    expect(collectionOf(facts)).toMatchObject({ level: 1, missing: [] });
  });

  it.each([
    ['a name', 'Posts'],
    ['the name for one', { one: 'Post' }],
    ['the name for many', { many: 'Posts' }],
  ])('takes %s for a label', (_, label) => {
    const facts = factsOf({
      collections: blog,
      settings: { collections: { blog: { label } } },
    });
    expect(collectionOf(facts)).toMatchObject({ level: 1, missing: [NO_NEW] });
  });

  it.each([
    ['no label', {}],
    ['only the new one', { label: { new: 'New post' } }],
  ])('is tier 3 with an entry that has %s', (_, entry) => {
    const facts = factsOf({
      collections: blog,
      settings: { collections: { blog: entry } },
    });
    expect(collectionOf(facts)?.level).toBe(3);
    expect(collectionOf(facts)?.missing[0]).toBe(
      'no label: the editor names it by its folder',
    );
  });

  it('is tier 2 with a label and fields with no title, naming six of them', () => {
    const fields = Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) => [
        name,
        { type: 'number' },
      ]),
    );
    const facts = factsOf({
      collections: { blog: schemaOf(fields) },
      settings: {
        collections: { blog: { label: { one: 'P', new: 'N' } } },
      },
    });
    expect(collectionOf(facts)).toMatchObject({
      level: 2,
      missing: [
        'no title on a, b, c, d, e, f and 2 more: the labels are made from the keys',
      ],
    });
  });

  it('names all six fields when there are six', () => {
    const fields = Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [name, { type: 'number' }]),
    );
    const facts = factsOf({ collections: { blog: schemaOf(fields) } });
    expect(collectionOf(facts)?.missing[1]).toBe(
      'no title on a, b, c, d, e, f: the labels are made from the keys',
    );
  });

  it('is tier 2 with a link written without reference()', () => {
    const facts = factsOf({
      collections: {
        blog: schemaOf({ author: titled('Author') }),
        authors: schemaOf({}),
      },
      settings: {
        collections: { blog: { label: { one: 'P', new: 'N' } } },
      },
    });
    expect(siteReport(facts, observedOf()).collections[1]).toMatchObject({
      name: 'blog',
      level: 2,
      missing: [
        'author looks like a link to authors without reference(): a click cannot offer to change which one is shown',
      ],
    });
  });

  it('is tier 2 with no schema', () => {
    const facts = factsOf({
      collections: { blog: {} },
      settings: {
        collections: { blog: { label: { one: 'P', new: 'N' } } },
      },
    });
    expect(collectionOf(facts)).toMatchObject({
      level: 2,
      missing: [
        'no schema the CMS can read: its forms are guessed from the saved values',
      ],
    });
  });

  it.each([
    'anangke.json: collections.blog.shared matches no collection',
    'anangke.json: pages["/"] names "blog/x", which is no document',
    'anangke.json: ui hint "blog.x" matches no field, so it is not applied',
  ])(
    'is tier 3 when the file names something of it that is not there: %s',
    (warning) => {
      const facts = factsOf({
        collections: blog,
        settings: {
          collections: { blog: { label: { one: 'P', new: 'N' } } },
        },
        warnings: [warning],
      });
      expect(collectionOf(facts)).toMatchObject({
        level: 3,
        missing: ['anangke.json names something of it that is not there'],
      });
    },
  );
});

describe('siteReport: warnings', () => {
  it('sets apart every name that matches nothing, as the build says it', () => {
    const unmatched = [
      ...unmatchedNames(
        {
          collections: { gone: {} },
          pages: { '/nowhere': 'pages/none' },
          reload: ['/nothing'],
          buildTimeFields: { 'pages/none': ['a'] },
        },
        { collections: ['pages'], documents: [], routes: [] },
      ),
      'anangke.json: ui hint "a.b" matches no field, so it is not applied',
      'anangke.json: visibility "a" names "x", which is not a top-level boolean field, so it is not applied',
      'anangke.json: buildTimeFields["data:x"] is ignored: it is not a JSON or YAML file under src/',
    ];
    const others = [
      'anangke.json: unknown key colections; the nearest is "collections"',
      'anangke.json: reload "/a" is also set in the preview site config, which wins',
    ];
    const report = siteReport(
      factsOf({ settings: {}, warnings: [...others, ...unmatched] }),
      observedOf(),
    );
    expect(unmatched).toHaveLength(8);
    expect(report.unmatched).toStrictEqual(unmatched);
    expect(report.warnings).toStrictEqual(others);
  });
});

describe('siteReport: pages', () => {
  it('reads what the pages read and which have nothing or no document', () => {
    const report = siteReport(
      factsOf({}),
      observedOf(
        {
          addresses: [
            { path: '/docs', route: '/' },
            {
              path: '/docs/about',
              route: '/about',
              own: { document: 'p/a', rule: 'pages' },
            },
            { path: '/docs/live/1', route: '/live/[id]' },
          ],
          routes: [
            {
              route: '/',
              pages: 1,
              samples: [
                { path: '/docs', named: [] },
                { path: '/docs/about', named: [] },
                { path: '/docs/gone', named: [] },
              ],
            },
          ],
        },
        {
          renders: new Map([
            ['/docs', { documents: [], collections: ['blog', 'tags'] }],
            ['/docs/about', { documents: ['p/a'], collections: [] }],
          ]),
        },
      ),
    );
    expect(report.pages).toStrictEqual({
      listed: 3,
      complete: true,
      unavailable: false,
      failed: [],
      notRendered: [],
      onDemand: ['/live/[id]'],
    });
    expect(report.bundle).toStrictEqual({ id: 'b1', commit: 'abc' });
    expect(report.readsWhole).toStrictEqual([
      { path: '/', collections: ['blog', 'tags'] },
    ]);
    expect(report.nothingToEdit).toStrictEqual(['/']);
    expect(report.fixedWithoutDocument).toStrictEqual(['/']);
  });

  it('names the routes not listed and the pages not rendered, with why', () => {
    const report = siteReport(
      factsOf({}),
      observedOf(
        { failed: ['/a', '/b'] },
        {
          problems: [
            { target: '/a', reason: '500 boom' },
            { target: '/docs/c', reason: 'no answer in 30 s' },
          ],
        },
      ),
    );
    expect(report.pages.complete).toBe(false);
    expect(report.pages.failed).toStrictEqual([
      { route: '/a', reason: '500 boom' },
      { route: '/b', reason: 'the list could not be read' },
    ]);
    expect(report.pages.notRendered).toStrictEqual([
      { path: '/c', reason: 'no answer in 30 s' },
    ]);
  });

  it('says when there is no address book', () => {
    const report = siteReport(
      factsOf({}),
      observedOf({ state: 'unavailable' }),
    );
    expect(report.pages.unavailable).toBe(true);
    expect(report.pages.complete).toBe(false);
  });
});

describe('siteReport: sets', () => {
  const part = schemaOf({ title: titled('T') }).schema;
  const cards = schemaOf({
    cards: { type: 'object', properties: { a: part, b: part, c: part } },
  });
  const note = (where: string) =>
    `\`${where}\`: \`cards\` has 3 parts of one kind and is not a list. Editors cannot add, remove or reorder them. Make it a list if they should.`;

  it.each([
    ['its one document', ['pages/contacts'], 'pages/contacts'],
    ['the collection of several', ['pages/a', 'pages/b'], 'pages'],
    ['the collection of none', [], 'pages'],
  ])('names %s', (_, keys, where) => {
    const report = siteReport(
      factsOf({ collections: { pages: cards }, keys }),
      observedOf(),
    );
    expect(report.sets).toStrictEqual([note(where)]);
  });
});
