// The open document of the form: its field tree, and the writes to its draft. The schema is read
// once (GET /api/schema); each open reads the document (GET /api/documents?key=). A document that already has a draft keeps
// it: opening it again shows the draft and does not replace it. Each write tells the shell, which sends the drafts to the
// preview.

import { computed, type ReadonlySignal, signal } from '@preact/signals';
import {
  collectionOfKey,
  type DocumentBody,
  type DocumentUsageBody,
  type FieldNode,
  type FieldTree,
  fieldTree,
  isHidden,
  rootUnionOf,
  type SchemaBody,
  type VisibilityRule,
  visibilityOf,
  visibilityValue,
} from 'cms-contract';
import type { DocumentRecord } from 'preview-contract';
import {
  type ApiResult,
  type FetchLike,
  getCollection,
  getDocument,
  getDocumentUsage,
  getSchema,
} from '../api/api.ts';
import type { FailureWording } from '../api/messages.ts';
import { copyFileOf, copyLayoutOf, hasRelativePath } from './copy-file.ts';
import {
  copiedValueOf,
  createFormatOf,
  entriesOwnFiles,
  formatOfPattern,
  isFixedCollection,
  newFileOf,
  newValueOf,
} from './document-actions.ts';
import {
  type NameContextOf,
  type TypedName,
  typedName,
} from './document-names.ts';
import type { DraftStore, StoredDraft } from './draft-store.ts';
import { createExpandState, type ExpandState } from './expand-state.ts';
import { sameFieldPath } from './field-map.ts';
import type { SearchableDocument } from './field-text-match.ts';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import type { FieldPath } from './paths.ts';

type SchemaEntry = SchemaBody['collections'][number];

/** The format of a new document: that of the file its draft names, else the collection's. */
function draftFormatOf(
  entry: SchemaEntry | undefined,
  file: string | undefined,
): DocumentBody['format'] | undefined {
  if (file !== undefined) return formatOfPattern(file);
  return entry === undefined ? undefined : createFormatOf(entry);
}

/** How a document is opened. `pinned` is for a document opened from the content tree, which is not tied to the page: a page
 *  change does not close it. */
interface OpenOptions {
  readonly pinned?: boolean;
}

/** The document the form shows: its key, its format and its field tree (built from the value it was opened with). */
export interface OpenDocument {
  readonly key: string;
  /** True when the document was opened from the content tree (see `OpenOptions`). */
  readonly pinned?: boolean;
  /** Counts the opens of the session: each open is a new generation, even of the same key. */
  readonly generation: number;
  /** Which open brought the document, as `openCount` counts them. A form drawn again (after a discard, an undo or a
   *  rebuild) keeps it. */
  readonly opened?: number;
  readonly format: DocumentBody['format'];
  readonly tree: FieldTree;
  /** The file that holds the document, from the site folder; absent for one that no file holds yet. */
  readonly file?: string | undefined;
  /** The message of the file's parse error, when the file does not parse: the form shows it and edits nothing. */
  readonly unreadable?: string;
  readonly restoredChanged?: boolean;
  /** True when the document's collection keeps each entry in a file of its own, so the form can delete it. */
  readonly removable?: boolean;
  /** True for a saved document of a fixed collection: the form has no Delete and says why. */
  readonly fixed?: boolean;
  /** How the document is shown on or taken off the site; absent for a document with no such switch. */
  readonly visibility?: VisibilityRule;
  /** The settings file's codes that the document's help texts name, read once when it opens (see the server's answer). */
  readonly placeholders?: DocumentBody['placeholders'];
}

/** What Save checks a draft against: the field tree of the document, and its format. */
interface CheckedTree {
  readonly tree: FieldTree;
  readonly format: DocumentBody['format'];
  readonly unreadable: boolean;
  /** The key that names the type of a document whose root is a discriminated union: the tree holds that type's fields only. */
  readonly rootDiscriminator?: string;
}

