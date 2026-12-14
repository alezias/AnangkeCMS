import { describe, expect, it } from 'vitest';
import type { DocumentEntry } from '../bundle/read.ts';
import type { SaveChange } from './body.ts';
import { needsRebuild, touches } from './rebuild.ts';

// A build-time document of the bundle, with the given fields (absent for none).
const buildTime = (fields?: string[]): DocumentEntry => ({
  key: 'data:src/config/config.json',
  file: 'src/config/config.json',
  format: 'json',
  buildTime: true,
  buildTimeFields: fields,
  revision: 'r',
});

// A change that updates `document` to `data`.
const update = (document: string, data: unknown): SaveChange => ({
  document,
  baseRevision: 'r',
  deleted: false,
  data,
});

const DOC = 'data:src/config/config.json';

describe('needsRebuild', () => {
  it('is true when a listed field changed', () => {
    const stored = new Map([[DOC, { site: { base_url: '/a', name: 'x' } }]]);
    expect(
      needsRebuild(
        [update(DOC, { site: { base_url: '/b', name: 'x' } })],
        new Map([[DOC, buildTime(['site.base_url'])]]),
        stored,
      ),
    ).toBe(true);
  });

  it('is false when only an unlisted field changed', () => {
    const stored = new Map([[DOC, { site: { base_url: '/a', name: 'x' } }]]);
    expect(
      needsRebuild(
        [update(DOC, { site: { base_url: '/a', name: 'y' } })],
        new Map([[DOC, buildTime(['site.base_url'])]]),
        stored,
      ),
    ).toBe(false);
  });

  it('compares the canonical JSON, so the order of keys does not count', () => {
    const stored = new Map([[DOC, { site: { a: 1, b: 2 } }]]);
    expect(
      needsRebuild(
        [update(DOC, { site: { b: 2, a: 1 } })],
        new Map([[DOC, buildTime(['site'])]]),
        stored,
      ),
    ).toBe(false);
  });

  it('treats * as the whole value', () => {
    const documents = new Map([[DOC, buildTime(['*'])]]);
    const stored = new Map([[DOC, { a: 1 }]]);
    expect(needsRebuild([update(DOC, { a: 1 })], documents, stored)).toBe(
      false,
    );
    expect(needsRebuild([update(DOC, { a: 2 })], documents, stored)).toBe(true);
  });

  it('is true when a document with build-time fields is deleted', () => {
    expect(
      needsRebuild(
        [{ document: DOC, baseRevision: 'r', deleted: true }],
        new Map([[DOC, buildTime(['*'])]]),
        new Map(),
      ),
    ).toBe(true);
  });

  it('is false for a deleted document with no build-time fields', () => {
    expect(
      needsRebuild(
        [{ document: DOC, baseRevision: 'r', deleted: true }],
        new Map([[DOC, buildTime([])]]),
        new Map(),
      ),
    ).toBe(false);
  });

  it('is false for a document with no list of build-time fields', () => {
    const stored = new Map([[DOC, { a: 1 }]]);
    expect(
      needsRebuild(
        [update(DOC, { a: 2 })],
        new Map([[DOC, buildTime(undefined)]]),
        stored,
      ),
    ).toBe(false);
  });

  it('is false for a create, which the bundle does not hold', () => {
    expect(
      needsRebuild(
        [
          {
            document: 'blog/new',
            baseRevision: null,
            deleted: false,
            data: {},
          },
        ],
        new Map(),
        new Map(),
      ),
    ).toBe(false);
  });

  it('does not read an inherited property as a build-time field', () => {
    const stored = new Map([[DOC, { a: 1 }]]);
    expect(
      needsRebuild(
        [update(DOC, { a: 1 })],
        new Map([[DOC, buildTime(['constructor', 'toString'])]]),
        stored,
      ),
    ).toBe(false);
  });

  it('is true when a listed field is added or removed', () => {
    const documents = new Map([[DOC, buildTime(['site.base_url'])]]);
    expect(
      needsRebuild(
        [update(DOC, { site: { base_url: '/b' } })],
        documents,
        new Map([[DOC, {}]]),
      ),
    ).toBe(true);
    expect(
      needsRebuild(
        [update(DOC, {})],
        documents,
        new Map([[DOC, { site: { base_url: '/a' } }]]),
      ),
    ).toBe(true);
  });

  it('is false when a listed field is missing on both sides', () => {
    expect(
      needsRebuild(
        [update(DOC, { site: {} })],
        new Map([[DOC, buildTime(['site.base_url'])]]),
        new Map([[DOC, { site: {} }]]),
      ),
    ).toBe(false);
  });

  it('reads nothing past a value that is not a plain object', () => {
    const stored = new Map([[DOC, { site: null, title: 'abc', items: ['a'] }]]);
    expect(
      needsRebuild(
        [update(DOC, { site: null, title: 'abcd', items: ['b'] })],
        new Map([
          [DOC, buildTime(['site.base_url', 'title.length', 'items.0'])],
        ]),
        stored,
      ),
    ).toBe(false);
    // No stored value at all, as for an update whose file could not be read.
    expect(
      needsRebuild(
        [update(DOC, { site: null })],
        new Map([[DOC, buildTime(['site.base_url'])]]),
        new Map(),
      ),
    ).toBe(false);
  });

  it('reads an own key named __proto__ as a value', () => {
    // JSON.parse makes __proto__ an own key, so the field is read rather than the prototype.
    expect(
      needsRebuild(
        [update(DOC, JSON.parse('{"__proto__": {}}'))],
        new Map([[DOC, buildTime(['__proto__'])]]),
        new Map([[DOC, {}]]),
      ),
    ).toBe(true);
  });

  it('reads the keys a document has, not the spelling of the path', () => {
    // A map key that looks like an index is a key: `settings.0.title` reads it.
    expect(
      needsRebuild(
        [update(DOC, { settings: { '0': { title: 'b' } } })],
        new Map([[DOC, buildTime(['settings.0.title'])]]),
        new Map([[DOC, { settings: { '0': { title: 'a' } } }]]),
      ),
    ).toBe(true);
    // A literal key that holds brackets is a key too.
    expect(
      needsRebuild(
        [update(DOC, { 'settings[prod]': { title: 'b' } })],
        new Map([[DOC, buildTime(['settings[prod].title'])]]),
        new Map([[DOC, { 'settings[prod]': { title: 'a' } }]]),
      ),
    ).toBe(true);
    // A literal key that holds a dot is not what a path split on dots reads.
    expect(
      needsRebuild(
        [update(DOC, { 'settings.title': 'b' })],
        new Map([[DOC, buildTime(['settings.title'])]]),
        new Map([[DOC, { 'settings.title': 'a' }]]),
      ),
    ).toBe(false);
    // An array is not walked: a `length` step finds no value there.
    expect(
      needsRebuild(
        [update(DOC, { blocks: ['a'] })],
        new Map([[DOC, buildTime(['blocks.length'])]]),
        new Map([[DOC, { blocks: [] }]]),
      ),
    ).toBe(false);
    // An own key that is empty is read like any other key, so a trailing dot finds it.
    expect(
      needsRebuild(
        [update(DOC, { a: { '': 'y' } })],
        new Map([[DOC, buildTime(['a.'])]]),
        new Map([[DOC, { a: { '': 'x' } }]]),
      ),
    ).toBe(true);
  });

  it('reads an item path at its list, so a row added, edited or removed asks for a rebuild', () => {
    const documents = new Map([[DOC, buildTime(['blocks[].title'])]]);
    const stored = new Map([[DOC, { blocks: [{ title: 'a' }], other: 'x' }]]);
    // A row added.
    expect(
      needsRebuild(
        [update(DOC, { blocks: [{ title: 'a' }, { title: 'b' }], other: 'x' })],
        documents,
        stored,
      ),
    ).toBe(true);
    // A row edited.
    expect(
      needsRebuild(
        [update(DOC, { blocks: [{ title: 'b' }], other: 'x' })],
        documents,
        stored,
      ),
    ).toBe(true);
    // A row removed.
    expect(
      needsRebuild(
        [update(DOC, { blocks: [], other: 'x' })],
        documents,
        stored,
      ),
    ).toBe(true);
    // Another field changed: the list is the same, so this path is not one.
    expect(
      needsRebuild(
        [update(DOC, { blocks: [{ title: 'a' }], other: 'y' })],
        documents,
        stored,
      ),
    ).toBe(false);
    // A numeric step stays a plain-object walk, which an array stops: the documented limit.
    expect(
      needsRebuild(
        [update(DOC, { blocks: [{ title: 'b' }], other: 'x' })],
        new Map([[DOC, buildTime(['blocks.0.title'])]]),
        stored,
      ),
    ).toBe(false);
  });
});

