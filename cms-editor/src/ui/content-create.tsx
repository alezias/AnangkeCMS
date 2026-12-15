// The form that starts a new document in the content tree: a collection, a title, and the id the title gives. The id is
// refused before the document opens when the collection already has a document with it (the collection is read again, so a
// document saved since is seen). The server refuses an id that is taken too, when the new document is saved.
import type { DocumentListBody } from 'cms-contract';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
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
  /** How many documents have been opened so far. A submission whose list read answers after a new open is dropped. */
  readonly openCount?: (() => number) | undefined;
}

export function ContentCreate({
  strings,
  collections,
  listCollection,
  onCreate,
  onCancel,
  openCount = () => 0,
}: ContentCreateProps) {
  const [collection, setCollection] = useState(collections[0] ?? '');
  const [title, setTitle] = useState('');
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const id = idOfTitle(title);
  // Each submission takes the next number. Cancelling or unmounting takes one more, so a list read that answers after it
  // is dropped: it must not open a document the user has already left.
  const submission = useRef(0);
  // A layout effect, so its cleanup is registered before the form can take any input.
  useLayoutEffect(
    () => () => {
      submission.current += 1;
    },
    [],
  );

  async function submit(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setRefusal(undefined);
    if (id === '') {
      setRefusal(strings.newDocumentNoId);
      return;
    }
    const key = `${collection}/${id}`;
    submission.current += 1;
    const mine = submission.current;
    const opens = openCount();
    setBusy(true);
    const answer = await listCollection(collection);
    if (mine !== submission.current) return;
    setBusy(false);
    // A document opened after this submission (from the tree, or the page's list) supersedes it: nothing is created then, and
    // the form stays for another submission.
    if (openCount() !== opens) return;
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

  function cancel(): void {
    submission.current += 1;
    setBusy(false);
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
      <button type="button" onClick={cancel}>
        {strings.cancel}
      </button>
    </form>
  );
}
