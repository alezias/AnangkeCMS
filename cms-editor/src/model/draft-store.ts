// The draft store: one entry per document key, held in signals. An entry is
// { baseRevision, value, dirty }. `dirty` is true only when `value` differs from the base the document was
// opened with, so opening a document and saving it without an edit sends nothing.

import {
  batch,
  computed,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals';
import { storeAdds } from './add-numbers.ts';
import {
  dropEmptiedCreated,
  type FieldPath,
  getPath,
  setPath,
} from './paths.ts';
import { namesUpload } from './staged-upload.ts';

export interface DraftEntry {
  readonly baseRevision: string | null;
  readonly value: unknown;
  readonly dirty: boolean;
  /** The file the first save writes, for a new document whose file is not the usual one of its key: a copy's. */
  readonly file?: string;
}

/** A field's text that is not written, and the path of the field. */
interface HeldText {
  readonly path: FieldPath;
  readonly text: string;
}

/** The server's copy of a document: its revision and its value. */
interface ServerDocument {
  readonly revision: string | null;
  readonly value: unknown;
}

/** A draft as persist.ts keeps it: the revision it was started from, its value, and the value of that revision. */
export interface StoredDraft {
  readonly baseRevision: string | null;
  readonly value: unknown;
  readonly base?: unknown;
  readonly file?: string;
}

/** What `open` found. `fresh`: no stored draft. `restored`: the stored draft is on the server's revision.
 *  `restored-changed`: the document changed since the draft was started (the form shows "changed since you
 *  started", with "keep mine" and "discard mine"). */
type OpenOutcome = 'fresh' | 'restored' | 'restored-changed';

/** A held text with the draft value it was held over. */
type Hold = HeldText & { readonly over: unknown };

/** What a discard dropped: the draft as it was, and the server's copy it was measured against. */
export interface DiscardedDraft {
  readonly documentKey: string;
  readonly draft: StoredDraft;
  readonly base: ServerDocument;
  /** The texts that were held, which come back with the draft. */
  readonly holds?: readonly (readonly [string, Hold])[];
}

export interface DraftStore {
  /** Opens a document. A stored draft is restored over the server's value; without one, the entry is clean. */
  open(
    documentKey: string,
    server: ServerDocument,
    stored?: StoredDraft,
  ): OpenOutcome;
  /** The entry signal of an open document, or undefined when it is not open. Every write replaces the entry object, so an
   *  entry read earlier is an older version of the document, even when a later write brings its value back. */
  entry(documentKey: string): ReadonlySignal<DraftEntry> | undefined;
  /** A signal of the value at one field path. It changes only when that path's value changes. */
  field(documentKey: string, path: FieldPath): ReadonlySignal<unknown>;
  /** The value at a field path as the document was last saved (its base), read now; undefined when the document is not open. */
  savedAt(documentKey: string, path: FieldPath): unknown;
  /** The whole value as the document was last saved, as a signal: it follows a save, so a render that reads it is drawn
   *  again. Undefined, and never changes, when the document is not open. */
  savedValue(documentKey: string): ReadonlySignal<unknown>;
  /** Sets the value at a field path. A group or list above the path that the edit created and left empty is taken away
   *  (see `dropEmptiedCreated`). Throws when the document is not open. */
  set(documentKey: string, path: FieldPath, value: unknown): void;
  /** Keeps the text a field holds that it has not written as its value, or lets it go (undefined). Save is refused at
   *  that field while the text stands, and the document counts as dirty, also when its value is the saved one. A write at
   *  the path, or above it, lets it go. */
  holdText(
    documentKey: string,
    path: FieldPath,
    text: string | undefined,
  ): void;
  /** The held texts that still stand: the draft has the value it had when each was held. */
  heldTexts(documentKey: string): HeldText[];
  /** A signal that is true while the value at a field path differs from the document's base value (the same structural
   *  equality as `dirty`). A container's path is changed when anything inside it is. It notifies only when the answer flips,
   *  so a mark that reads it is drawn again on that, not on each keystroke. Throws when the document is not open. */
  changed(documentKey: string, path: FieldPath): ReadonlySignal<boolean>;
  /** Returns an open document to its server value (the "discard changes"). A document the server does not have yet (a new
   *  one, never saved) is forgotten instead: it has no server value to return to. The draft it dropped comes back, to
   *  `reinstate`. Throws when it is not open. */
  discard(documentKey: string): DiscardedDraft;
  /** Puts a discarded draft back, exactly as it was. False, and nothing is put back, when the document has been edited since
   *  the discard (an undo never overwrites newer work), or is a saved document that was forgotten since (it was deleted). */
  reinstate(discarded: DiscardedDraft): boolean;
  /** Drops a document's entry, dirty or not: the document was deleted, so its draft has nothing to send. */
  forget(documentKey: string): void;
  /** Accept a saved snapshot as the new base, preserving edits made during the request. */
  saved(documentKey: string, revision: string | null, value: unknown): void;
  /** Accepts `saved` as the new base and `value` as the draft: the draft joined with what was saved elsewhere. */
  rebase(
    documentKey: string,
    revision: string | null,
    saved: unknown,
    value: unknown,
  ): void;
  /** The value the draft started from, which is what a change made elsewhere is measured against. Undefined when it is
   *  not known, or the document is not open. */
  startedFrom(documentKey: string): unknown;
  /** Every open document's entry, dirty or not. */
  entries(): ReadonlyMap<string, DraftEntry>;
  /** The keys of the documents with unsaved work: they differ from their base, or hold a text. */
  dirtyKeys(): string[];
  /** The dirty keys as a signal. It notifies only when the set of dirty documents changes, so a component that reads it
   *  does not re-render on each keystroke. */
  dirtyKeysChanged(): ReadonlySignal<readonly string[]>;
}

interface OpenDocument {
  /** The server's copy. A signal, so a mark of a changed field follows a save, which moves the base. */
  readonly base: Signal<ServerDocument>;
  readonly entry: Signal<DraftEntry>;
  /** The value of the draft's base revision: the server's, unless a restored draft is older than it. */
  started: unknown;
  /** The held texts by their paths. */
  readonly holds: Map<string, Hold>;
}

/** The held texts that still stand over a value. */
function standing(doc: OpenDocument, value: unknown): Hold[] {
  return [...doc.holds.values()].filter(({ path, over }) =>
    Object.is(getPath(value, path), over),
  );
}

/** Whether a document has work that is not saved: a value of its own, or a text a field has not written. */
function isPending(doc: OpenDocument, { dirty, value }: DraftEntry): boolean {
  return dirty || standing(doc, value).length > 0;
}

/** The saved value of a document that is not open: none, and it does not change. */
const NO_SAVED_VALUE: ReadonlySignal<unknown> = signal(undefined);

export function createDraftStore(): DraftStore {
  const documents = new Map<string, OpenDocument>();
  // Bumped when a document opens, so the dirty list is recomputed for it.
  const membership = signal(0);
  // Bumped when a held text comes or goes, which changes no entry.
  const held = signal(0);
  const holdsChanged = (): void => {
    held.value = held.peek() + 1;
  };
  let dirtyNow: readonly string[] = [];
  // The same array comes back while the dirty keys are unchanged, so subscribers are not notified on each write.
  const dirtySet = computed(() => {
    membership.value;
    held.value;
    const keys = [...documents]
      .filter(([, doc]) => isPending(doc, doc.entry.value))
      .map(([key]) => key);
    if (!sameKeys(keys, dirtyNow)) dirtyNow = keys;
    return dirtyNow;
  });

  function openedDocument(documentKey: string): OpenDocument {
    const doc = documents.get(documentKey);
    if (doc === undefined)
      throw new Error(`document is not open: ${documentKey}`);
    return doc;
  }

  function put(
    documentKey: string,
    base: ServerDocument,
    draft: StoredDraft,
  ): void {
    const entry: DraftEntry = {
      baseRevision: draft.baseRevision,
      value: draft.value,
      dirty: !sameValue(draft.value, base.value),
      ...(draft.file === undefined ? {} : { file: draft.file }),
    };
    const started =
      draft.baseRevision === base.revision ? base.value : draft.base;
    const existing = documents.get(documentKey);
    if (existing === undefined) {
      documents.set(documentKey, {
        base: signal(base),
        entry: signal(entry),
        started,
        holds: new Map(),
      });
      membership.value += 1;
      return;
    }
    // Reopening keeps the same signal, so subscribers see the new value.
    existing.started = started;
    batch(() => {
      existing.base.value = base;
      existing.entry.value = entry;
    });
  }

  function forgetDocument(documentKey: string): void {
    if (!documents.delete(documentKey)) return;
    membership.value += 1;
  }

  function rebase(
    documentKey: string,
    revision: string | null,
    saved: unknown,
    value: unknown,
  ): void {
    const doc = openedDocument(documentKey);
    doc.started = saved;
    batch(() => {
      doc.base.value = { revision, value: saved };
      doc.entry.value = {
        baseRevision: revision,
        value,
        dirty: !sameValue(value, saved),
      };
    });
  }

  return {
    rebase,

    startedFrom(documentKey) {
      return documents.get(documentKey)?.started;
    },

    open(documentKey, server, stored) {
      if (stored === undefined) {
        put(documentKey, server, {
          baseRevision: server.revision,
          value: server.value,
        });
        return 'fresh';
      }
      put(documentKey, server, stored);
      return stored.baseRevision === server.revision
        ? 'restored'
        : 'restored-changed';
    },

    entry(documentKey) {
      return documents.get(documentKey)?.entry;
    },

    field(documentKey, path) {
      const { entry } = openedDocument(documentKey);
      return computed(() => getPath(entry.value.value, path));
    },

    holdText(documentKey, path, text) {
      const doc = documents.get(documentKey);
      if (doc === undefined) return;
      const at = JSON.stringify(path);
      if (text === undefined) doc.holds.delete(at);
      else
        doc.holds.set(at, {
          path,
          text,
          over: getPath(doc.entry.peek().value, path),
        });
      holdsChanged();
    },

    heldTexts(documentKey) {
      const doc = documents.get(documentKey);
      if (doc === undefined) return [];
      return standing(doc, doc.entry.peek().value).map(({ path, text }) => ({
        path,
        text,
      }));
    },

    set(documentKey, path, value) {
      const doc = openedDocument(documentKey);
      for (const [at, held] of doc.holds)
        if (path.every((segment, index) => held.path[index] === segment))
          doc.holds.delete(at);
      const current = doc.entry.peek();
      const base = doc.base.peek().value;
      const next = dropEmptiedCreated(
        setPath(current.value, path, value),
        base,
        path,
      );
      doc.entry.value = {
        ...current,
        value: next,
        dirty: !sameValue(next, base),
      };
    },

    savedAt(documentKey, path) {
      const doc = documents.get(documentKey);
      return doc === undefined
        ? undefined
        : getPath(doc.base.peek().value, path);
    },

    savedValue(documentKey) {
      const doc = documents.get(documentKey);
      return doc === undefined
        ? NO_SAVED_VALUE
        : computed(() => doc.base.value.value);
    },

    changed(documentKey, path) {
      const { entry, base } = openedDocument(documentKey);
      // The field's own value is a computed of its own: an edit elsewhere gives it the same value, so the comparison below
      // runs for the edited path and its containers only.
      const field = computed(() => getPath(entry.value.value, path));
      return computed(
        () => !sameValue(field.value, getPath(base.value.value, path)),
      );
    },

    discard(documentKey) {
      const doc = openedDocument(documentKey);
      const base = doc.base.peek();
      const { baseRevision, value, file } = doc.entry.peek();
      const discarded: DiscardedDraft = {
        documentKey,
        draft: {
          baseRevision,
          value,
          ...(file === undefined ? {} : { file }),
        },
        base,
        ...(doc.holds.size > 0 && { holds: [...doc.holds] }),
      };
      if (base.revision === null) {
        forgetDocument(documentKey);
        return discarded;
      }
      doc.started = base.value;
      doc.holds.clear();
      doc.entry.value = {
        baseRevision: base.revision,
        value: base.value,
        dirty: false,
      };
      return discarded;
    },

    reinstate({ documentKey, draft, base, holds = [] }) {
      const doc = documents.get(documentKey);
      if (doc !== undefined && isPending(doc, doc.entry.peek())) return false;
      // A saved document whose entry is gone was deleted since the discard: its draft has nothing to be a draft of. Only a
      // document that was never saved, whose discard forgot it, comes back this way.
      if (doc === undefined && base.revision !== null) return false;
      put(documentKey, doc?.base.peek() ?? base, draft);
      for (const [at, hold] of holds)
        openedDocument(documentKey).holds.set(at, hold);
      holdsChanged();
      return true;
    },

    forget: forgetDocument,

    saved(documentKey, revision, value) {
      const current = openedDocument(documentKey).entry.peek().value;
      // Before the base moves, so that what is drawn then reads these rows as saved.
      storeAdds(value);
      rebase(documentKey, revision, value, current);
    },

    entries() {
      return new Map(
        [...documents].map(([key, doc]): [string, DraftEntry] => [
          key,
          doc.entry.peek(),
        ]),
      );
    },

    dirtyKeysChanged() {
      return dirtySet;
    },

    dirtyKeys() {
      return [...documents]
        .filter(([, doc]) => isPending(doc, doc.entry.peek()))
        .map(([key]) => key);
    },
  };
}

/** Whether two key lists hold the same keys in the same order. */
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/** Structural equality of two JSON-like values: arrays by position, objects by their own keys in any order. A staging
 *  address equals the saved path of its file, since both are the same image (see staged-upload.ts). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'string' && typeof b === 'string')
    return namesUpload(a, b) || namesUpload(b, a);
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameValue(item, b[i]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