export interface DocumentSession {
  /** The open document, or undefined before one is opened. */
  readonly current: ReadonlySignal<OpenDocument | undefined>;
  /** The draft value of the open document, whole: a Markdown document's `{ data, body }`. */
  readonly value: ReadonlySignal<unknown>;
  /** The open or closed state of the open document's groups, lists and blocks, and `reveal`. It starts again when another
   *  document opens; a re-render or another open of the same document keeps it. */
  readonly expand: ExpandState;
  /** The message of the last failed open, or undefined. The open document stays as it was. */
  readonly failure: ReadonlySignal<FailureWording | undefined>;
  /** True while the open document's delete is waiting for its answer: its form takes no edit then. */
  readonly removing: ReadonlySignal<boolean>;
  /** The field tree Save checks a draft value against, built from the document's record and the draft it is given, whether
   *  the document is open or not: the form rebuilds its own tree after a JSON-box commit, and Save checks the same tree
   *  either way. A document's record is read once. Undefined when the schema or the document cannot be read. */
  treeOf(key: string, draft: unknown): Promise<CheckedTree | undefined>;
  /** A document as click-to-field's text search reads it: its current draft (or saved) value, format and field tree.
   *  Undefined when the schema or the document cannot be read, or the file does not parse. Does not open the document. */
  searchable(key: string): Promise<SearchableDocument | undefined>;
  /** Whether a copy of the document `key` can be offered: its copy can be named, and no path in it would then name
   *  another file. `listed`: the file its collection's list gives it. For a document whose value this has to read first,
   *  false until it is read; a caller that reads this while it draws is then drawn again. */
  copiable(
    key: string,
    entry: SchemaEntry | undefined,
    listed: string | undefined,
  ): boolean;
  /** The value this session holds for a document it has read, whole, with its format: the draft when there is one, else
   *  the saved value (also after a save or a discard). Undefined when this session has not read the document. Read at once,
   *  so a caller reads it when it draws. */
  heldValue(
    key: string,
  ):
    | { readonly value: unknown; readonly format: DocumentBody['format'] }
    | undefined;
  /** Whether the CMS has a document by this key: one it has read or drafted, or one its collection's list names. For a key
   *  that the page wrote, which is never asked for by itself: a key of no known collection asks the server nothing. */
  listed(key: string): Promise<boolean>;
  /** The places that name a document, as the server finds them in the saved content: each field of another document that
   *  points at it. Undefined when the server cannot answer. */
  usersOf(key: string): Promise<DocumentUsageBody['places'] | undefined>;
  /** True while the open document has a draft. Read from the draft, so a save or a discard changes it. */
  readonly dirty: ReadonlySignal<boolean>;
  /** True while the open document's draft takes it off the site. */
  readonly hidden: ReadonlySignal<boolean>;
  /** Shows the open document on the site or hides it, by writing the field its `visibility` names. A document with none,
   *  or one that is always shown, is not written. `generation` is as for `write`. */
  setShown(shown: boolean, generation?: number): void;
  /** A signal that is true while the value at a path of an open document differs from the saved one: the mark of a changed
   *  field, and of each container above it. It notifies only when the answer flips. A document that is not open has none. */
  changedAt(key: string, path: FieldPath): ReadonlySignal<boolean>;
  /** The value at a path of an open document as it was saved (not the draft); undefined for a document that is not open. */
  savedAt(key: string, path: FieldPath): unknown;
  /** The text held at a path of an open document that is not written (see `DraftStore.holdText`). */
  heldText(key: string, path: FieldPath): string | undefined;
  holdText(key: string, path: FieldPath, text: string | undefined): void;
  /** The whole saved value of an open document, as a signal that follows a save (see `DraftStore.savedValue`). */
  savedValue(key: string): ReadonlySignal<unknown>;
  /** The name of a document that was never saved, as its draft is typed (see `typedName`); undefined from its first Save
   *  on, and for a document that was saved. It changes only when the name does, so typing elsewhere draws nothing. */
  typedName(key: string): ReadonlySignal<string | undefined>;
  /** Opens a document, and reads the schema the first time. */
  open(key: string, options?: OpenOptions): Promise<void>;
  /** How many opens (of a document, or of a new one) have started. It moves at the start of each, before any read, so a
   *  request made before an open is superseded by it. */
  openCount(): number;
  /** Opens a new document of a collection whose entries are files of their own: its draft holds the title, and it is not
   *  saved until the form's Save. The document is pinned, as one opened from the content tree. `type` is the chosen type of
   *  a collection whose root is a union; the document is not created when it names no type. With `from`, the key of a
   *  document to copy, the draft holds what that one holds now, its unsaved changes included (see `copiedValueOf`). */
  create(
    key: string,
    title: string,
    type?: string,
    from?: string,
  ): Promise<void>;
  /** A document was deleted: its draft is gone, and the form closes when it is the open document. */
  removed(key: string): void;
  /** Closes the open document. Its draft is kept. An open still waiting for its answer is dropped. */
  close(): void;
  /** The frame shows another page. The open document closes, and an open still waiting for its answer is dropped: the
   *  drafts are kept. A document opened from the content tree (`pinned`) stays, as does everything when the bar `asked` for
   *  this navigation itself. */
  pageMoved(asked?: boolean): void;
  /** Counts the documents a page change closed, so the panel can go back to the list of the page. */
  readonly closedByPage: ReadonlySignal<number>;
  /** Rebuilds the open document's field tree from its draft, after a JSON-box commit changed a field's kind. With
   *  `generation`, the tree is rebuilt only while that open is still the open document. Returns whether it was rebuilt. */
  rebuildTree?(generation?: number): boolean;
  /** Writes a value at a path of the open document's draft (a path of the stored value), then calls `changed`. With
   *  `generation`, the write is made only while that open is still the open document: a write started for an earlier open
   *  is dropped. Returns whether the write was made. */
  write(path: FieldPath, value: unknown, generation?: number): boolean;
  resolved?(key: string): void;
  /** A change saved elsewhere was joined into a document's draft: the open form is built again from it. */
  joined?(key: string, revision: string | null, saved: unknown): void;
  /** A discarded draft was put back: it is stored again and sent to the preview. The form of the document is drawn from it
   *  again when it is the open one; a new document, whose discard closed its form, opens again. */
  reinstated?(key: string): void;
  /** The document was discarded: a write made for its open before this is dropped, so an upload that started before the
   *  discard cannot write its value back. */
  discarded?(key: string): void;
  flagRestored?(key: string): void;
}

