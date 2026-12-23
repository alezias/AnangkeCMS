import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { splitDocuments } from './document-split.ts';
import { shownFieldsOf } from './field-map.ts';

/** The evidence of a probe answer for this path, with the message's documents copied into a Map. */
function evidenceOf(documents: ShownMessage['documents'], complete = true) {
  return shownFieldsOf('/homes/saas', documents, complete);
}

const NONE: ReadonlySet<string> = new Set();

describe('splitDocuments', () => {
  it('lists a document with a body locator, and keeps the render order', () => {
    const evidence = evidenceOf({
      'blog/b': { body: [['title']], head: [], allocated: [['title']] },
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
    });
    expect(splitDocuments(['blog/a', 'blog/b'], evidence, NONE)).toStrictEqual({
      listed: ['blog/a', 'blog/b'],
      metadata: [],
      notShown: [],
    });
  });

  it('lists a document with a field the probe knows nothing about', () => {
    const skipped = [['logo']];
    const evidence = evidenceOf({
      'data:a.json': { body: [], head: [], allocated: [['title']], skipped },
      'data:b.json': {
        body: [],
        head: [['title']],
        allocated: [['title']],
        skipped,
      },
    });
    const keys = ['data:a.json', 'data:b.json'];
    expect(splitDocuments(keys, evidence, NONE)).toStrictEqual({
      listed: keys,
      metadata: [],
      notShown: [],
    });
  });

  it('lists a document with a body locator even when it also has a head one', () => {
    const evidence = evidenceOf({
      'blog/a': {
        body: [['title']],
        head: [['description']],
        allocated: [['title'], ['description']],
      },
    });
    expect(splitDocuments(['blog/a'], evidence, NONE)).toStrictEqual({
      listed: ['blog/a'],
      metadata: [],
      notShown: [],
    });
  });

  it('collapses a document whose only locator is in the head as used in metadata', () => {
    const evidence = evidenceOf({
      'blog/a': {
        body: [],
        head: [['description']],
        allocated: [['description']],
      },
    });
    expect(splitDocuments(['blog/a'], evidence, NONE)).toStrictEqual({
      listed: [],
      metadata: ['blog/a'],
      notShown: [],
    });
  });

  it('collapses a document with allocated tokens and no locator as not shown', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [], allocated: [['title'], ['body']] },
    });
    expect(splitDocuments(['blog/a'], evidence, NONE)).toStrictEqual({
      listed: [],
      metadata: [],
      notShown: ['blog/a'],
    });
  });

  it('treats a document without an allocated list as one with no tokens', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [] },
    });
    expect(splitDocuments(['blog/a'], evidence, NONE)).toStrictEqual({
      listed: ['blog/a'],
      metadata: [],
      notShown: [],
    });
  });

  it('keeps a document with no allocated token in the list, as it has no evidence', () => {
    const evidence = evidenceOf({});
    expect(splitDocuments(['blog/a'], evidence, NONE)).toStrictEqual({
      listed: ['blog/a'],
      metadata: [],
      notShown: [],
    });
  });

  it('splits nothing when the probe is not complete', () => {
    const evidence = evidenceOf(
      {
        'blog/a': { body: [['title']], head: [], allocated: [['title']] },
        'blog/b': { body: [], head: [], allocated: [['title']] },
        'blog/c': { body: [], head: [['meta']], allocated: [['meta']] },
      },
      false,
    );
    expect(
      splitDocuments(['blog/a', 'blog/b', 'blog/c'], evidence, NONE),
    ).toStrictEqual({
      listed: ['blog/a', 'blog/b', 'blog/c'],
      metadata: [],
      notShown: [],
    });
  });

  it('splits nothing without a probe answer', () => {
    expect(splitDocuments(['blog/a', 'blog/b'], undefined, NONE)).toStrictEqual(
      {
        listed: ['blog/a', 'blog/b'],
        metadata: [],
        notShown: [],
      },
    );
  });

  it('never collapses a pinned document, whether it has a head or an allocated locator', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [], allocated: [['title']] },
      'blog/b': { body: [], head: [['meta']], allocated: [['meta']] },
      'blog/c': { body: [], head: [], allocated: [['title']] },
    });
    expect(
      splitDocuments(
        ['blog/a', 'blog/b', 'blog/c'],
        evidence,
        new Set(['blog/a', 'blog/b']),
      ),
    ).toStrictEqual({
      listed: ['blog/a', 'blog/b'],
      metadata: [],
      notShown: ['blog/c'],
    });
  });

  it('lists a document the probe does not know, including keys that name a prototype member', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [], allocated: [['title']] },
    });
    expect(
      splitDocuments(['blog/a', 'constructor', '__proto__'], evidence, NONE),
    ).toStrictEqual({
      listed: ['constructor', '__proto__'],
      metadata: [],
      notShown: ['blog/a'],
    });
  });

  it('keeps the read order of the listed documents when a pinned one sits between collapsed ones', () => {
    const evidence = evidenceOf({
      'blog/a': { body: [], head: [], allocated: [['title']] },
      'blog/b': { body: [['title']], head: [], allocated: [['title']] },
      'blog/c': { body: [], head: [], allocated: [['title']] },
      'blog/d': { body: [], head: [], allocated: [['title']] },
    });
    expect(
      splitDocuments(
        ['blog/a', 'blog/b', 'blog/c', 'blog/d'],
        evidence,
        new Set(['blog/c']),
      ),
    ).toStrictEqual({
      listed: ['blog/b', 'blog/c'],
      metadata: [],
      notShown: ['blog/a', 'blog/d'],
    });
  });

  it('keeps each group in the order the page read its documents', () => {
    const evidence = evidenceOf({
      'blog/c': { body: [], head: [], allocated: [['title']] },
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
      'blog/d': { body: [], head: [['meta']], allocated: [['meta']] },
      'blog/b': { body: [], head: [], allocated: [['title']] },
    });
    expect(
      splitDocuments(['blog/a', 'blog/b', 'blog/c', 'blog/d'], evidence, NONE),
    ).toStrictEqual({
      listed: ['blog/a'],
      metadata: ['blog/d'],
      notShown: ['blog/b', 'blog/c'],
    });
  });
});
