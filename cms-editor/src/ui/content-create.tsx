// The form that starts a new document in the content tree: a collection, a title, and the id the title gives. The id is
// refused before the document opens when the collection already has a document with it (the collection is read again, so a
// document saved since is seen). The server refuses an id that is taken too, when the new document is saved.
import type { DocumentListBody } from 'cms-contract';
import { useState } from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';
import { existsText } from '../api/messages.ts';
import { idOfTitle } from '../model/document-actions.ts';
import type { Strings } from '../strings/strings.ts';

export interface ContentCreateProps {
  readonly strings: Strings;
  /** The collections a new document can be created in. A collection that is not here takes none. */
  readonly collections: readonly string[];
  /** The documents of one collection (`GET /api/documents?collection=`). */
  readonly listCollection: (
    collection: string,
  ) => Promise<ApiResult<DocumentListBody>>;
  /** Opens the new document: its key (`collection/id`) and its title. */
  readonly onCreate: (key: string, title: string) => void;
  /** Closes the form without a document. */
  readonly onCancel: () => void;
}

export function ContentCreate({
  strings,
  collections,
  listCollection,
  onCreate,
  onCancel,
}: ContentCreateProps) {
  const [collection, setCollection] = useState(collections[0] ?? '');
  const [title, setTitle] = useState('');
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const id = idOfTitle(title);

  async function submit(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setRefusal(undefined);
    if (id === '') {
      setRefusal(strings.newDocumentNoId);
      return;
    }
    const key = `${collection}/${id}`;
    setBusy(true);
    const answer = await listCollection(collection);
    setBusy(false);
    if (!answer.ok) {
      setRefusal(strings.contentLoadFailed(collection));
      return;
    }
    if (answer.body.documents.some((item) => item.key === key)) {
      setRefusal(existsText(key));
      return;
    }
    onCreate(key, title.trim());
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
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{strings.newDocumentTitle}</span>
        <input
          type="text"
          value={title}
          onInput={(event) => {
            setTitle(event.currentTarget.value);
            setRefusal(undefined);
          }}
        />
      </label>
      {id !== '' && (
        <p class="content-create-id">{strings.newDocumentId(id)}</p>
      )}
      {refusal !== undefined && <p role="alert">{refusal}</p>}
      <button type="submit" aria-busy={busy || undefined}>
        {strings.createDocument}
      </button>
      <button type="button" onClick={onCancel}>
        {strings.cancel}
      </button>
    </form>
  );
}
