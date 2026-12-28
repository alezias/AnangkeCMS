import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { shownFieldsOf } from './field-map.ts';
import { NAMED_FOLD_ABOVE, pageGroupsOf } from './page-groups.ts';

/** The evidence of a probe answer for a page, with the message's documents copied into a Map. */
function evidenceOf(documents: ShownMessage['documents'], complete = true) {
  return shownFieldsOf('/', documents, complete);
}

const SHOWN = { body: [['title']], head: [], allocated: [['title']] };
const NOT_SHOWN = { body: [], head: [], allocated: [['title']] };

/** The evidence of a page that shows the first `count` entries of the blog. */
function shownAll(count: number) {
  return evidenceOf(
    Object.fromEntries(
      Array.from({ length: count }, (_, at) => [`blog/e${at + 1}`, SHOWN]),
    ),
  );
}

describe('pageGroupsOf', () => {
  it("puts the page's own collection entry first, then the other entries in read order", () => {
    const groups = pageGroupsOf({
      documents: ['blog/b', 'blog/a', 'homepage/index'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'homepage/index',
    });
    expect(groups.thisPage).toStrictEqual([
      'homepage/index',
      'blog/b',
      'blog/a',
    ]);
  });

  it('puts a data file in the shared group, and not in this page', () => {
    const groups = pageGroupsOf({
      documents: ['data:src/menu.json', 'blog/a'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.shared).toStrictEqual(['data:src/menu.json']);
    expect(groups.thisPage).toStrictEqual(['blog/a']);
  });

  it('puts a document the page only has in its head in the metadata group', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [['title']], allocated: [['title']] },
      'blog/b': SHOWN,
    });
    const groups = pageGroupsOf({
      documents: ['blog/a', 'blog/b'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.metadata).toStrictEqual(['blog/a']);
    expect(groups.thisPage).toStrictEqual(['blog/b']);
  });

  it('leaves out a data file the page reads and does not show, and no draft adds it', () => {
    const evidence = evidenceOf({
      'data:src/menu.json': NOT_SHOWN,
    });
    const read = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(read.shared).toStrictEqual([]);
    expect(read.thisPage).toStrictEqual([]);
    expect(read.thisPageLines).toStrictEqual([]);
    expect(read.metadata).toStrictEqual([]);

    const draft = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: ['data:src/menu.json'],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(draft.shared).toStrictEqual([]);
    expect(draft.thisPage).toStrictEqual([]);

    const open = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: [],
      evidence,
      openDocument: 'data:src/menu.json',
      own: undefined,
    });
    expect(open.shared).toStrictEqual(['data:src/menu.json']);
  });

  it('lists the own entry, and leaves out a document the page does not show, also with a draft', () => {
    const evidence = evidenceOf({
      'homepage/index': NOT_SHOWN,
      'blog/a': NOT_SHOWN,
    });
    const own = pageGroupsOf({
      documents: ['homepage/index', 'blog/a'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'homepage/index',
    });
    expect(own.thisPage).toStrictEqual(['homepage/index']);

    const draft = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: ['blog/a'],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(draft.thisPage).toStrictEqual([]);
  });

  it('keeps a draft of this page in its group', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a', 'blog/b'],
      dirtyDocuments: ['blog/b'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a', 'blog/b']);
  });

  it('lists a draft of another page in no group of this one', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: ['blog/z', 'data:src/menu.json'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a']);
    expect(groups.shared).toStrictEqual([]);
  });

  it('lists a shared draft in shared', () => {
    const groups = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: ['data:src/menu.json'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.shared).toStrictEqual(['data:src/menu.json']);
  });

  it('lists an entry the page reads by name without a complete probe, and draws no line for it', () => {
    const evidence = evidenceOf({ 'blog/a': NOT_SHOWN }, false);
    const groups = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a']);
    expect(groups.thisPageLines).toStrictEqual([]);
  });
});

/** The keys of one collection: `collection/e0` to `collection/e{count - 1}`. */
function entriesOf(collection: string, count: number): string[] {
  return Array.from({ length: count }, (_, at) => `${collection}/e${at}`);
}

