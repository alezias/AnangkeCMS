import type { SiteSettings } from 'preview-contract';
import { describe, expect, it } from 'vitest';
import type { AddressBook } from '../book/types.ts';
import { applyBodyHints } from '../schema/ui-hints.ts';
import {
  applySchemaSettings,
  buildTimeFieldsWith,
  unmatchedNames,
} from '../site-settings.ts';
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
  onDemand = false,
}: {
  collections?: BundleFacts['collections'];
  keys?: string[];
  settings?: SiteSettings;
  warnings?: string[];
  onDemand?: boolean;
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
        hasStaticPaths: !onDemand,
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

const NONE_COUNTED = { coverage: new Map(), uncounted: [] };

const report = (
  facts: BundleFacts,
  observed: Observed,
  pairs: Parameters<typeof siteReport>[2] = new Map(),
  counted: Parameters<typeof siteReport>[3] = NONE_COUNTED,
) => siteReport(facts, observed, pairs, counted);

const collectionOf = (facts: BundleFacts, observed = observedOf()) =>
  report(facts, observed).collections[0];

const NO_ENTRY =
  'no entry in anangke.json: its name and pages come from the code';

describe('siteReport: levels', () => {
  const blog = { blog: schemaOf({ title: titled('Title') }) };

  it('is tier 3 with no settings file, and counts the entries with a page', () => {
    const made = report(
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
    expect(made.settings).toBe('none');
    expect(made.collections).toStrictEqual([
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
        collections: { blog: { label: { one: 'Post' } } },
      },
    });
    expect(report(facts, observedOf()).settings).toBe('read');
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
    expect(collectionOf(facts)).toMatchObject({ level: 1, missing: [] });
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
        collections: { blog: { label: 'P' } },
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
        collections: { blog: { label: 'P' } },
      },
    });
    expect(report(facts, observedOf()).collections[1]).toMatchObject({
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
        collections: { blog: { label: 'P' } },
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
          collections: { blog: { label: 'P' } },
        },
        warnings: [warning],
      });
      expect(collectionOf(facts)).toMatchObject({
        level: 3,
        missing: ['anangke.json names something of it that is not there'],
      });
    },
  );

  it('is tier 3 when its visibility names no field, as the build says it', () => {
    const settings: SiteSettings = {
      collections: {
        blog: {
          label: 'P',
          visibility: { field: 'titel', hiddenWhen: true },
        },
      },
    };
    const warnings: string[] = [];
    applySchemaSettings(blog, {}, settings, warnings);
    expect(warnings).toHaveLength(1);
    expect(
      collectionOf(factsOf({ collections: blog, settings, warnings })),
    ).toMatchObject({
      level: 3,
      missing: ['anangke.json names something of it that is not there'],
    });
  });

  it('does not blame a collection that a warning only offers as the nearest name', () => {
    const facts = factsOf({
      collections: blog,
      settings: {
        collections: { blog: { label: 'P' } },
      },
      warnings: [
        'anangke.json: pages["/"] names "bolg/x", which is no document; the nearest is "blog/x"',
      ],
    });
    expect(collectionOf(facts)).toMatchObject({ level: 1, missing: [] });
  });
});

describe('siteReport: warnings', () => {
  // Each sentence as the function that writes it says it, so a new wording cannot slip past --strict.
  it('sets apart every name that matches nothing, as the build says it', () => {
    const schemas = { blog: schemaOf({ title: titled('Title') }) };
    const hints: string[] = [];
    applySchemaSettings(
      schemas,
      {},
      {
        collections: {
          blog: { visibility: { field: 'gone', hiddenWhen: true } },
        },
        uiHints: { 'blog.gone': { hidden: true } },
      },
      hints,
    );
    const body: string[] = [];
    applyBodyHints(schemas, { gone: 'shown' }, (message) => body.push(message));
    const { warnings: buildTime } = buildTimeFieldsWith(
      {},
      { 'data:gone.txt': ['a'] },
      { buildTimeFiles: [], dataModules: [] },
      '.',
    );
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
      ...hints,
      ...body,
      ...buildTime,
    ];
    const others = [
      'anangke.json: unknown key colections; the nearest is "collections"',
      'anangke.json: reload "/a" is also set in the preview site config, which wins',
    ];
    const { unmatched: found, warnings } = report(
      factsOf({ settings: {}, warnings: [...others, ...unmatched] }),
      observedOf(),
    );
    expect(unmatched).toHaveLength(9);
    expect(found).toStrictEqual(unmatched);
    expect(warnings).toStrictEqual(others);
  });
});

