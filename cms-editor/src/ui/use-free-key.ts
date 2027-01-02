// The check both forms that create a document make before they open it: the id must be free. The collection is read again, so
// a document saved since is seen. The server refuses an id that is taken too, when the new document is saved.
import type { DocumentListBody } from 'cms-contract';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';
import { existsText } from '../api/messages.ts';
import type { Strings } from '../strings/strings.ts';

export type CollectionList = (
  collection: string,
) => Promise<ApiResult<DocumentListBody>>;

export function useFreeKey(
  strings: Strings,
  listCollection: CollectionList,
  openCount: () => number = () => 0,
  /** The name of a document with this key that was never saved: the server's list does not have it. */
  unsavedName: (key: string) => string | undefined = () => undefined,
) {
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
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

  /** The key of the new document, or undefined when nothing is to be created: the refusal then says why, unless the
   *  submission was dropped. */
  async function freeKey(
    collection: string,
    id: string,
  ): Promise<string | undefined> {
    if (busy) return undefined;
    setRefusal(undefined);
    if (id === '') {
      setRefusal(strings.newDocumentNoId);
      return undefined;
    }
    const key = `${collection}/${id}`;
    submission.current += 1;
    const mine = submission.current;
    const opens = openCount();
    setBusy(true);
    const answer = await listCollection(collection);
    if (mine !== submission.current) return undefined;
    setBusy(false);
    // A document opened after this submission (from the tree, or the page's list) supersedes it: nothing is created then, and
    // the form stays for another submission.
    if (openCount() !== opens) return undefined;
    if (!answer.ok) {
      if (answer.failure.code !== 'signed-out')
        setRefusal(strings.contentLoadFailed(collection));
      return undefined;
    }
    const taken =
      answer.body.documents.find((item) => item.key === key)?.title ??
      unsavedName(key);
    if (taken !== undefined) {
      setRefusal(existsText(taken, strings));
      return undefined;
    }
    return key;
  }

  return {
    refusal,
    busy,
    freeKey,
    /** Refuses a free id for a reason of the form's own. */
    refuse: (text: string): void => setRefusal(text),
    clearRefusal: (): void => setRefusal(undefined),
    drop: (): void => {
      submission.current += 1;
      setBusy(false);
    },
  };
}
