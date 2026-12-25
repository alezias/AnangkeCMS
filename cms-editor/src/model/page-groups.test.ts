import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { shownFieldsOf } from './field-map.ts';
import {
  ALSO_READ_FOLD_ABOVE,
  NAMED_FOLD_ABOVE,
  pageGroupsOf,
} from './page-groups.ts';

/** The evidence of a probe answer for a page, with the message's documents copied into a Map. */
function evidenceOf(documents: ShownMessage['documents'], complete = true) {
  return shownFieldsOf('/', documents, complete);
}

const SHOWN = { body: [['title']], head: [], allocated: [['title']] };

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

  it('puts a data file with no shown field in "Also read by this page", not in shared', () => {
    const evidence = evidenceOf({
      'data:src/menu.json': { body: [], head: [], allocated: [['title']] },
    });
    const groups = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.alsoRead).toStrictEqual(['data:src/menu.json']);
    expect(groups.shared).toStrictEqual([]);
  });

  it('lists a document the page does not show when it is the own entry or a draft', () => {
    const evidence = evidenceOf({
      'homepage/index': { body: [], head: [], allocated: [['title']] },
      'blog/a': { body: [], head: [], allocated: [['title']] },
    });
    const own = pageGroupsOf({
      documents: ['homepage/index', 'blog/a'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: 'homepage/index',
    });
    expect(own.thisPage).toStrictEqual(['homepage/index']);
    expect(own.alsoRead).toStrictEqual(['blog/a']);

    const draft = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: ['blog/a'],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(draft.thisPage).toStrictEqual(['blog/a']);
    expect(draft.alsoRead).toStrictEqual([]);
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

  it('collapses nothing without a complete probe', () => {
    const evidence = evidenceOf(
      { 'blog/a': { body: [], head: [], allocated: [['title']] } },
      false,
    );
    const groups = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: [],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a']);
    expect(groups.alsoRead).toStrictEqual([]);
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

  it('keeps a page whose render failed under 15 rows: its own entry, then the collections read without a name', () => {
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
    expect(groups.thisPageLines).toStrictEqual([]);
    expect(groups.alsoRead).toStrictEqual(['blog/a', 'blog/b']);
    expect(groups.alsoReadLines).toStrictEqual([
      { collection: 'products', count: 120 },
    ]);
    const rows =
      groups.thisPage.length +
      groups.thisPageLines.length +
      groups.alsoRead.length +
      groups.alsoReadLines.length;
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
    expect(groups.alsoRead).toStrictEqual([]);
    expect(groups.alsoReadLines).toStrictEqual([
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

  it('does not show a home document that a footer reads on every page, and leaves it in "Also read by this page"', () => {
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
    expect(groups.alsoRead).toStrictEqual(['homepage/index']);
  });

  it('lists a dirty home document a footer reads as a row of "Also read by this page"', () => {
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: ['homepage/index'],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.alsoRead).toStrictEqual(['homepage/index']);
  });

  it('shows a page of a site that declares nothing: no names, no own entry, and every entry read without a name', () => {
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
    expect(groups.alsoRead).toStrictEqual(['blog/a']);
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
    expect(groups.alsoRead).toStrictEqual([]);
  });

  it('keeps another page\'s document the markers do not show in "Also read by this page", even with evidence', () => {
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
    expect(groups.alsoRead).toStrictEqual(['homepage/index']);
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
    expect(groups.alsoRead).toStrictEqual([]);
    expect(groups.alsoReadLines).toStrictEqual([]);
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

  it('keeps the entries read without a name as rows up to the fold limit, and folds one more', () => {
    const rows = pageGroupsOf({
      documents: entriesOf('blog', ALSO_READ_FOLD_ABOVE),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(rows.alsoRead).toHaveLength(ALSO_READ_FOLD_ABOVE);
    expect(rows.alsoReadLines).toStrictEqual([]);
    const folded = pageGroupsOf({
      documents: entriesOf('blog', ALSO_READ_FOLD_ABOVE + 1),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(folded.alsoRead).toStrictEqual([]);
    expect(folded.alsoReadLines).toStrictEqual([
      { collection: 'blog', count: ALSO_READ_FOLD_ABOVE + 1 },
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
  it('shows the entries of a whole-collection read that the probe shows, and looks through the rest of the collection', () => {
    const posts = entriesOf('blog', 30);
    const evidence = evidenceOf(
      Object.fromEntries(
        posts.map((key, at) => [
          key,
          at < 2 ? SHOWN : { body: [], head: [], allocated: [['title']] },
        ]),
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
    expect(groups.alsoRead).toStrictEqual([]);
    expect(groups.alsoReadLines).toStrictEqual([
      { collection: 'blog', count: 28 },
    ]);
  });
});
