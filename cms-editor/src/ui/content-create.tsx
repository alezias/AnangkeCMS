// The form that starts a new document in the content tree: a collection, a title, and the id the title gives. The id is
// refused before the document opens when the collection already has a document with it (the collection is read again, so a
// document saved since is seen). The server refuses an id that is taken too, when the new document is saved.
import { collectionName, type DocumentListBody } from 'cms-contract';
import { useState } from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';
import { idOfTitle } from '../model/document-actions.ts';
import type { Strings } from '../strings/strings.ts';
import { useFreeKey } from './use-free-key.ts';

export interface ContentCreateProps {
  readonly strings: Strings;
  /** The collections a new document can be created in. A collection that is not here takes none. */
  readonly collections: readonly string[];
  /** The label the site gives each collection that has one, by its name. A collection is named as the tree names it. */
  readonly labels?: ReadonlyMap<string, string>;
  /** The collections whose documents are a fixed set. They are named under the form as not offered. */
  readonly fixed?: readonly string[];
  /** The types of the collections whose root is a union, by collection name. The form asks for one of them before the title. */
  readonly rootTypes?: ReadonlyMap<string, readonly string[]>;
  /** The documents of one collection (`GET /api/documents?collection=`). */
  readonly listCollection: (
    collection: string,
  ) => Promise<ApiResult<DocumentListBody>>;
  /** Opens the new document: its key (`collection/id`), its title and, for a root union, the chosen type. */
  readonly onCreate: (key: string, title: string, type?: string) => void;
  /** Closes the form without a document. */
  readonly onCancel: () => void;
  /** How many documents have been opened so far. A submission whose list read answers after a new open is dropped. */
  readonly openCount?: (() => number) | undefined;
  /** The name of a document with this key that was never saved; its id is taken too. */
  readonly unsavedName?: ((key: string) => string | undefined) | undefined;
}

const NO_TYPES: ReadonlyMap<string, readonly string[]> = new Map();
const NO_CHOICES: readonly string[] = [];
const NO_LABELS: ReadonlyMap<string, string> = new Map();

export function ContentCreate({
  strings,
  collections,
  labels = NO_LABELS,
  fixed = NO_CHOICES,
  rootTypes = NO_TYPES,
  listCollection,
  onCreate,
  onCancel,
  openCount,
  unsavedName,
}: ContentCreateProps) {
  const nameOf = (name: string): string =>
    collectionName(name, labels.get(name));
  const [collection, setCollection] = useState(collections[0] ?? '');
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const { refusal, busy, freeKey, clearRefusal, drop } = useFreeKey(
    strings,
    listCollection,
    openCount,
    unsavedName,
  );
  const id = idOfTitle(title);
  // The types of the chosen collection; the first one is taken until the user picks another of them.
  const types = rootTypes.get(collection) ?? NO_CHOICES;
  const type =
    chosen !== undefined && types.includes(chosen) ? chosen : types[0];
  async function submit(event: Event): Promise<void> {
    event.preventDefault();
    const key = await freeKey(collection, id);
    if (key !== undefined) onCreate(key, title.trim(), type);
  }

  function cancel(): void {
    drop();
    onCancel();
  }

  return (
    <form
      class="content-create"
      aria-label={strings.newDocument}
      onSubmit={(event) => void submit(event)}
    >
      <label>
        <span>{strings.newDocumentCollection}</span>
        <select
          value={collection}
          onChange={(event) => setCollection(event.currentTarget.value)}
        >
          {collections.map((name) => (
            <option key={name} value={name}>
              {nameOf(name)}
            </option>
          ))}
        </select>
      </label>
      {fixed.length > 0 && (
        <p class="content-create-fixed">
          {strings.newDocumentFixed(fixed.map(nameOf).join(', '))}
        </p>
      )}
      {types.length > 0 && (
        <label>
          <span>{strings.documentType}</span>
          <select
            value={type}
            onChange={(event) => setChosen(event.currentTarget.value)}
          >
            {types.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span>{strings.newDocumentTitle}</span>
        <input
          type="text"
          value={title}
          onInput={(event) => {
            setTitle(event.currentTarget.value);
            clearRefusal();
          }}
        />
      </label>
      {id !== '' && (
        <p class="content-create-id">{strings.newDocumentId(id)}</p>
      )}
      {refusal !== undefined && <p role="alert">{refusal}</p>}
      <div class="content-create-actions">
        <button
          type="submit"
          class="btn-cta btn-filled"
          aria-busy={busy || undefined}
        >
          {strings.createDocument}
        </button>
        <button type="button" class="btn-cta" onClick={cancel}>
          {strings.cancel}
        </button>
      </div>
    </form>
  );
}