describe('touches', () => {
  it('is true for a deletion when there are fields to check', () => {
    expect(
      touches({ document: DOC, deleted: true }, ['site.base_url'], new Map()),
    ).toBe(true);
  });

  it('is false for a deletion when there are no fields, or none is given', () => {
    expect(touches({ document: DOC, deleted: true }, [], new Map())).toBe(
      false,
    );
    expect(
      touches({ document: DOC, deleted: true }, undefined, new Map()),
    ).toBe(false);
  });

  it('is false for any update when no fields are given, even one that changed the value', () => {
    const stored = new Map([[DOC, 'a']]);
    const change = { document: DOC, deleted: false, data: 'b' };
    expect(touches(change, undefined, stored)).toBe(false);
    expect(touches(change, [], stored)).toBe(false);
  });

  it('checks the fields it is given, not the ones a document declares', () => {
    const stored = new Map([[DOC, { data: { title: 'a' }, body: 'x' }]]);
    const change = {
      document: DOC,
      deleted: false,
      data: { data: { title: 'a' }, body: 'y' },
    };
    expect(touches(change, ['body'], stored)).toBe(true);
    expect(touches(change, ['data.title'], stored)).toBe(false);
  });

  it('is true when a field gains a value that the stored value lacks, and false when both lack it', () => {
    expect(
      touches(
        { document: DOC, deleted: false, data: { body: 'x' } },
        ['body'],
        new Map(),
      ),
    ).toBe(true);
    expect(
      touches({ document: DOC, deleted: false, data: {} }, ['body'], new Map()),
    ).toBe(false);
  });

  it('compares the whole value for `*`, and the canonical text of an object', () => {
    const stored = new Map([[DOC, { b: 1, a: 2 }]]);
    expect(
      touches(
        { document: DOC, deleted: false, data: { a: 2, b: 1 } },
        ['*'],
        stored,
      ),
    ).toBe(false);
    expect(
      touches(
        { document: DOC, deleted: false, data: { a: 2, b: 3 } },
        ['*'],
        stored,
      ),
    ).toBe(true);
  });
});
