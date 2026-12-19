// The invariants of drafts, written against the draft store and the persister together, as the editor wires them: a
// change typed back to its saved value is no draft (not in the dirty list, and no key in storage), a discard can be undone
// to the exact draft, and one field typed back leaves the other edited fields alone.
import { describe, expect, it, vi } from 'vitest';
import { createDraftStore } from './draft-store.ts';
import {
  createDraftPersister,
  type DraftStorage,
  draftStorageKey,
  persistDraftOf,
} from './persist.ts';

/** A storage that keeps its items in a map, so a test can read what the persister left. */
function fakeStorage(): DraftStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const BASE = { title: 'Hello', summary: 'Short', tags: ['a', 'b'] };
const KEY = draftStorageKey('site', 'blog/a');

/** The persister's page: an event target for pagehide and a document that is visible. */
const page = () => ({
  target: new EventTarget(),
  doc: Object.assign(new EventTarget(), {
    visibilityState: 'visible' as const,
  }),
});

/** A store with one open document, a persister that writes at once (no pause), and the edit that writes through both. */
function wired() {
  const store = createDraftStore();
  const storage = fakeStorage();
  const persister = createDraftPersister('site', {
    storage,
    ...page(),
    setTimer: (run) => {
      run();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
  });
  store.open('blog/a', { revision: 'r1', value: BASE });
  const edit = (path: (string | number)[], value: unknown): void => {
    store.set('blog/a', path, value);
    persistDraftOf(store, persister, 'blog/a');
  };
  return { store, storage, persister, edit };
}

describe('a change typed back to the saved value is no draft', () => {
  it('has no dirty key and no storage key once the only changed field is typed back', () => {
    const { store, storage, edit } = wired();
    edit(['title'], 'Hello!');
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
    expect(storage.items.has(KEY)).toBe(true);
    edit(['title'], 'Hello');
    expect(store.dirtyKeys()).toStrictEqual([]);
    expect(store.entry('blog/a')?.value.dirty).toBe(false);
    expect(storage.items.has(KEY)).toBe(false);
    expect(storage.items.size).toBe(0);
  });

  it('compares a list structurally, not by reference', () => {
    const { store, storage, edit } = wired();
    edit(['tags'], ['a', 'b', 'c']);
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
    edit(['tags'], ['a', 'b']);
    expect(store.dirtyKeys()).toStrictEqual([]);
    expect(storage.items.size).toBe(0);
  });

  it('writes nothing for a value typed back while its write was still waiting for the pause', () => {
    const store = createDraftStore();
    const storage = fakeStorage();
    const persister = createDraftPersister('site', {
      storage,
      ...page(),
      setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: vi.fn(),
    });
    store.open('blog/a', { revision: 'r1', value: BASE });
    store.set('blog/a', ['title'], 'Hello!');
    persistDraftOf(store, persister, 'blog/a');
    store.set('blog/a', ['title'], 'Hello');
    persistDraftOf(store, persister, 'blog/a');
    persister.flush();
    expect(storage.items.size).toBe(0);
  });

  it('removes a stored draft that equals the saved value', () => {
    const { store, storage, persister } = wired();
    storage.setItem(
      KEY,
      JSON.stringify({ baseRevision: 'r1', value: { ...BASE } }),
    );
    persistDraftOf(store, persister, 'blog/a');
    expect(storage.items.size).toBe(0);
  });

  it('keeps the draft of a document that differs, and writes the draft as the store holds it', () => {
    const { store, storage, edit } = wired();
    edit(['summary'], 'Longer');
    expect(JSON.parse(storage.items.get(KEY) ?? 'null')).toMatchObject({
      baseRevision: 'r1',
      value: { ...BASE, summary: 'Longer' },
    });
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
  });
});

describe('a discard can be undone to the exact draft', () => {
  it('gives back the same draft, byte for byte, and the same stored text', () => {
    const { store, storage, persister, edit } = wired();
    edit(['title'], 'Hello again');
    edit(['tags', 2], 'c');
    const entryBefore = JSON.stringify(store.entry('blog/a')?.value);
    const storedBefore = storage.items.get(KEY);
    const discarded = store.discard('blog/a');
    persistDraftOf(store, persister, 'blog/a');
    expect(store.dirtyKeys()).toStrictEqual([]);
    expect(store.entry('blog/a')?.value.value).toStrictEqual(BASE);
    expect(storage.items.size).toBe(0);
    expect(store.reinstate(discarded)).toBe(true);
    persistDraftOf(store, persister, 'blog/a');
    expect(JSON.stringify(store.entry('blog/a')?.value)).toBe(entryBefore);
    expect(storage.items.get(KEY)).toBe(storedBefore);
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
  });

  it('brings back a new document that the discard forgot, with its draft', () => {
    const store = createDraftStore();
    const draft = { baseRevision: null, value: { title: 'New' } };
    store.open('blog/new', { revision: null, value: undefined }, draft);
    const discarded = store.discard('blog/new');
    expect(store.entry('blog/new')).toBeUndefined();
    expect(store.reinstate(discarded)).toBe(true);
    expect(store.entry('blog/new')?.value).toStrictEqual({
      ...draft,
      dirty: true,
    });
  });

  it('does not bring a draft back over a newer edit of the same document', () => {
    const { store, edit } = wired();
    edit(['title'], 'First');
    const discarded = store.discard('blog/a');
    edit(['title'], 'Second');
    expect(store.reinstate(discarded)).toBe(false);
    expect(store.entry('blog/a')?.value.value).toStrictEqual({
      ...BASE,
      title: 'Second',
    });
  });
});

describe('a document with drafts on several fields', () => {
  it('keeps its other changed fields when one is typed back', () => {
    const { store, storage, edit } = wired();
    edit(['title'], 'Hello!');
    edit(['summary'], 'Longer');
    edit(['title'], 'Hello');
    expect(store.entry('blog/a')?.value.value).toStrictEqual({
      ...BASE,
      summary: 'Longer',
    });
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
    expect(store.changed('blog/a', ['title']).value).toBe(false);
    expect(store.changed('blog/a', ['summary']).value).toBe(true);
    expect(JSON.parse(storage.items.get(KEY) ?? 'null')).toMatchObject({
      baseRevision: 'r1',
      value: { ...BASE, summary: 'Longer' },
    });
  });

  describe('a discard of a document that is then deleted', () => {
    it('leaves no draft in the store and no key in storage when Undo is pressed', () => {
      const { store, storage, persister, edit } = wired();
      edit(['title'], 'Hello!');
      const discarded = store.discard('blog/a');
      persistDraftOf(store, persister, 'blog/a');
      store.forget('blog/a');
      expect(store.reinstate(discarded)).toBe(false);
      persistDraftOf(store, persister, 'blog/a');
      expect(store.entry('blog/a')).toBeUndefined();
      expect(store.dirtyKeys()).toStrictEqual([]);
      expect(storage.items.size).toBe(0);
    });
  });
});
