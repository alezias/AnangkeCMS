import { effect } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { isUnsavedAdd, noteAdd } from './add-numbers.ts';
import { createDraftStore } from './draft-store.ts';

describe('createDraftStore: the file of a new document', () => {
  const NOTHING = { revision: null, value: undefined };
  const copy = { baseRevision: null, value: { t: 'A' }, file: 'x/a.mdx' };

  it('stays through an edit and a discard that is taken back, and goes with the first save', () => {
    const store = createDraftStore();
    store.open('a', NOTHING, copy);
    store.set('a', ['t'], 'B');
    expect(store.entry('a')?.value.file).toBe('x/a.mdx');
    const discarded = store.discard('a');
    store.reinstate(discarded);
    expect(store.entry('a')?.value.file).toBe('x/a.mdx');
    store.saved('a', 'r1', { t: 'B' });
    expect(store.entry('a')?.value).not.toHaveProperty('file');
  });
});

describe('createDraftStore: open', () => {
  it('opens a document without a stored draft as fresh and clean, at the server revision', () => {
    const store = createDraftStore();
    const outcome = store.open('a.md', {
      revision: 'r1',
      value: { title: 'A' },
    });
    expect(outcome).toBe('fresh');
    expect(store.entry('a.md')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'A' },
      dirty: false,
    });
  });

  it('restores a stored draft on the same revision, dirty only when it differs from the server value', () => {
    const store = createDraftStore();
    const outcome = store.open(
      'a',
      { revision: 'r1', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    expect(outcome).toBe('restored');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'B' },
      dirty: true,
    });
  });

  it('restores a stored draft equal to the server value as clean, so saving sends nothing', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r1', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'A' } },
    );
    expect(store.entry('a')?.value.dirty).toBe(false);
    expect(store.dirtyKeys()).toStrictEqual([]);
  });

  it('restores a stored draft on another revision as restored-changed, keeping the draft revision', () => {
    const store = createDraftStore();
    const outcome = store.open(
      'a',
      { revision: 'r2', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    expect(outcome).toBe('restored-changed');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'B' },
      dirty: true,
    });
  });

  it('marks a restored-changed draft clean when it equals the server value now', () => {
    const store = createDraftStore();
    const outcome = store.open(
      'a',
      { revision: 'r2', value: { title: 'B' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    expect(outcome).toBe('restored-changed');
    expect(store.entry('a')?.value.dirty).toBe(false);
  });

  it('reopening keeps the same signal and replaces its value', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    const first = store.entry('a');
    store.open('a', { revision: 'r9', value: { title: 'C' } });
    expect(store.entry('a')).toBe(first);
    expect(first?.value).toStrictEqual({
      baseRevision: 'r9',
      value: { title: 'C' },
      dirty: false,
    });
  });

  it('treats a document key named __proto__ as an ordinary key', () => {
    const store = createDraftStore();
    store.open('__proto__', { revision: 'r1', value: { title: 'A' } });
    expect(store.entry('__proto__')?.value.value).toStrictEqual({
      title: 'A',
    });
    expect(store.entry('constructor')).toBeUndefined();
    expect(store.dirtyKeys()).toStrictEqual([]);
  });
});