export interface DocumentSessionDeps {
  readonly fetchImpl: FetchLike;
  readonly store: DraftStore;
  /** Called after each write, so that the shell sends the drafts to the preview. */
  readonly changed: () => void;
  /** Called after a write to the open document, with its key. */
  readonly edited?: (key: string) => void;
  readonly storedDraft?: (key: string) => StoredDraft | undefined;
  /** The body's label when the site gives none, in the editor's language; read each time a tree is built. */
  readonly bodyLabel?: () => string;
  /** The key whose delete is waiting for its answer, from the save workflow. */
  readonly removing?: ReadonlySignal<string | undefined>;
  readonly persistDraft?: (key: string) => void;
  /** What names a new document beside its own values. */
  readonly contextOf?: NameContextOf;
  readonly restoredChanged?: (
    key: string,
    revision: string | null,
    value: unknown,
  ) => void;
}

/** The answer for a path of a document that is not open. */
const NEVER_CHANGED: ReadonlySignal<boolean> = signal(false);

/** The failure an open shows. Signed out has its own line above Save and Publish. */
function shownFailure(
  failure: FailureWording & { readonly code?: string | undefined },
): FailureWording | undefined {
  return failure.code === 'signed-out' ? undefined : failure;
}

export function createDocumentSession(
  deps: DocumentSessionDeps,
): DocumentSession {
  const { fetchImpl, store, changed } = deps;
  const current = signal<OpenDocument | undefined>(undefined);
  const failure = signal<FailureWording | undefined>(undefined);
  /** The key of an open still waiting for its answer, or undefined. */
  let pendingKey: string | undefined;
  /** Whether the open still waiting for its answer was opened from the content tree. */
  let pendingPinned = false;
  const closedByPage = signal(0);
  /** The last name of each document that was never saved: it stays when the field that gave it is emptied. */
  const typedNames = new Map<string, TypedName>();
  const dirty = computed(() => {
    const open = current.value;
    return open !== undefined && store.entry(open.key)?.value.dirty === true;
  });
  const hidden = computed(() => {
    const open = current.value;
    if (open?.visibility === undefined) return false;
    const draft = store.entry(open.key)?.value.value;
    return isHidden(open.visibility, dataOf(isMarkdown(open.format), draft));
  });
  const removing = computed(() => {
    const open = current.value;
    return open !== undefined && deps.removing?.value === open.key;
  });
  /**
   * The answer for a document the server does not have yet: an unsaved draft, whether this session created it or a reload
   * restored it. Its record is the one create made, or one built from the schema, with the format a save creates it in.
   * Undefined for any other document.
   */
  const unsavedAnswerOf = (
    key: string,
    entries: ReadonlyMap<string, SchemaEntry>,
  ): ApiResult<DocumentBody> | undefined => {
    if (store.entry(key)?.peek().baseRevision !== null) return undefined;
    const known = records.get(key);
    if (known !== undefined) return { ok: true, body: known };
    const entry = entries.get(key.split('/')[0] ?? '');
    const named = store.entry(key)?.peek().file;
    const format = draftFormatOf(entry, named);
    if (!entriesOwnFiles(entry) || format === undefined) return undefined;
    return {
      ok: true,
      body: {
        key,
        file: named ?? newFileOf(entry, key),
        revision: null,
        format,
        editable: true,
        buildTime: false,
      },
    };
  };
  const expand = createExpandState();
  /** The sources of copies asked for, and how many have been read. */
  const sourcesAsked = new Set<string>();
  const sourcesRead = signal(0);
  /** The schema entries by collection name, once they are read. */
  let collections: ReadonlyMap<string, SchemaEntry> | undefined;
  /** The `data:` folders, which have no schema entry: read with the entries. */
  let dataFolders: ReadonlySet<string> = new Set();
  /** The number of the newest open. An answer to an older open is dropped, so the last open the user made wins. */
  let openSeq = 0;
  /** The opens started so far, for `openCount`. Unlike `openSeq`, a close does not count. */
  let openStarts = 0;
  /** The number of documents opened so far: the generation of the next one. */
  let openCount = 0;
  const changedDrafts = new Set<string>();
  /** The document answers read so far, by key: Save builds a fresh tree from one and the draft. */
  const records = new Map<string, DocumentBody>();

  const value = computed(() => {
    const open = current.value;
    return open === undefined ? undefined : store.entry(open.key)?.value.value;
  });

  /** The schema entries, read on the first call only. A failed read says why. */
  async function entriesOf(): Promise<
    | { readonly ok: true; readonly entries: ReadonlyMap<string, SchemaEntry> }
    | { readonly ok: false; readonly failure: FailureWording }
  > {
    if (collections !== undefined) return { ok: true, entries: collections };
    const answer = await getSchema(fetchImpl);
    if (!answer.ok) return { ok: false, failure: answer.failure };
    collections = new Map(
      answer.body.collections.map((entry) => [entry.name, entry]),
    );
    dataFolders = new Set(answer.body.dataCollections);
    return { ok: true, entries: collections };
  }

  const session: DocumentSession = {
    current,
    value,
    failure,
    expand,
    closedByPage,
    dirty,
    removing,
    hidden,
    setShown(shown, generation) {
      const open = current.peek();
      const rule = open?.visibility;
      if (open === undefined || rule === undefined || rule.always) return;
      session.write(
        fieldPathOf(isMarkdown(open.format), rule.field),
        visibilityValue(rule, shown),
        generation,
      );
    },
    // A document that is not open (a new one that was just discarded) has no change to mark: its form is closing.
    changedAt: (key, path) =>
      store.entry(key) === undefined ? NEVER_CHANGED : store.changed(key, path),
    savedAt: (key, path) => store.savedAt(key, path),
    heldText: (key, path) =>
      store.heldTexts(key).find((held) => sameFieldPath(held.path, path))?.text,
    holdText: (key, path, text) => store.holdText(key, path, text),
    savedValue: (key) => store.savedValue(key),
    typedName(key) {
      const entry = store.entry(key);
      return computed(() => {
        const draft = entry?.value;
        if (draft?.baseRevision !== null) return undefined;
        const next = typedName(
          key,
          draft.value,
          typedNames.get(key),
          deps.contextOf?.(key),
        );
        typedNames.set(key, next);
        return next.name;
      });
    },
    openCount() {
      return openStarts;
    },
    close() {
      openSeq++;
      pendingKey = undefined;
      current.value = undefined;
    },
    pageMoved(asked = false) {
      if (asked) return;
      if (pendingKey !== undefined && !pendingPinned) {
        openSeq++;
        pendingKey = undefined;
      }
      const open = current.peek();
      if (open === undefined || open.pinned === true) return;
      current.value = undefined;
      closedByPage.value += 1;
    },
    async treeOf(key, draft) {
      const schema = await entriesOf();
      if (!schema.ok) return undefined;
      let doc = records.get(key);
      if (doc === undefined) {
        const answer =
          unsavedAnswerOf(key, schema.entries) ??
          (await getDocument(fetchImpl, key));
        if (!answer.ok) return undefined;
        doc = answer.body;
        records.set(key, doc);
      }
      const root = rootUnionOf(schema.entries.get(doc.key.split('/')[0] ?? ''));
      return {
        tree: treeFrom(doc, schema.entries, draft, deps.bodyLabel?.()),
        format: doc.format,
        unreadable: doc.error !== undefined,
        ...(root && { rootDiscriminator: root.discriminator }),
      };
    },

    async listed(key) {
      if (records.has(key) || store.entry(key) !== undefined) return true;
      const schema = await entriesOf();
      const name = collectionOfKey(key);
      if (!schema.ok || name === undefined) return false;
      if (!schema.entries.has(name) && !dataFolders.has(name)) return false;
      const answer = await getCollection(fetchImpl, name);
      return (
        answer.ok && answer.body.documents.some((item) => item.key === key)
      );
    },

    async usersOf(key) {
      const answer = await getDocumentUsage(fetchImpl, key);
      return answer.ok ? answer.body.places : undefined;
    },

    copiable(key, entry, listed) {
      const draft = store.entry(key)?.peek();
      // A document that was never saved has no file yet: the one its first save writes.
      const file =
        draft?.baseRevision === null
          ? (draft.file ?? newFileOf(entry, key))
          : listed;
      const layout = copyLayoutOf(entry, key, file);
      if (file === undefined || layout === undefined) return false;
      if (formatOfPattern(file) === undefined) return false;
      if (!layout.nested) return true;
      // Read, so that the caller is drawn again once the document is.
      sourcesRead.value;
      const value = draft === undefined ? records.get(key)?.value : draft.value;
      if (value !== undefined) return !hasRelativePath(value);
      if (!records.has(key) && !sourcesAsked.has(key)) {
        sourcesAsked.add(key);
        void session.searchable(key).then((found) => {
          if (found === undefined) sourcesAsked.delete(key);
          else sourcesRead.value += 1;
        });
      }
      return false;
    },

    heldValue(key) {
      const doc = records.get(key);
      const entry = store.entry(key)?.peek();
      return doc === undefined || entry === undefined
        ? undefined
        : { value: entry.value, format: doc.format };
    },

    async searchable(key) {
      const schema = await entriesOf();
      if (!schema.ok) return undefined;
      let doc = records.get(key);
      if (doc === undefined) {
        const answer =
          unsavedAnswerOf(key, schema.entries) ??
          (await getDocument(fetchImpl, key));
        if (!answer.ok) return undefined;
        doc = answer.body;
        records.set(key, doc);
      }
      if (doc.error !== undefined) return undefined;
      const draft = store.entry(doc.key)?.peek().value;
      const value = draft === undefined ? doc.value : draft;
      return {
        key: doc.key,
        format: doc.format,
        value,
        tree: treeFrom(doc, schema.entries, value, deps.bodyLabel?.()),
      };
    },

    async open(key, options) {
      const pinned = options?.pinned === true;
      const opened = ++openStarts;
      const seq = ++openSeq;
      pendingKey = key;
      pendingPinned = pinned;
      const schema = await entriesOf();
      if (seq !== openSeq) return;
      if (!schema.ok) {
        pendingKey = undefined;
        failure.value = shownFailure(schema.failure);
        return;
      }
      const answer =
        unsavedAnswerOf(key, schema.entries) ??
        (await getDocument(fetchImpl, key));
      if (seq !== openSeq) return;
      pendingKey = undefined;
      if (!answer.ok) {
        failure.value = shownFailure(answer.failure);
        return;
      }
      const doc = answer.body;
      if (store.entry(doc.key) === undefined) {
        const stored = deps.storedDraft?.(doc.key);
        const outcome = store.open(
          doc.key,
          { revision: doc.revision ?? '', value: doc.value },
          stored,
        );
        if (outcome === 'restored-changed') {
          changedDrafts.add(doc.key);
          deps.restoredChanged?.(doc.key, doc.revision, doc.value);
        }
        if (store.entry(doc.key)?.peek().dirty) changed();
        // A stored draft that equals the document is no draft: its storage key goes.
        else if (stored !== undefined) deps.persistDraft?.(doc.key);
      }
      // The tree is built from the draft, the value the form shows: a reopened document keeps what the user wrote.
      const shown = store.entry(doc.key)?.peek().value;
      records.set(doc.key, doc);
      const tree = treeFrom(doc, schema.entries, shown, deps.bodyLabel?.());
      failure.value = undefined;
      const entry = schema.entries.get(doc.key.split('/')[0] ?? '');
      // A saved document of a fixed collection is never deleted; a draft that is not saved yet can still be discarded.
      const fixed = isFixedCollection(entry) && doc.revision !== null;
      const removable = entriesOwnFiles(entry) && doc.editable && !fixed;
      const next: OpenDocument = {
        key: doc.key,
        generation: ++openCount,
        opened,
        format: doc.format,
        tree,
        file: doc.file,
        ...(pinned ? { pinned: true } : {}),
        ...(changedDrafts.has(doc.key) ? { restoredChanged: true } : {}),
        ...(doc.error === undefined ? {} : { unreadable: doc.error.message }),
        ...(removable ? { removable: true } : {}),
        ...(fixed ? { fixed: true } : {}),
        ...visibilityFor(doc, entry, tree, shown),
        ...(doc.placeholders === undefined
          ? {}
          : { placeholders: doc.placeholders }),
      };
      if (current.peek()?.key !== next.key) expand.reset();
      current.value = next;
    },

    async create(key, title, type, from) {
      // The open is reserved before the schema is read: an open that starts meanwhile supersedes this create.
      openStarts += 1;
      const seq = ++openSeq;
      pendingKey = key;
      pendingPinned = true;
      const schema = await entriesOf();
      if (seq !== openSeq) return;
      if (!schema.ok) {
        pendingKey = undefined;
        failure.value = shownFailure(schema.failure);
        return;
      }
      const collection = key.split('/')[0] ?? '';
      const entry = schema.entries.get(collection);
      const format = entry === undefined ? undefined : createFormatOf(entry);
      // A collection whose entries share a file takes no new document; the tree offers only the others.
      // A collection whose documents are a fixed set takes no new document either.
      if (
        !entriesOwnFiles(entry) ||
        isFixedCollection(entry) ||
        format === undefined
      ) {
        pendingKey = undefined;
        return;
      }
      let value: Record<string, unknown> | undefined;
      // The file of a copy, when it is not the one a new document of its id gets.
      let copyFile: string | undefined;
      if (from === undefined)
        value = newValueOf(format, title, entry?.schema, type, entry);
      else {
        const answer =
          unsavedAnswerOf(from, schema.entries) ??
          (await getDocument(fetchImpl, from));
        if (seq !== openSeq) return;
        if (!answer.ok) {
          pendingKey = undefined;
          failure.value = shownFailure(answer.failure);
          return;
        }
        // A file that does not parse has nothing to copy: it is opened, and its form says what is wrong.
        if (answer.body.error !== undefined) return session.open(from);
        // The draft is read after the answer, so it is the newest.
        const draft = store.entry(from)?.peek().value;
        const layout = copyLayoutOf(entry, from, answer.body.file);
        if (layout !== undefined) {
          const beside = copyFileOf(entry, layout, key);
          if (beside !== newFileOf(entry, key)) copyFile = beside;
        }
        value = copiedValueOf(
          layout === undefined ? format : answer.body.format,
          draft === undefined ? answer.body.value : draft,
          title,
          entry?.schema,
        );
      }
      pendingKey = undefined;
      // A root union takes a new document only of one of its types.
      if (value === undefined) return;
      // A draft already held for this key is shown as it is: a new draft never replaces a draft the user wrote.
      if (store.entry(key) === undefined) {
        store.open(
          key,
          { revision: null, value: undefined },
          {
            baseRevision: null,
            value,
            ...(copyFile === undefined ? {} : { file: copyFile }),
          },
        );
        deps.persistDraft?.(key);
        changed();
      }
      const shown = store.entry(key)?.peek().value;
      // The form's thumbnails of relative pictures start from the file the first save will write.
      const named = store.entry(key)?.peek().file;
      const file = named ?? newFileOf(entry, key);
      const doc: DocumentBody = {
        key,
        file,
        revision: null,
        format: draftFormatOf(entry, named) ?? format,
        editable: true,
        buildTime: false,
        value: shown,
      };
      records.set(key, doc);
      failure.value = undefined;
      if (current.peek()?.key !== key) expand.reset();
      const tree = treeFrom(doc, schema.entries, shown, deps.bodyLabel?.());
      current.value = {
        key,
        generation: ++openCount,
        format: doc.format,
        tree,
        file,
        pinned: true,
        removable: true,
        ...visibilityFor(doc, entry, tree, shown),
      };
    },

    removed(key) {
      records.delete(key);
      typedNames.delete(key);
      // Only an open of this document is cancelled: an open of another document still in flight is not superseded.
      if (pendingKey === key) {
        openSeq++;
        pendingKey = undefined;
      }
      if (current.peek()?.key === key) current.value = undefined;
    },

    rebuildTree(generation) {
      const open = current.peek();
      if (open === undefined) return false;
      if (generation !== undefined && generation !== open.generation)
        return false;
      const doc = records.get(open.key);
      if (doc === undefined || collections === undefined) return false;
      const shown = store.entry(open.key)?.peek().value;
      current.value = redrawn(
        open,
        doc,
        collections,
        shown,
        deps.bodyLabel?.(),
      );
      return true;
    },

    write(path, next, generation) {
      const open = current.peek();
      if (open === undefined) return false;
      // The form of a document being deleted takes no edit: the edit would be lost when the delete answers.
      if (deps.removing?.peek() === open.key) return false;
      if (generation !== undefined && generation !== open.generation)
        return false;
      store.set(open.key, path, next);
      deps.persistDraft?.(open.key);
      deps.edited?.(open.key);
      changed();
      return true;
    },
    discarded(key) {
      const open = current.peek();
      if (open?.key !== key) return;
      // A document with no draft left, or whose base is no saved value (a new document, or one deleted under its draft),
      // has nothing for the form to edit: its form closes. The discard may already have forgotten the draft.
      const base = store.entry(key)?.peek().baseRevision;
      if (base === undefined || base === null) {
        current.value = undefined;
        return;
      }
      current.value = { ...open, generation: ++openCount };
    },
    reinstated(key) {
      deps.persistDraft?.(key);
      changed();
      const open = current.peek();
      const entry = store.entry(key)?.peek();
      if (entry === undefined) return;
      if (open?.key === key) {
        // The form is drawn again from the draft, as after a discard.
        const doc = records.get(key);
        current.value = {
          ...(doc === undefined || collections === undefined
            ? open
            : redrawn(open, doc, collections, entry.value, deps.bodyLabel?.())),
          generation: ++openCount,
        };
        return;
      }
      // A new document has no saved copy to show: its discard closed the form, so the draft opens it again.
      if (open === undefined && entry.baseRevision === null)
        void session.open(key, { pinned: true });
    },
    joined(key, revision, saved) {
      const doc = records.get(key);
      if (doc !== undefined)
        records.set(key, { ...doc, revision, value: saved });
      if (current.peek()?.key === key) session.rebuildTree?.();
    },
    resolved(key) {
      changedDrafts.delete(key);
      const open = current.peek();
      if (open?.key === key) {
        const { restoredChanged: _flag, ...rest } = open;
        current.value = rest;
      }
    },
    flagRestored(key) {
      changedDrafts.add(key);
    },
  };
  return session;
}

