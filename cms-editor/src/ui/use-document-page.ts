// Asks the server for the page of the open document: once per open, and again while the preview is still finding out. A
// discard or its Undo draws the form again and is no open.
import type { DocumentPageBody } from 'cms-contract';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';

/** How long until a document whose page is not known yet is asked about again. */
export const ASK_AGAIN_MS = 3000;

/** The request for the page of one document. */
export type DocumentPageRequest = (
  key: string,
) => Promise<ApiResult<DocumentPageBody>>;

/**
 * The server's answer for the open document, or undefined while there is none: no request, a new document (`saved` false),
 * or a request that failed. `onFirst` gets the first answer of an open, undefined when the request failed; a later answer
 * comes too late to move anything by itself.
 */
export function useDocumentPage(
  request: DocumentPageRequest | undefined,
  open:
    | { readonly key: string; readonly opened?: number | undefined }
    | undefined,
  saved: boolean,
  onFirst: (answer: DocumentPageBody | undefined) => void,
): DocumentPageBody | undefined {
  const [held, setHeld] = useState<{
    readonly key: string;
    readonly opened: number | undefined;
    readonly body: DocumentPageBody;
  }>();
  const first = useRef(onFirst);
  first.current = onFirst;
  useEffect(() => {
    if (open === undefined || !saved) return;
    if (request === undefined) {
      first.current(undefined);
      return;
    }
    const { key, opened } = open;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (again: boolean): Promise<void> => {
      const answer = await request(key);
      if (!live) return;
      const body = answer.ok ? answer.body : undefined;
      if (body !== undefined) setHeld({ key, opened, body });
      if (!again) first.current(body);
      // A request that failed while waiting is made again too.
      if (body?.state === 'pending' || (again && body === undefined))
        timer = setTimeout(() => void ask(true), ASK_AGAIN_MS);
    };
    void ask(false);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open?.key, open?.opened, saved]);
  return held !== undefined &&
    held.key === open?.key &&
    held.opened === open.opened
    ? held.body
    : undefined;
}
