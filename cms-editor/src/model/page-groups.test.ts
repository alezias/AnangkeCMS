import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { shownFieldsOf } from './field-map.ts';
import { pageGroupsOf } from './page-groups.ts';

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

  it('shows a draft of this page in its group and in unsaved changes', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a', 'blog/b'],
      dirtyDocuments: ['blog/b'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a', 'blog/b']);
    expect(groups.unsaved).toStrictEqual(['blog/b']);
  });

  it('lists a draft of another page only in unsaved changes', () => {
    const groups = pageGroupsOf({
      documents: ['blog/a'],
      dirtyDocuments: ['blog/z', 'data:src/menu.json'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.thisPage).toStrictEqual(['blog/a']);
    expect(groups.shared).toStrictEqual([]);
    expect(groups.unsaved).toStrictEqual(['blog/z', 'data:src/menu.json']);
  });

  it('lists a shared draft in shared and in unsaved changes', () => {
    const groups = pageGroupsOf({
      documents: ['data:src/menu.json'],
      dirtyDocuments: ['data:src/menu.json'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.shared).toStrictEqual(['data:src/menu.json']);
    expect(groups.unsaved).toStrictEqual(['data:src/menu.json']);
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

  it('keeps the unsaved changes in the order they were given', () => {
    const groups = pageGroupsOf({
      documents: [],
      dirtyDocuments: ['pages/z', 'blog/a', 'data:src/menu.json'],
      evidence: undefined,
      openDocument: undefined,
      own: undefined,
    });
    expect(groups.unsaved).toStrictEqual([
      'pages/z',
      'blog/a',
      'data:src/menu.json',
    ]);
  });
});
