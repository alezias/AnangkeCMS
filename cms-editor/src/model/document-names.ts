// The names of documents for the places that list them by key: the side panel's "Documents on this page", the heading, the
// breadcrumbs and the saved changes. A name is the `title` of a document's collection list (GET /api/documents?collection=),
// which cms-server computes with the same `documentName` rule as `nameOf` falls back to. Each collection's list is read once
// the first time one of its documents is asked for, kept, and read again after a save. Until a list arrives a document has no
// name, so the view shows its key and nothing is ever blank.
import { signal } from '@preact/signals';
import {
  collectionOfKey,
  type DocumentListBody,
  type DocumentListItem,
  documentName,
  type NameContext,
  ownText,
} from 'cms-contract';
import type { ApiResult } from '../api/api.ts';

/** Reads the documents of one collection. */
export type CollectionReader = (
  collection: string,
) => Promise<ApiResult<DocumentListBody>>;

/** What names a document beside its own values (the site schema's `contextOf`). */
export type NameContextOf = (key: string) => NameContext;

const NO_CONTEXT: NameContextOf = () => ({});

export interface DocumentNames {
  /** The readable name of a document, or undefined while it is not known: the view then shows the key. A data document
   *  (`data:`) is always known, because its name comes from its file name. Reading it inside a render subscribes the render. */
  nameOf(key: string): string | undefined;
  /** The name of a document from its fields, for one no list has named. */
  nameFrom?(key: string, fields: unknown): string;
  /** The list item of a document, as its collection's list gave it (its title, its format, and whether the site hides it), or
   *  undefined while no list has given it. Reading it inside a render subscribes the render. */
  itemOf(key: string): DocumentListItem | undefined;
  /** Reads the list of the collection of each key that has not been read yet. A collection is asked once until `refresh`. */
  ensure(keys: readonly string[]): void;
  /** Reads again every collection read so far: a save, a delete or a publish may have changed a name. A collection whose read is
   *  still on its way (it may have started before the change) is read once more when that read ends, however many refreshes come
   *  meanwhile; the names it gave stay until the newer answer replaces them. */
  refresh(): void;
  /** Reads again each collection whose read gave no names, such as one refused while signed out: `ensure` asks only once. */
  readFailed?(): void;
  /** Reads one collection's list from the server and keeps its names. Calls made while one is on its way share it. */
  list: CollectionReader;
  /** The documents of a collection as its last list gave them. It is read only when it never was: none when that failed. */
  known(collection: string): Promise<readonly DocumentListItem[]>;
  /** Reads one collection's list again after a change (a save, a delete, a publish) and answers with a read that began after
   *  the call: when one is on its way, that one may have begun before the change, so the answer is the one more read queued for
   *  when it ends, the same one `refresh` queues. A view that shows the list uses this to reload it. */
  reload: CollectionReader;
}

/** The documents' list items, by collection and then by key. */
type NamesByCollection = ReadonlyMap<
  string,
  ReadonlyMap<string, DocumentListItem>
>;

/** The name a message shows for a document, as its form does, and never its key: the list's name, else one from the
 *  draft's own fields (a new document is in no list), else one from its id. A Markdown draft holds its fields in `data`. */
export function shownName(
  key: string,
  listed: string | undefined,
  draft: unknown,
  context?: NameContext,
): string {
  if (listed !== undefined) return listed;
  return documentName(key, fieldsOf(draft), context);
}

/** The fields a draft names its document with: a Markdown draft holds them in `data`. */
function fieldsOf(draft: unknown): unknown {
  const markdown =
    typeof draft === 'object' &&
    draft !== null &&
    'data' in draft &&
    'body' in draft &&
    typeof draft.body === 'string' &&
    Object.keys(draft).length === 2;
  return markdown ? draft.data : draft;
}

/** The name a typed document has now, and the field of its draft that gave it (none when its id did). */
export interface TypedName {
  readonly name: string;
  readonly field?: string | undefined;
}

/** The fields that name a document before any other, the strongest first. */
const NAMING = ['title', 'name'];

/** The name of a document as its draft is typed, after `last`, the one it had before. When the field that named it is
 *  emptied or taken away, the last name stays: it never gives way to a weaker text of the document. A document with a
 *  `title` or a `name` that is blank before any name was seen takes its id's name, for the same reason. */