/** An open document with its tree and its switch rule read again from a value: a root union picks both by its type. */
function redrawn(
  open: OpenDocument,
  doc: DocumentBody,
  entries: ReadonlyMap<string, SchemaEntry>,
  shown: unknown,
  bodyLabel: string | undefined,
): OpenDocument {
  const { visibility: _previous, ...rest } = open;
  const tree = treeFrom(doc, entries, shown, bodyLabel);
  const entry = entries.get(doc.key.split('/')[0] ?? '');
  return { ...rest, tree, ...visibilityFor(doc, entry, tree, shown) };
}

/** The tree of a document for a value. The collection is the key's first segment; a data document's key names no collection, so
 *  it has no schema. */
function treeFrom(
  doc: DocumentBody,
  entries: ReadonlyMap<string, unknown>,
  shown: unknown,
  bodyLabel: string | undefined,
): FieldTree {
  return fieldTree({
    ...(bodyLabel === undefined ? {} : { bodyLabel }),
    document: recordOf(doc),
    entry: entries.get(doc.key.split('/')[0] ?? ''),
    // A document with no schema entry gets its tree from its saved value, not the draft: an edit must not change a type. A
    // field of the draft that is of another kind is shown as json, so the form shows what a save sends.
    value: dataOf(
      isMarkdown(doc.format),
      entries.has(doc.key.split('/')[0] ?? '') ? shown : doc.value,
    ),
    // The note above the form reads the whole value Save compares, which for a Markdown document is `{ data, body }`.
    saveValue: doc.value,
    shown: dataOf(isMarkdown(doc.format), shown),
  });
}

