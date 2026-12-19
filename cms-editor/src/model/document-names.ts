// The names of documents for the places that list them by key: the side panel's "Documents on this page", the heading, the
// breadcrumbs and the saved changes. A name is the `title` of a document's collection list (GET /api/documents?collection=),
// which cms-server computes with the same `documentName` rule as `nameOf` falls back to. Each collection's list is read once
// the first time one of its documents is asked for, kept, and read again after a save. Until a list arrives a document has no
// name, so the view shows its key and nothing is ever blank.
import { signal } from '@preact/signals';
import {
  collectionOfKey,
  type DocumentListBody,
  documentName,
} from 'cms-contract';
import type { ApiResult } from '../api/api.ts';

/** Reads the documents of one collection. */
export type CollectionReader = (
  collection: string,
) => Promise<ApiResult<DocumentListBody>>;

export interface DocumentNames {
  /** The readable name of a document, or undefined while it is not known: the view then shows the key. A data document
   *  (`data:`) is always known, because its name comes from its file name. Reading it inside a render subscribes the render. */
  nameOf(key: string): string | undefined;
  /** Reads the list of the collection of each key that has not been read yet. A collection is asked once until `refresh`. */
  ensure(keys: readonly string[]): void;
  /** Reads again every collection read so far: a save, a delete or a publish may have changed a name. A collection whose read is
   *  still on its way (it may have started before the change) is read once more when that read ends, however many refreshes come
   *  meanwhile; the names it gave stay until the newer answer replaces them. */
  refresh(): void;
  /** Reads one collection's list from the server and keeps its names. Calls made while one is on its way share it. */
  list: CollectionReader;
}

/** The documents' names, by collection and then by key. */
type NamesByCollection = ReadonlyMap<string, ReadonlyMap<string, string>>;

export function createDocumentNames(read: CollectionReader): DocumentNames {
  const names = signal<NamesByCollection>(new Map());
  const asked = new Set<string>();
  const onItsWay = new Map<string, ReturnType<CollectionReader>>();
  /** The collections to read once more when the read on its way ends: a refresh came while it was still waiting. */
  const again = new Set<string>();

  /** Starts a read of a collection. When it ends, a refresh that came during it is answered with one more read, whose
   *  answer is kept after this one's: the names are never older than the newest read that was asked for. */
  function start(collection: string): ReturnType<CollectionReader> {
    asked.add(collection);
    const request = read(collection)
      .then((answer) => {
        if (answer.ok)
          names.value = new Map(names.peek()).set(
            collection,
            new Map(answer.body.documents.map((doc) => [doc.key, doc.title])),
          );
        return answer;
      })
      .finally(() => {
        onItsWay.delete(collection);
        if (again.delete(collection)) quietly(start(collection));
      });
    onItsWay.set(collection, request);
    return request;
  }

  function list(collection: string): ReturnType<CollectionReader> {
    return onItsWay.get(collection) ?? start(collection);
  }

  return {
    nameOf: (key) => {
      const collection = collectionOfKey(key);
      const listed =
        collection === undefined
          ? undefined
          : names.value.get(collection)?.get(key);
      if (listed !== undefined) return listed;
      return key.startsWith('data:') ? documentName(key, undefined) : undefined;
    },
    ensure: (keys) => {
      for (const key of keys) {
        const collection = collectionOfKey(key);
        if (collection !== undefined && !asked.has(collection))
          quietly(list(collection));
      }
    },
    refresh: () => {
      for (const collection of asked) {
        if (onItsWay.has(collection)) again.add(collection);
        else quietly(start(collection));
      }
    },
    list,
  };
}

/** A read nobody waits for: a failure is not reported (the names it would have given stay as they were). */
function quietly(request: ReturnType<CollectionReader>): void {
  request.catch(() => undefined);
}