describe('pageGroupsOf with the names of the render', () => {
  it('folds the 120 named entries of one collection into a line, and keeps the own entry a row', () => {
    const products = entriesOf('products', 120);
    const groups = pageGroupsOf({
      documents: ['homepage/index', ...products],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'homepage/index',
      named: ['homepage/index', ...products],
    });
    expect(groups.thisPage).toStrictEqual(['homepage/index']);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'products', count: 120 },
    ]);
  });

  it('shows a page whose render failed as one line per collection it reads without names, whatever its size', () => {
    const products = entriesOf('products', 120);
    const groups = pageGroupsOf({
      documents: ['homepage/index', ...products, 'blog/a', 'blog/b'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'homepage/index',
      named: [],
    });
    expect(groups.thisPage).toStrictEqual(['homepage/index']);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'products', count: 120 },
      { collection: 'blog', count: 2 },
    ]);
    const rows = groups.thisPage.length + groups.thisPageLines.length;
    expect(rows).toBeLessThan(15);
  });

  it('shows a listing page: its own index, the entries it names, and the posts it reads whole as one line', () => {
    const posts = entriesOf('blog', 30);
    const groups = pageGroupsOf({
      documents: ['blog/-index', 'authors/ana', 'authors/lena', ...posts],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/-index',
      named: ['blog/-index', 'authors/ana', 'authors/lena'],
    });
    expect(groups.thisPage).toStrictEqual([
      'blog/-index',
      'authors/ana',
      'authors/lena',
    ]);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'blog', count: 30 },
    ]);
  });

  it('lists a fixed page under a collection permalink with its own entry first', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a', 'blog/about'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/about',
      named: ['blog/a', 'blog/about'],
    });
    expect(groups.thisPage).toStrictEqual(['blog/about', 'blog/a']);
  });

  it('does not list a home document that a footer reads on every page', () => {
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.thisPage).toStrictEqual(['blog/post']);
    expect(groups.thisPageLines).toStrictEqual([]);
    expect(groups.shared).toStrictEqual([]);
  });

  it.each([
    ['before the probe answers', undefined],
    [
      'when the page does not show it',
      evidenceOf({ 'homepage/index': NOT_SHOWN }),
    ],
  ])('lists no dirty home document a footer reads %s', (_, evidence) => {
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: ['homepage/index'],
      evidence,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.thisPage).toStrictEqual(['blog/post']);
    expect(groups.shared).toStrictEqual([]);
    expect(groups.metadata).toStrictEqual([]);
  });

  it.each([
    ['before the probe answers', undefined, []],
    ['once the probe shows it', shownAll(NAMED_FOLD_ABOVE + 1), ['blog/e1']],
  ])(
    'keeps a row for a changed entry of a folded collection only when it is shown: %s',
    (_, evidence, rows) => {
      const entries = entriesOf('blog', NAMED_FOLD_ABOVE + 1);
      const groups = pageGroupsOf({
        documents: entries,
        dirtyDocuments: ['blog/e1'],
        evidence,
        openDocument: undefined,
        own: undefined,
        named: entries,
      });
      expect(groups.thisPage).toStrictEqual(rows);
      expect(groups.thisPageLines).toStrictEqual([
        { collection: 'blog', count: NAMED_FOLD_ABOVE + 1 },
      ]);
    },
  );

  it('shows a page of a site that declares nothing: no names, no own entry, and every entry read without a name as a line', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a', 'data:src/menu.json'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
      elsewhere: new Set(),
    });
    expect(groups.thisPage).toStrictEqual([]);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'blog', count: 1 },
    ]);
    expect(groups.shared).toStrictEqual(['data:src/menu.json']);
  });

  it("lists another page's document the markers show only in the header, navigation or footer as shared, and one in the body as this page", () => {
    const evidence = evidenceOf({
      'homepage/index': {
        body: [['text']],
        head: [],
        allocated: [['text']],
        landmarks: { footer: [['text']] },
      },
      'pages/contact': {
        body: [['title']],
        head: [],
        allocated: [['title']],
        landmarks: { main: [['title']] },
      },
    });
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index', 'pages/contact'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index', 'pages/contact'],
      elsewhere: new Set(['homepage/index', 'pages/contact']),
    });
    expect(groups.shared).toStrictEqual(['homepage/index']);
    expect(groups.thisPage).toStrictEqual(['blog/post', 'pages/contact']);
  });

  it("leaves out another page's document the markers do not show, even with evidence", () => {
    const evidence = evidenceOf({
      'homepage/index': { body: [], head: [], allocated: [['text']] },
    });
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.shared).toStrictEqual([]);
    expect(groups.thisPage).toStrictEqual(['blog/post']);
    expect(groups.thisPageLines).toStrictEqual([]);
  });

  it("lists another page's document whose text shows in no landmark element as this page", () => {
    const evidence = evidenceOf({
      'homepage/index': { body: [['text']], head: [], allocated: [['text']] },
    });
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.shared).toStrictEqual([]);
    expect(groups.thisPage).toStrictEqual(['blog/post', 'homepage/index']);
  });

  it("puts the page's own document first under This page, even in a collection the site shares", () => {
    const groups = pageGroupsOf({
      documents: ['settings/site', 'settings/theme', 'blog/a'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'settings/site',
      sharedCollections: new Set(['settings']),
    });
    expect(groups.thisPage).toStrictEqual(['settings/site', 'blog/a']);
    expect(groups.shared).toStrictEqual(['settings/theme']);
  });

  it("puts the page's own data file under This page, and another data file under shared", () => {
    const groups = pageGroupsOf({
      documents: ['data:src/menu.json', 'data:src/theme.json'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'data:src/menu.json',
    });
    expect(groups.thisPage).toStrictEqual(['data:src/menu.json']);
    expect(groups.shared).toStrictEqual(['data:src/theme.json']);
  });

  it('lists the documents of a collection the site shares under shared, named by this page or not', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a', 'settings/site', 'settings/theme'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: ['blog/a', 'settings/site'],
      sharedCollections: new Set(['settings']),
    });
    expect(groups.shared).toStrictEqual(['settings/site', 'settings/theme']);
    expect(groups.thisPage).toStrictEqual(['blog/a']);
  });

  it('places a document a settings page names by the markers, not by the collection the site shares', () => {
    const evidence = evidenceOf({
      'settings/site': {
        body: [['text']],
        head: [],
        allocated: [['text']],
        landmarks: { footer: [['text']] },
      },
      'settings/menu': {
        body: [['title']],
        head: [],
        allocated: [['title']],
        landmarks: { main: [['title']] },
      },
    });
    const groups = pageGroupsOf({
      documents: ['blog/post', 'settings/site', 'settings/menu'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'settings/site', 'settings/menu'],
      elsewhere: new Set(['settings/site', 'settings/menu']),
      sharedCollections: new Set(['settings']),
    });
    expect(groups.shared).toStrictEqual(['settings/site']);
    expect(groups.thisPage).toStrictEqual(['blog/post', 'settings/menu']);
  });

  it("shows today's list from a bundle that sends no names: every entry is this page, the own entry first", () => {
    const products = entriesOf('products', 120);
    const groups = pageGroupsOf({
      documents: ['blog/a', ...products, 'homepage/index'],
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'homepage/index',
    });
    expect(groups.thisPage).toStrictEqual([
      'homepage/index',
      'blog/a',
      ...products,
    ]);
    expect(groups.thisPageLines).toStrictEqual([]);
  });

  it('keeps the rows of a collection of named entries up to the fold limit, and folds one more', () => {
    const rows = pageGroupsOf({
      documents: entriesOf('blog', NAMED_FOLD_ABOVE),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: entriesOf('blog', NAMED_FOLD_ABOVE),
    });
    expect(rows.thisPage).toHaveLength(NAMED_FOLD_ABOVE);
    expect(rows.thisPageLines).toStrictEqual([]);
    const folded = pageGroupsOf({
      documents: entriesOf('blog', NAMED_FOLD_ABOVE + 1),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: entriesOf('blog', NAMED_FOLD_ABOVE + 1),
    });
    expect(folded.thisPage).toStrictEqual([]);
    expect(folded.thisPageLines).toStrictEqual([
      { collection: 'blog', count: NAMED_FOLD_ABOVE + 1 },
    ]);
  });

  it('keeps the open document a row of This page when its collection folds', () => {
    const products = entriesOf('products', 120);
    const groups = pageGroupsOf({
      documents: products,
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: 'products/e5',
      own: undefined,
      named: products,
    });
    expect(groups.thisPage).toStrictEqual(['products/e5']);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'products', count: 120 },
    ]);
  });
});