describe('siteReport: pages', () => {
  it('reads what the pages read and which have nothing or no document', () => {
    const made = report(
      factsOf({ onDemand: true }),
      observedOf(
        {
          addresses: [
            { path: '/docs', route: '/' },
            {
              path: '/docs/about',
              route: '/about',
              own: { document: 'p/a', rule: 'pages' },
            },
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
            [
              '/docs',
              { documents: [], collections: ['blog', 'tags'], marks: [] },
            ],
            ['/docs/about', { documents: ['p/a'], collections: [], marks: [] }],
          ]),
        },
      ),
    );
    expect(made.pages).toStrictEqual({
      listed: 2,
      complete: false,
      unavailable: false,
      failed: [],
      notRendered: [],
      onDemand: ['/live/[id]'],
    });
    expect(made.bundle).toStrictEqual({ id: 'b1', commit: 'abc' });
    expect(made.readsWhole).toStrictEqual([
      { path: '/', collections: ['blog', 'tags'] },
    ]);
    expect(made.nothingToEdit).toStrictEqual(['/']);
    expect(made.fixedWithoutDocument).toStrictEqual(['/']);
  });

  it('leaves a page with a document of its own out of those with nothing to edit', () => {
    const nothing = { documents: [], collections: [], marks: [] };
    const made = report(
      factsOf({ collections: { p: schemaOf({}) }, keys: ['p/a', 'p/b'] }),
      observedOf(
        {
          addresses: [
            {
              path: '/docs/a',
              route: '/[id]',
              own: { document: 'p/a', rule: 'param' },
            },
            { path: '/docs/paired', route: '/paired' },
            { path: '/docs/bare', route: '/bare' },
          ],
        },
        {
          renders: new Map([
            ['/docs/a', nothing],
            ['/docs/paired', nothing],
            ['/docs/bare', nothing],
          ]),
        },
      ),
      new Map([['/docs/paired', { document: 'p/b', named: false }]]),
    );
    expect(made.nothingToEdit).toStrictEqual(['/bare']);
  });

  it('counts the document of a paired page, and does not list the page as without one', () => {
    const made = report(
      factsOf({
        collections: { p: schemaOf({}) },
        keys: ['p/a', 'p/b'],
      }),
      observedOf({
        addresses: [
          { path: '/docs', route: '/' },
          { path: '/docs/about', route: '/about' },
        ],
      }),
      new Map([['/docs/about', { document: 'p/a', named: false }]]),
    );
    expect(made.collections[0]).toMatchObject({ entries: 2, withPage: 1 });
    expect(made.fixedWithoutDocument).toStrictEqual(['/']);
    expect(made.pages.complete).toBe(true);
  });

  it('names the routes not listed and the pages not rendered, with why', () => {
    const made = report(
      factsOf({}),
      observedOf(
        { failed: ['/a', '/b'] },
        {
          problems: [
            { target: '/a', reason: '500 boom' },
            { target: '/docs/c', reason: 'no answer in 30 s' },
          ],
          stopped: { pages: 2 },
        },
      ),
    );
    expect(made.pages.complete).toBe(false);
    expect(made.pages.stopped).toStrictEqual({ pages: 2 });
    expect(made.pages.failed).toStrictEqual([
      { route: '/a', reason: '500 boom' },
      { route: '/b', reason: 'the list could not be read' },
    ]);
    expect(made.pages.notRendered).toStrictEqual([
      { path: '/c', reason: 'no answer in 30 s' },
    ]);
  });

  it('says when there is no address book', () => {
    const made = report(factsOf({}), observedOf({ state: 'unavailable' }));
    expect(made.pages.unavailable).toBe(true);
    expect(made.pages.complete).toBe(false);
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
    const made = report(
      factsOf({ collections: { pages: cards }, keys }),
      observedOf(),
    );
    expect(made.sets).toStrictEqual([note(where)]);
  });
});

describe('siteReport: fields', () => {
  it('adds up the counted pages of each route, and leaves out a route with no page or no field', () => {
    const page = { own: 1, near: 2, unsure: 3, page: 4, none: 5 };
    const sample = (path: string) => ({ path, named: [] });
    const made = report(
      factsOf({}),
      observedOf({
        routes: [
          { route: '/[id]', pages: 9, samples: ['/a', '/b', '/c'].map(sample) },
          { route: '/tags/[tag]', pages: 1, samples: [sample('/tags/x')] },
          { route: '/set', pages: 1, samples: [sample('/set')] },
        ],
      }),
      undefined,
      {
        coverage: new Map([
          ['/a', page],
          ['/b', page],
          ['/set', { own: 0, near: 0, unsure: 0, page: 0, none: 0 }],
        ]),
        uncounted: ['/c', '/tags/x'],
      },
    );
    expect(made.coverage).toStrictEqual([
      {
        route: '/[id]',
        pages: 2,
        fields: { own: 2, near: 4, unsure: 6, page: 8, none: 10 },
      },
    ]);
    expect(made.uncounted).toStrictEqual(['/c', '/tags/x']);
  });
});

describe('the hidden files of the report', () => {
  it('counts each file once, by a hidden collection, folder or document', () => {
    const facts = {
      ...factsOf({
        settings: {
          collections: {
            notes: { hidden: true },
            'data:src/x': { hidden: true },
          },
          documents: { 'team/a': { hidden: true }, 'team/b': { label: 'B' } },
        },
      }),
      documents: [
        { key: 'notes/a', file: 'notes.json' },
        { key: 'notes/b', file: 'notes.json' },
        { key: 'data:src/x/y.json', file: 'src/x/y.json' },
        { key: 'team/a' },
        { key: 'team/b', file: 'b.md' },
        { key: 'loose', file: 'loose.md' },
      ],
    } as unknown as BundleFacts;
    expect(report(facts, observedOf()).hiddenFiles).toBe(3);
  });

  it('counts none without a settings file', () => {
    expect(report(factsOf({ keys: ['a/b'] }), observedOf()).hiddenFiles).toBe(
      0,
    );
  });
});
