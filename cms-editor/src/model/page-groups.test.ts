import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { shownFieldsOf } from './field-map.ts';
import {
  LOOKED_FOLD_ABOVE,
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

  it('puts a data file with no shown field in the not-shown group, not in shared', () => {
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
    expect(groups.notShown).toStrictEqual(['data:src/menu.json']);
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
    expect(own.notShown).toStrictEqual(['blog/a']);

    const draft = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: ['blog/a'],
      evidence,
      openDocument: undefined,
      own: undefined,
    });
    expect(draft.thisPage).toStrictEqual(['blog/a']);
    expect(draft.notShown).toStrictEqual([]);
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
    expect(groups.notShown).toStrictEqual([]);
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
    expect(groups.lookedThrough).toStrictEqual(['blog/a', 'blog/b']);
    expect(groups.lookedThroughLines).toStrictEqual([
      { collection: 'products', count: 120 },
    ]);
    const rows =
      groups.thisPage.length +
      groups.thisPageLines.length +
      groups.lookedThrough.length +
      groups.lookedThroughLines.length;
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
    expect(groups.lookedThrough).toStrictEqual([]);
    expect(groups.lookedThroughLines).toStrictEqual([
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

  it('does not show a home document that a footer reads on every page, and leaves it in not shown', () => {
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
    expect(groups.lookedThrough).toStrictEqual([]);
    expect(groups.notShown).toStrictEqual(['homepage/index']);
  });

  it('lists a dirty home document a footer reads as a row of the looked-through group', () => {
    const groups = pageGroupsOf({
      documents: ['blog/post', 'homepage/index'],
      dirtyDocuments: ['homepage/index'],
      evidence: undefined,
      openDocument: undefined,
      own: 'blog/post',
      named: ['blog/post', 'homepage/index'],
      elsewhere: new Set(['homepage/index']),
    });
    expect(groups.lookedThrough).toStrictEqual(['homepage/index']);
    expect(groups.notShown).toStrictEqual([]);
  });

  it('shows a page of a site that declares nothing: no names, no own entry, and every entry looked through', () => {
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
    expect(groups.lookedThrough).toStrictEqual(['blog/a']);
    expect(groups.shared).toStrictEqual(['data:src/menu.json']);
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
    expect(groups.lookedThrough).toStrictEqual([]);
    expect(groups.lookedThroughLines).toStrictEqual([]);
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

  it('keeps the collection of looked-through entries as rows up to the fold limit, and folds one more', () => {
    const rows = pageGroupsOf({
      documents: entriesOf('blog', LOOKED_FOLD_ABOVE),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(rows.lookedThrough).toHaveLength(LOOKED_FOLD_ABOVE);
    expect(rows.lookedThroughLines).toStrictEqual([]);
    const folded = pageGroupsOf({
      documents: entriesOf('blog', LOOKED_FOLD_ABOVE + 1),
      dirtyDocuments: [],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
      named: [],
    });
    expect(folded.lookedThrough).toStrictEqual([]);
    expect(folded.lookedThroughLines).toStrictEqual([
      { collection: 'blog', count: LOOKED_FOLD_ABOVE + 1 },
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
    expect(groups.lookedThrough).toStrictEqual([]);
    expect(groups.lookedThroughLines).toStrictEqual([
      { collection: 'blog', count: 28 },
    ]);
    expect(groups.notShown).toStrictEqual([]);
  });
});