describe('pageGroupsOf with an entry the page did not name', () => {
  it('shows the entries of a whole-collection read that the probe shows, and leaves out the rest', () => {
    const posts = entriesOf('blog', 30);
    const evidence = evidenceOf(
      Object.fromEntries(
        posts.map((key, at) => [key, at < 2 ? SHOWN : NOT_SHOWN]),
      ),
    );
    const groups = pageGroupsOf({
      documents: posts,
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(groups.thisPage).toStrictEqual(['blog/e0', 'blog/e1']);
    expect(groups.thisPageLines).toStrictEqual([]);
  });

  it('shows a collection read without names as its line while the probe is not complete, and as rows once it is', () => {
    const posts = entriesOf('blog', 12);
    const documents = ['blog/-index', ...posts];
    const waiting = pageGroupsOf({
      documents,
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/-index',
      named: ['blog/-index'],
    });
    expect(waiting.thisPage).toStrictEqual(['blog/-index']);
    expect(waiting.thisPageLines).toStrictEqual([
      { collection: 'blog', count: 12 },
    ]);

    const incomplete = pageGroupsOf({
      documents,
      dirtyDocuments: [],
      evidence: evidenceOf(
        Object.fromEntries(posts.map((key) => [key, SHOWN])),
        false,
      ),
      openDocument: undefined,
      own: 'blog/-index',
      named: ['blog/-index'],
    });
    expect(incomplete.thisPageLines).toStrictEqual([
      { collection: 'blog', count: 12 },
    ]);

    const probed = pageGroupsOf({
      documents,
      dirtyDocuments: [],
      evidence: evidenceOf({
        'blog/-index': SHOWN,
        'blog/e0': SHOWN,
        'blog/e1': SHOWN,
        ...Object.fromEntries(posts.slice(2).map((key) => [key, NOT_SHOWN])),
      }),
      openDocument: undefined,
      own: 'blog/-index',
      named: ['blog/-index'],
    });
    expect(probed.thisPage).toStrictEqual([
      'blog/-index',
      'blog/e0',
      'blog/e1',
    ]);
    expect(probed.thisPageLines).toStrictEqual([]);
  });

  it('keeps an entry read without a name in its collection line when it has a draft, until the probe answers', () => {
    const groups = pageGroupsOf({
      documents: entriesOf('blog', 3),
      dirtyDocuments: ['blog/e1'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(groups.thisPage).toStrictEqual([]);
    expect(groups.thisPageLines).toStrictEqual([
      { collection: 'blog', count: 3 },
    ]);
  });
});