export function typedName(
  key: string,
  draft: unknown,
  last?: TypedName,
  context?: NameContext,
): TypedName {
  const fields = fieldsOf(draft);
  const own = typeof fields === 'object' && fields !== null ? fields : {};
  const textOf = (field: string): unknown =>
    Object.hasOwn(own, field)
      ? (own as Record<string, unknown>)[field]
      : undefined;
  const named = (field: string): boolean => {
    const text = textOf(field);
    return typeof text === 'string' && text.trim() !== '';
  };
  const name = documentName(key, fields, context);
  const written = ownText(key, fields, context?.entry);
  // A label is no field's text.
  const field =
    context?.label === undefined && written !== undefined
      ? [...NAMING, ...Object.keys(own)].find(
          (candidate) => textOf(candidate) === written,
        )
      : undefined;
  if (last === undefined) {
    const blank = NAMING.find(
      (candidate) => typeof textOf(candidate) === 'string',
    );
    return blank === undefined || named(blank)
      ? { name, field }
      : { name: documentName(key, undefined, context), field: blank };
  }
  if (
    last.field !== undefined &&
    !named(last.field) &&
    rankOf(field) >= rankOf(last.field)
  )
    return last;
  return { name, field };
}

/** How strongly a field names a document: a lower number is stronger. */
function rankOf(field: string | undefined): number {
  const at = field === undefined ? -1 : NAMING.indexOf(field);
  return at === -1 ? NAMING.length : at;
}

export function createDocumentNames(
  read: CollectionReader,
  contextOf: NameContextOf = NO_CONTEXT,
): DocumentNames {
  const names = signal<NamesByCollection>(new Map());
  const itemOf = (key: string): DocumentListItem | undefined => {
    const collection = collectionOfKey(key);
    return collection === undefined
      ? undefined
      : names.value.get(collection)?.get(key);
  };
  const asked = new Set<string>();
  const onItsWay = new Map<string, ReturnType<CollectionReader>>();
  /** The collections to read once more when the read on its way ends: a reload came while it was still waiting. Each holds the
   *  answer of that one more read, for the callers that asked. */
  const again = new Map<string, Deferred>();

  /** Starts a read of a collection. When it ends, a refresh that came during it is answered with one more read, whose
   *  answer is kept after this one's: the names are never older than the newest read that was asked for. */
  function start(collection: string): ReturnType<CollectionReader> {
    asked.add(collection);
    const request = read(collection)
      .then((answer) => {
        if (answer.ok)
          names.value = new Map(names.peek()).set(
            collection,
            new Map(answer.body.documents.map((doc) => [doc.key, doc])),
          );
        return answer;
      })
      .finally(() => {
        onItsWay.delete(collection);
        const waiting = again.get(collection);
        if (waiting === undefined) return;
        again.delete(collection);
        start(collection).then(waiting.resolve, waiting.reject);
      });
    onItsWay.set(collection, request);
    return request;
  }

  function list(collection: string): ReturnType<CollectionReader> {
    return onItsWay.get(collection) ?? start(collection);
  }

  function reload(collection: string): ReturnType<CollectionReader> {
    if (!onItsWay.has(collection)) return start(collection);
    const queued = again.get(collection) ?? deferred();
    again.set(collection, queued);
    return queued.promise;
  }

  return {
    nameOf: (key) => {
      const listed = itemOf(key)?.title;
      if (listed !== undefined) return listed;
      return key.startsWith('data:')
        ? documentName(key, undefined, contextOf(key))
        : undefined;
    },
    nameFrom: (key, fields) => documentName(key, fields, contextOf(key)),
    itemOf,
    ensure: (keys) => {
      for (const key of keys) {
        const collection = collectionOfKey(key);
        if (collection !== undefined && !asked.has(collection))
          quietly(list(collection));
      }
    },
    refresh: () => {
      for (const collection of asked) quietly(reload(collection));
    },
    readFailed: () => {
      for (const collection of asked)
        if (!names.peek().has(collection)) quietly(reload(collection));
    },
    list,
    known: async (collection) => {
      if (!asked.has(collection)) await start(collection);
      if (!names.peek().has(collection)) await onItsWay.get(collection);
      return [...(names.peek().get(collection)?.values() ?? [])];
    },
    reload,
  };
}

/** A read nobody waits for: a failure is not reported (the names it would have given stay as they were). */
function quietly(request: ReturnType<CollectionReader>): void {
  request.catch(() => undefined);
}

/** The answer of a read that has not started yet, and the way to give it. */
interface Deferred {
  readonly promise: ReturnType<CollectionReader>;
  readonly resolve: (answer: ApiResult<DocumentListBody>) => void;
  readonly reject: (reason: unknown) => void;
}

function deferred(): Deferred {
  let resolve!: Deferred['resolve'];
  let reject!: Deferred['reject'];
  const promise = new Promise<ApiResult<DocumentListBody>>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
