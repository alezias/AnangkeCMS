// The places that name one document: each field of another listed document whose value points at it, with the document's
// name and the label of the top-level field the place is in. The delete check finds the same references (the reference
// markers of the schema, read from the working copy), so a place is a reference that a delete of the document is refused
// for. A document that cannot be read is left out, as the delete check leaves it out. Keys come from content, so they are
// only compared, never used to look anything up.
import { type DocumentUsageBody, fieldTree } from 'cms-contract';
import type { CollectionSchemaJson } from 'preview-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { collectionOf } from '../documents/paths.ts';
import type { FileReads } from '../documents/read.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { dataOf } from '../save/markdown.ts';
import { pointingFieldsOf } from './reference-index.ts';

/** One place, as the answer names it. */
export type DocumentPlace = DocumentUsageBody['places'][number];

export interface DocumentPlacesInput {
  readonly siteFolder: string;
  /** The document whose places are asked for. Its own fields are not places: a delete takes them with it. */
  readonly key: string;
  /** The documents to read: the bundle's, less the deleted ones, and the created ones. */
  readonly documents: readonly DocumentEntry[];
  readonly collections: ReadonlyMap<string, CollectionSchemaJson>;
  /** The name a document's list row shows, from its key and its data. */
  readonly nameOf: (key: string, data: unknown) => string;
}

/** The places that name `key`, in the order of the documents' keys and then of the fields in each value. */
export async function placesNaming({
  siteFolder,
  key,
  documents,
  collections,
  nameOf,
}: DocumentPlacesInput): Promise<DocumentPlace[]> {
  const schemaOf = (collection: string) => collections.get(collection)?.schema;
  const reads: FileReads = new Map();
  const places: DocumentPlace[] = [];
  const sorted = [...documents].sort((a, b) => (a.key < b.key ? -1 : 1));
  for (const document of sorted) {
    if (document.key === key) continue;
    // A document of a collection with no schema (a data document) has no reference markers, so it is not read.
    const collection = collectionOf(document.key);
    const entry =
      collection === undefined ? undefined : collections.get(collection);
    if (entry?.schema === undefined) continue;
    const facts = await revisionOfDocument(siteFolder, document, reads, true);
    if (facts?.value === undefined) continue;
    // A Markdown document's fields are under `data`; an entry of a shared file is a raw value, whatever its format.
    const markdown =
      (document.format === 'md' || document.format === 'mdx') &&
      document.entryKey === undefined;
    const data = markdown ? dataOf(facts.value) : facts.value;
    const fields = pointingFieldsOf(document.key, data, schemaOf).filter(
      ({ target }) => target === key,
    );
    if (fields.length === 0) continue;
    // The labels of the fields depend on the format and the schema only: the flags of the record change the notes and the
    // read-only state, which a place does not show.
    const tree = fieldTree({
      document: { format: document.format },
      entry,
      value: data,
    });
    const title = nameOf(document.key, data);
    for (const { path } of fields) {
      const section = tree.fields.find((field) => field.key === path[0])?.label;
      places.push({
        document: document.key,
        title,
        ...(section === undefined ? {} : { section }),
        path: markdown ? ['data', ...path] : [...path],
      });
    }
  }
  return places;
}