describe('createDraftStore: set and dirty', () => {
  it('makes an edited entry dirty, and clean again when the base value is set back', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['title'], 'B');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'B' },
      dirty: true,
    });
    store.set('a', ['title'], 'A');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'A' },
      dirty: false,
    });
  });

  it('stays clean when a set writes the same primitive', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['title'], 'A');
    expect(store.entry('a')?.value.dirty).toBe(false);
  });

  it.each([
    [
      'an equal object with its keys in another order',
      { y: [1, 2], x: 1 },
      false,
    ],
    ['an array item that differs', { y: [1, 3], x: 1 }, true],
    ['an array that is longer', { y: [1, 2, 3], x: 1 }, true],
    ['an object with one more key', { y: [1, 2], x: 1, z: null }, true],
    ['an object with one key missing', { x: 1 }, true],
    ['an array in place of an object', [], true],
    ['null in place of an object', null, true],
    [
      'an array shorter than the stored one, with its items at the start',
      { y: [1], x: 1 },
      true,
    ],
    [
      'an object with the keys of the stored array',
      { y: { 0: 1, 1: 2 }, x: 1 },
      true,
    ],
    ['a string in place of the stored array', { y: 'ab', x: 1 }, true],
  ])(
    'compares structurally: %s',
    (_label: string, candidate: unknown, dirty: boolean) => {
      const store = createDraftStore();
      store.open('a', {
        revision: 'r1',
        value: { meta: { x: 1, y: [1, 2] } },
      });
      store.set('a', ['meta'], candidate);
      expect(store.entry('a')?.value.dirty).toBe(dirty);
    },
  );

  it('treats an array and a string with the same characters as different', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { items: 'ab' } });
    store.set('a', ['items'], ['a', 'b']);
    expect(store.entry('a')?.value.dirty).toBe(true);
  });

  it('keeps keys the schema does not know when a field is set', () => {
    const store = createDraftStore();
    store.open('a', {
      revision: 'r1',
      value: { title: 'A', legacy: { n: 1 } },
    });
    store.set('a', ['title'], 'B');
    expect(store.entry('a')?.value.value).toStrictEqual({
      title: 'B',
      legacy: { n: 1 },
    });
  });

  it('throws, naming the document, when a set is made on a document that is not open', () => {
    const store = createDraftStore();
    expect(() => store.set('missing', ['a'], 1)).toThrowError(
      new Error('document is not open: missing'),
    );
  });
});

describe('createDraftStore: discard', () => {
  it('returns a document to the server value and revision, clean', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r2', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    store.discard('a');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r2',
      value: { title: 'A' },
      dirty: false,
    });
  });

  it('throws, naming the document, when it is not open', () => {
    const store = createDraftStore();
    expect(() => store.discard('missing')).toThrowError(
      new Error('document is not open: missing'),
    );
  });
});

describe('createDraftStore: field signals', () => {
  it('a field signal runs its readers only when its own path changes', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A', body: 'x' } });
    const title = store.field('a', ['title']);
    const seen: unknown[] = [];
    const dispose = effect(() => {
      seen.push(title.value);
    });
    store.set('a', ['body'], 'y');
    expect(seen).toStrictEqual(['A']);
    store.set('a', ['title'], 'B');
    expect(seen).toStrictEqual(['A', 'B']);
    dispose();
  });

  it('throws, naming the document, when a field is asked for on a document that is not open', () => {
    const store = createDraftStore();
    expect(() => store.field('missing', ['a'])).toThrowError(
      new Error('document is not open: missing'),
    );
  });
});

describe('createDraftStore: lookups', () => {
  it('has no entry for a document that is not open', () => {
    const store = createDraftStore();
    expect(store.entry('missing')).toBeUndefined();
  });

  it('lists every open entry, and only the dirty keys', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { t: 'A' } });
    store.open('b', { revision: 'r1', value: { t: 'B' } });
    store.set('b', ['t'], 'C');
    expect([...store.entries().keys()]).toStrictEqual(['a', 'b']);
    expect(store.entries().get('b')?.dirty).toBe(true);
    expect(store.dirtyKeys()).toStrictEqual(['b']);
  });
});

describe('createDraftStore: the entry object is the version of a document', () => {
  it('a write makes a new entry object, also when a later write brings back the value it had', () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
    const opened = store.entry('blog/a')?.peek();
    store.set('blog/a', ['title'], 'B');
    store.set('blog/a', ['title'], 'A');
    const back = store.entry('blog/a')?.peek();
    expect(back).not.toBe(opened);
    expect(back).toMatchObject({ dirty: false, value: { title: 'A' } });
  });

  it('a scalar edited 2 -> 3 -> 2 gets a new entry object as well', () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 2 });
    const opened = store.entry('landing/product')?.peek();
    store.set('landing/product', [], 3);
    store.set('landing/product', [], 2);
    expect(store.entry('landing/product')?.peek()).not.toBe(opened);
    expect(store.entry('landing/product')?.peek().value).toBe(2);
  });
});