/**
 * The switch the form draws for an open document: its rule, and the field it takes out of the form's body. A value that is no
 * boolean stays in the body as json, with no switch, unless the document is always shown.
 */
export function switchOf(
  open: OpenDocument,
):
  | { readonly rule: VisibilityRule; readonly lifted: FieldNode | undefined }
  | undefined {
  const rule = open.visibility;
  if (rule === undefined) return undefined;
  const node = open.tree.fields.find((field) => field.key === rule.field);
  const lifted = node?.kind === 'boolean' ? node : undefined;
  return rule.always || lifted !== undefined ? { rule, lifted } : undefined;
}

/** The `visibility` of an open document, as a part of it: none for one the form cannot edit. */
function visibilityFor(
  doc: DocumentBody,
  entry: SchemaEntry | undefined,
  tree: FieldTree,
  shown: unknown,
): { readonly visibility?: VisibilityRule } {
  if (tree.readOnly !== undefined || doc.error !== undefined) return {};
  const rule = visibilityOf(entry, dataOf(isMarkdown(doc.format), shown));
  return rule === undefined ? {} : { visibility: rule };
}

/** The part of a document record the field tree reads, from the document's answer. An absent flag is left out. */
function recordOf(
  doc: DocumentBody,
): Pick<DocumentRecord, 'format' | 'editable' | 'buildTimeFields'> {
  return {
    format: doc.format,
    // A file that does not parse is not editable, but the form shows its error, not the format reason.
    ...(doc.editable || doc.error !== undefined
      ? {}
      : { editable: false as const }),
    ...(doc.buildTimeFields === undefined
      ? {}
      : { buildTimeFields: [...doc.buildTimeFields] }),
  };
}
