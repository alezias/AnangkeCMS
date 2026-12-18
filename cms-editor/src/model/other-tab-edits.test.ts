import { effect, signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { createDraftStore, type DraftStore } from './draft-store.ts';
import { createOtherTabEdits, type OtherTabEdits } from './other-tab-edits.ts';

/** A storage event as another tab's write makes it. Node has no StorageEvent, so the key is set on a plain Event. */
function storageEvent(key: string | null): Event {
  return Object.assign(new Event('storage'), { key });
}

/** A draft store with document 'a' open and clean, and the flags built on its dirty keys. Built per test. */
function setup() {
  const store = createDraftStore();
  store.open('a', { revision: 'r1', value: { title: 'Old' } });
  const target = new EventTarget();
  const edits = createOtherTabEdits({
    site: 'acme',
    target,
    dirtyKeys: store.dirtyKeysChanged(),
  });
  return { store, target, edits };
}

/** Opens a document in the store and changes it, so this tab holds it dirty. */
function dirtyDocument(store: DraftStore, documentKey: string): void {
  store.open(documentKey, { revision: 'r1', value: { title: 'Old' } });
  store.set(documentKey, ['title'], 'New');
}

/** Counts the runs of an effect that reads one document's flag. Each run is a notification to a subscriber. */
function notificationsOf(
  edits: OtherTabEdits,
  documentKey: string,
): () => number {
  let runs = 0;
  effect(() => {
    edits.has(documentKey);
    runs += 1;
  });
  return () => runs;
}

describe('createOtherTabEdits: flags', () => {
  it('flags a document this tab holds dirty', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    edits.flag('a');
    expect(edits.has('a')).toBe(true);
  });

  it('ignores a document this tab does not hold dirty', () => {
    const { edits } = setup();
    edits.flag('a');
    expect(edits.has('a')).toBe(false);
  });

  it('ignores a document that is not open here', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    edits.flag('b');
    expect(edits.has('b')).toBe(false);
  });

  it('ignores a flag with no document named (undefined)', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    edits.flag(undefined);
    expect(edits.has('a')).toBe(false);
  });

  it('drops a flag when clear is called for it', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    edits.flag('a');
    edits.clear('a');
    expect(edits.has('a')).toBe(false);
  });

  it('keeps the flag of another document when one document is cleared', () => {
    const { store, edits } = setup();
    dirtyDocument(store, 'b');
    store.set('a', ['title'], 'New');
    edits.flag('a');
    edits.flag('b');
    edits.clear('a');
    expect(edits.has('a')).toBe(false);
    expect(edits.has('b')).toBe(true);
  });

  it('does not notify subscribers when a document is flagged again', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    const notifications = notificationsOf(edits, 'a');
    edits.flag('a');
    edits.flag('a');
    expect(notifications()).toBe(2);
  });

  it('does not notify subscribers when a document that is not flagged is cleared', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    const notifications = notificationsOf(edits, 'a');
    edits.clear('a');
    expect(notifications()).toBe(1);
  });

  it('keeps a flag while the document stays dirty after a further edit here', () => {
    const { store, edits } = setup();
    store.set('a', ['title'], 'New');
    edits.flag('a');
    store.set('a', ['title'], 'Newer');
    expect(edits.has('a')).toBe(true);
  });
});

const ENDS: ReadonlyArray<readonly [string, (store: DraftStore) => void]> = [
  ['saved', (store) => store.saved('a', 'r2', { title: 'New' })],
  ['discarded', (store) => store.discard('a')],
  ['deleted', (store) => store.forget('a')],
];

describe('createOtherTabEdits: clearing', () => {
  it.each(ENDS)(
    "drops the flag when this tab's copy is %s",
    (_label: string, end: (store: DraftStore) => void) => {
      const { store, edits } = setup();
      store.set('a', ['title'], 'New');
      edits.flag('a');
      end(store);
      expect(edits.has('a')).toBe(false);
    },
  );

  it('keeps the flag of a document that stays dirty when another document stops being dirty', () => {
    const dirtyKeys = signal<readonly string[]>(['a', 'b']);
    const edits = createOtherTabEdits({
      site: 'acme',
      target: new EventTarget(),
      dirtyKeys,
    });
    edits.flag('a');
    edits.flag('b');
    dirtyKeys.value = ['b'];
    expect(edits.has('a')).toBe(false);
    expect(edits.has('b')).toBe(true);
  });
});

describe('createOtherTabEdits: storage events', () => {
  it('flags a dirty document that another tab writes', () => {
    const { store, target, edits } = setup();
    store.set('a', ['title'], 'New');
    target.dispatchEvent(storageEvent('avc:v1:acme:a'));
    expect(edits.has('a')).toBe(true);
  });

  it('does not flag a clean document that another tab writes', () => {
    const { target, edits } = setup();
    target.dispatchEvent(storageEvent('avc:v1:acme:a'));
    expect(edits.has('a')).toBe(false);
  });

  it('does not flag on a clear of the whole storage (a null key)', () => {
    const { store, target, edits } = setup();
    store.set('a', ['title'], 'New');
    target.dispatchEvent(storageEvent(null));
    expect(edits.has('a')).toBe(false);
  });

  it('does not flag a dirty document when the event is for another site', () => {
    const { store, target, edits } = setup();
    store.set('a', ['title'], 'New');
    target.dispatchEvent(storageEvent('avc:v1:other:a'));
    expect(edits.has('a')).toBe(false);
  });
});