describe('createDraftStore: forget and new documents', () => {
  it('drops a document entry, dirty or not, so it is no longer listed as dirty', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    expect(store.dirtyKeys()).toEqual(['a']);
    store.forget('a');
    expect(store.entry('a')).toBeUndefined();
    expect(store.entries().has('a')).toBe(false);
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('notifies the dirty keys when a dirty document is forgotten', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    const seen: (readonly string[])[] = [];
    const stop = effect(() => {
      seen.push(store.dirtyKeysChanged().value);
    });
    store.forget('a');
    expect(seen).toEqual([['a'], []]);
    stop();
  });

  it('forgets a document the server does not have when it is discarded, since it has no value to return to', () => {
    const store = createDraftStore();
    store.open(
      'blog/new',
      { revision: null, value: undefined },
      { baseRevision: null, value: { title: 'New' } },
    );
    expect(store.entry('blog/new')?.peek().dirty).toBe(true);
    store.discard('blog/new');
    expect(store.entry('blog/new')).toBeUndefined();
  });

  it('does nothing when it forgets a document that is not open', () => {
    const store = createDraftStore();
    expect(() => store.forget('missing')).not.toThrow();
    expect(store.entries().size).toBe(0);
  });
});

describe('createDraftStore: changed', () => {
  const open = () => {
    const store = createDraftStore();
    store.open('a', {
      revision: 'r1',
      value: { title: 'A', meta: { author: 'X', tags: ['t1'] }, n: 1 },
    });
    return store;
  };

  it('is false for every path of a document that was just opened', () => {
    const store = open();
    for (const path of [[], ['title'], ['meta'], ['meta', 'tags', 0], ['gone']])
      expect(store.changed('a', path).value).toBe(false);
  });

  it('is true for the edited path and for each container above it, and false for the others', () => {
    const store = open();
    store.set('a', ['meta', 'tags', 0], 't2');
    expect(store.changed('a', ['meta', 'tags', 0]).value).toBe(true);
    expect(store.changed('a', ['meta', 'tags']).value).toBe(true);
    expect(store.changed('a', ['meta']).value).toBe(true);
    expect(store.changed('a', []).value).toBe(true);
    expect(store.changed('a', ['meta', 'author']).value).toBe(false);
    expect(store.changed('a', ['title']).value).toBe(false);
  });

  it('is false again when the value is typed back, and still true for a field that stays changed', () => {
    const store = open();
    const title = store.changed('a', ['title']);
    const n = store.changed('a', ['n']);
    store.set('a', ['title'], 'AB');
    store.set('a', ['n'], 2);
    store.set('a', ['title'], 'A');
    expect(title.value).toBe(false);
    expect(n.value).toBe(true);
  });

  it('compares an edited list structurally', () => {
    const store = open();
    store.set('a', ['meta', 'tags'], ['t1', 't2']);
    expect(store.changed('a', ['meta']).value).toBe(true);
    store.set('a', ['meta', 'tags'], ['t1']);
    expect(store.changed('a', ['meta']).value).toBe(false);
  });

  it('marks the added rows of a saved value as saved before the base moves', () => {
    const store = open();
    const tags = ['t1'];
    noteAdd([], tags);
    store.set('a', ['meta', 'tags'], tags);
    const seen: boolean[] = [];
    const dispose = effect(() => {
      store.savedValue('a').value;
      seen.push(isUnsavedAdd(tags, 0));
    });
    store.saved('a', 'r2', store.entry('a')?.value.value);
    expect(seen).toStrictEqual([true, false]);
    dispose();
  });

  it('follows a save, which moves the base to the saved value', () => {
    const store = open();
    const title = store.changed('a', ['title']);
    store.set('a', ['title'], 'B');
    expect(title.value).toBe(true);
    store.saved('a', 'r2', {
      title: 'B',
      meta: { author: 'X', tags: ['t1'] },
      n: 1,
    });
    expect(title.value).toBe(false);
  });

  it('follows a reopen over a stored draft', () => {
    const store = open();
    const title = store.changed('a', ['title']);
    store.open(
      'a',
      { revision: 'r1', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'Z' } },
    );
    expect(title.value).toBe(true);
  });

  it('notifies a reader only when the answer flips, not on each keystroke', () => {
    const store = open();
    const title = store.changed('a', ['title']);
    const seen: boolean[] = [];
    const dispose = effect(() => {
      seen.push(title.value);
    });
    store.set('a', ['title'], 'AB');
    store.set('a', ['title'], 'ABC');
    store.set('a', ['n'], 5);
    expect(seen).toStrictEqual([false, true]);
    store.set('a', ['title'], 'A');
    expect(seen).toStrictEqual([false, true, false]);
    dispose();
  });

  it('does not look at the base value of a path that did not change when another one does', () => {
    const store = open();
    const meta = store.changed('a', ['meta']);
    const seen: boolean[] = [];
    const dispose = effect(() => {
      seen.push(meta.value);
    });
    store.set('a', ['title'], 'AB');
    store.set('a', ['n'], 9);
    expect(seen).toStrictEqual([false]);
    dispose();
  });

  it('treats a path the document lacks as unchanged until a value is written there', () => {
    const store = open();
    const added = store.changed('a', ['extra']);
    expect(added.value).toBe(false);
    store.set('a', ['extra'], 'x');
    expect(added.value).toBe(true);
  });

  it('throws, naming the document, when it is not open', () => {
    const store = createDraftStore();
    expect(() => store.changed('missing', ['a'])).toThrowError(
      new Error('document is not open: missing'),
    );
  });
});

describe('createDraftStore: discard and reinstate', () => {
  it('hands back the dropped draft and its base', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r2', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    expect(store.discard('a')).toStrictEqual({
      documentKey: 'a',
      draft: { baseRevision: 'r1', value: { title: 'B' } },
      base: { revision: 'r2', value: { title: 'A' } },
    });
  });

  it('reinstates the draft with its own revision, dirty, on the same signal', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r2', value: { title: 'A' } },
      { baseRevision: 'r1', value: { title: 'B' } },
    );
    const signalBefore = store.entry('a');
    const discarded = store.discard('a');
    expect(store.reinstate(discarded)).toBe(true);
    expect(store.entry('a')).toBe(signalBefore);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'B' },
      dirty: true,
    });
  });

  it('reinstates the same value object, so the draft is the one that was dropped', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['title'], 'B');
    const dropped = store.entry('a')?.peek().value;
    const discarded = store.discard('a');
    store.reinstate(discarded);
    expect(store.entry('a')?.peek().value).toBe(dropped);
  });

  it('counts the document among the dirty keys again', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    const discarded = store.discard('a');
    expect(store.dirtyKeys()).toStrictEqual([]);
    store.reinstate(discarded);
    expect(store.dirtyKeys()).toStrictEqual(['a']);
  });

  it('refuses when the document was edited after the discard, and leaves that edit', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['title'], 'B');
    const discarded = store.discard('a');
    store.set('a', ['title'], 'C');
    expect(store.reinstate(discarded)).toBe(false);
    expect(store.entry('a')?.peek().value).toStrictEqual({ title: 'C' });
  });

  it('reinstates a new document that the discard forgot, on the base it had', () => {
    const store = createDraftStore();
    store.open(
      'blog/new',
      { revision: null, value: undefined },
      { baseRevision: null, value: { title: 'New' } },
    );
    const discarded = store.discard('blog/new');
    expect(store.reinstate(discarded)).toBe(true);
    expect(store.entry('blog/new')?.peek()).toStrictEqual({
      baseRevision: null,
      value: { title: 'New' },
      dirty: true,
    });
    expect(store.changed('blog/new', ['title']).value).toBe(true);
  });

  it('does not reinstate a saved document that was forgotten after the discard', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['title'], 'B');
    const discarded = store.discard('a');
    store.forget('a');
    expect(store.reinstate(discarded)).toBe(false);
    expect(store.entry('a')).toBeUndefined();
    expect(store.dirtyKeys()).toEqual([]);
  });
});

describe('createDraftStore: savedAt', () => {
  it('reads the saved value at a path, not the draft, and follows a save', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { box: { note: 'saved' } } });
    store.set('a', ['box', 'note'], 'typed');
    expect(store.savedAt('a', ['box', 'note'])).toBe('saved');
    expect(store.savedAt('a', ['box', 'other'])).toBeUndefined();
    store.saved('a', 'r2', { box: { note: 'newer' } });
    expect(store.savedAt('a', ['box', 'note'])).toBe('newer');
  });

  it('is undefined for a document that is not open', () => {
    expect(createDraftStore().savedAt('a', [])).toBeUndefined();
  });
});

// An upload is staged under its content hash, and saved under the first 16 characters of that hash.
const HASH = '0123456789abcdef'.repeat(4);
const STAGED = `http://cms.localhost:4400/media/staging/${HASH}.png`;
const SAVED = `../assets/${HASH.slice(0, 16)}.png`;

describe('createDraftStore: a staging address that the saved value names', () => {
  it('is clean after a reload, and keeps the staging address in the draft', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r2', value: { title: 'A', cover: SAVED } },
      { baseRevision: 'r2', value: { title: 'B', cover: STAGED } },
    );
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r2',
      value: { title: 'B', cover: STAGED },
      dirty: true,
    });
    expect(store.changed('a', ['cover']).value).toBe(false);
    store.set('a', ['title'], 'A');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r2',
      value: { title: 'A', cover: STAGED },
      dirty: false,
    });
    expect(store.dirtyKeys()).toStrictEqual([]);
  });

  it('is a change when the staging address is replaced by a path that names other bytes', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r1', value: { cover: SAVED } },
      { baseRevision: 'r1', value: { cover: STAGED } },
    );
    store.set('a', ['cover'], '../assets/fedcba9876543210.png');
    expect(store.entry('a')?.value.dirty).toBe(true);
    expect(store.changed('a', ['cover']).value).toBe(true);
  });

  it.each([
    ['another id', '../assets/fedcba9876543210.png'],
    ['another format', `../assets/${HASH.slice(0, 16)}.jpg`],
    ['a name one character short', `../assets/${HASH.slice(0, 15)}.png`],
    ['the whole hash as the name', `../assets/${HASH}.png`],
    ['no folder but another name', `${HASH.slice(0, 16)}.png.bak`],
  ])('is a change when the saved value is %s', (_name, saved) => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r1', value: { cover: saved } },
      { baseRevision: 'r1', value: { cover: STAGED } },
    );
    expect(store.entry('a')?.value.dirty).toBe(true);
    expect(store.changed('a', ['cover']).value).toBe(true);
  });
});

describe('createDraftStore: a group or list the edit created and emptied again', () => {
  it('takes the group away when its only value is cleared, so the document is clean', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { title: 'A' } });
    store.set('a', ['seo', 'cover'], STAGED);
    store.set('a', ['seo', 'cover'], undefined);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { title: 'A' },
      dirty: false,
    });
    expect(store.dirtyKeys()).toStrictEqual([]);
  });

  it('takes away each container the edit created, up to the first that stays', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: {} });
    store.set('a', ['a', 'b', 'c'], 'x');
    store.set('a', ['a', 'b', 'c'], undefined);
    expect(store.entry('a')?.value.value).toStrictEqual({});
    expect(store.entry('a')?.value.dirty).toBe(false);
  });

  it('keeps a group that still holds a value', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: {} });
    store.set('a', ['seo', 'cover'], STAGED);
    store.set('a', ['seo', 'title'], 'T');
    store.set('a', ['seo', 'cover'], undefined);
    expect(store.entry('a')?.value.value).toStrictEqual({
      seo: { title: 'T' },
    });
    expect(store.entry('a')?.value.dirty).toBe(true);
  });

  it('keeps a group the saved document has, empty or not', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { seo: {} } });
    store.set('a', ['seo', 'cover'], STAGED);
    store.set('a', ['seo', 'cover'], undefined);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { seo: {} },
      dirty: false,
    });
    store.open('b', { revision: 'r1', value: { seo: { cover: SAVED } } });
    store.set('b', ['seo', 'cover'], undefined);
    expect(store.entry('b')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { seo: {} },
      dirty: true,
    });
  });

  it('keeps an item of a list the edit made, empty or not', () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: {} });
    store.set('a', ['links', 0, 'cover'], STAGED);
    store.set('a', ['links', 0, 'cover'], undefined);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r1',
      value: { links: [{}] },
      dirty: true,
    });
  });
});

describe('createDraftStore: what a draft started from', () => {
  it('is the saved value it was opened on, and follows a save and a rebase', () => {
    const store = createDraftStore();
    expect(store.startedFrom('a')).toBeUndefined();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    expect(store.startedFrom('a')).toBe(1);
    store.saved('a', 'r2', 2);
    expect(store.startedFrom('a')).toBe(2);
    store.rebase('a', 'r3', 3, 4);
    expect(store.startedFrom('a')).toBe(3);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r3',
      value: 4,
      dirty: true,
    });
    expect(store.savedValue('a').value).toBe(3);
  });

  it('is what the stored draft carries when the document changed since', () => {
    const store = createDraftStore();
    store.open(
      'a',
      { revision: 'r2', value: 5 },
      { baseRevision: 'r1', value: 2, base: 1 },
    );
    expect(store.startedFrom('a')).toBe(1);
    store.discard('a');
    expect(store.startedFrom('a')).toBe(5);
  });
});

describe('createDraftStore: held texts', () => {
  const open = () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: { x: 1, list: [1, 2] } });
    return store;
  };

  it('keeps a text at its path, replaces it and lets it go', () => {
    const store = open();
    store.holdText('a', ['x'], '-');
    store.holdText('a', ['x'], '1.250');
    expect(store.heldTexts('a')).toEqual([{ path: ['x'], text: '1.250' }]);
    store.holdText('a', ['x'], undefined);
    expect(store.heldTexts('a')).toEqual([]);
  });

  it('holds nothing of a document that is not open', () => {
    const store = open();
    store.holdText('b', ['x'], '-');
    expect(store.heldTexts('b')).toEqual([]);
  });

  it.each([
    [['x'], []],
    [['list'], [{ path: ['x'], text: '-' }]],
    [['list', 1], [{ path: ['x'], text: '-' }]],
    [[], []],
  ])('lets go the texts at and under a written path %j', (path, left) => {
    const store = open();
    store.holdText('a', ['x'], '-');
    store.set('a', path, store.entry('a')?.peek().value && 1);
    expect(store.heldTexts('a')).toEqual(left);
  });

  it('lets go a text under a list that is written', () => {
    const store = open();
    store.holdText('a', ['list', 0], '-');
    store.set('a', ['list'], [2, 1]);
    expect(store.heldTexts('a')).toEqual([]);
  });

  it('drops a text once a saved change moved its value', () => {
    const store = open();
    store.holdText('a', ['x'], '-');
    store.rebase('a', 'r2', { x: 7 }, { x: 7 });
    expect(store.heldTexts('a')).toEqual([]);
  });

  it('lets every text go on a discard', () => {
    const store = open();
    store.holdText('a', ['x'], '-');
    store.discard('a');
    expect(store.heldTexts('a')).toEqual([]);
  });
});

describe('createDraftStore: a held text is unsaved work', () => {
  const open = (revision: string | null = 'r1') => {
    const store = createDraftStore();
    store.open('a', { revision, value: { x: 1 } });
    return store;
  };

  it('counts the document as dirty, and says so to who watches', () => {
    const store = open();
    const keys = store.dirtyKeysChanged();
    const seen: (readonly string[])[] = [];
    const stop = effect(() => {
      seen.push(keys.value);
    });
    store.holdText('a', ['x'], '-');
    store.holdText('a', ['x'], '-');
    expect(store.dirtyKeys()).toEqual(['a']);
    store.holdText('a', ['x'], undefined);
    expect(store.dirtyKeys()).toEqual([]);
    expect(seen).toEqual([[], ['a'], []]);
    expect(store.entry('a')?.peek().dirty).toBe(false);
    stop();
  });

  it('counts no longer once a saved change moved the value', () => {
    const store = open();
    store.holdText('a', ['x'], '-');
    expect(store.dirtyKeysChanged().value).toEqual(['a']);
    store.rebase('a', 'r2', { x: 7 }, { x: 7 });
    expect(store.dirtyKeysChanged().value).toEqual([]);
  });

  it.each(['r1', null])(
    'is dropped by a discard and comes back with its undo (revision %s)',
    (revision) => {
      const store = open(revision);
      store.holdText('a', ['x'], 'abc');
      const discarded = store.discard('a');
      expect(store.dirtyKeys()).toEqual([]);
      expect(store.reinstate(discarded)).toBe(true);
      expect(store.heldTexts('a')).toEqual([{ path: ['x'], text: 'abc' }]);
      expect(store.dirtyKeys()).toEqual(['a']);
    },
  );

  it('is not overwritten by the undo of an earlier discard', () => {
    const store = open();
    store.set('a', ['x'], 2);
    const discarded = store.discard('a');
    store.holdText('a', ['x'], 'abc');
    expect(store.reinstate(discarded)).toBe(false);
    expect(store.heldTexts('a')).toEqual([{ path: ['x'], text: 'abc' }]);
  });
});
