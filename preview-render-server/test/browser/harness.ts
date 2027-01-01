// The editor side of the browser suite, run in the harness page (the Vitest
// origin, cross-origin to the preview as in the product). It opens a preview in
// an iframe, sends it drafts with the protocol of preview-protocol, and reads
// what it answers. DOM reads of the preview go through the custom commands.
import {
  type AddedItem,
  type DraftMessage,
  type EditClicksMessage,
  type FieldPath,
  type HighlightMessage,
  isPageMessage,
  type MediaInfo,
  type PageMessage,
  PROTOCOL_VERSION,
  type ScrollResultMessage,
  type ScrollToMessage,
} from 'preview-protocol';
import { inject, vi } from 'vitest';
import { commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    previewEval: (expression: string) => Promise<unknown>;
    previewMouse: (
      selector: string,
      action: 'move' | 'click' | 'wheel',
      at?: { x: number; y: number },
    ) => Promise<void>;
    delayRenders: (ms: number) => Promise<void>;
    blockImages: () => Promise<void>;
    openForeignEditor: (previewUrl: string) => Promise<void>;
    foreignPost: (previewOrigin: string, message: unknown) => Promise<void>;
    foreignReceived: () => Promise<Array<{ origin: string; type: string }>>;
    foreignEval: (expression: string) => Promise<unknown>;
    closeForeignEditor: () => Promise<void>;
  }
}

const WAIT = { timeout: 15_000, interval: 50 };

export interface Preview {
  /** Every message the preview sent to this page, in order. */
  readonly messages: PageMessage[];
  /** The preview's origin (the iframe's, not the harness's). */
  readonly origin: string;
  /** Sends the whole overlay, with the list items to mark as added; resolves with the answer (rendered or error). */
  draft(
    documents: Record<string, unknown>,
    media?: Record<string, MediaInfo>,
    added?: readonly AddedItem[],
  ): Promise<PageMessage>;
  /** Sends the overlay without waiting for an answer. */
  post(
    documents: Record<string, unknown>,
    media?: Record<string, MediaInfo>,
    added?: readonly AddedItem[],
  ): void;
  /** Tells of the list items that moved, each as where it was and where it is, then sends the overlay that has the moves,
   *  as the editor does. */
  move(
    documents: Record<string, unknown>,
    document: string,
    moves: readonly { from: FieldPath; path: FieldPath }[],
  ): void;
  /** Turns edit-clicks on or off in the preview bridge. */
  editClicks(on: boolean): void;
  /** Marks a field as the one being edited, with the text of its tag, or with no field clears the mark. */
  highlight(document?: string, path?: FieldPath, tag?: string): void;
  /** Asks for a field to be scrolled to, or a relative of it; resolves with the answer. */
  scrollTo(document: string, path: FieldPath): Promise<ScrollResultMessage>;
  /** Runs an expression in the preview frame and returns its value. */
  eval<T>(expression: string): Promise<T>;
  /** Waits for the first answer after `since` (a count): not `ready`, and not
   *  `shown`, which follows the answer of an earlier draft at its own time. */
  answer(since: number): Promise<PageMessage>;
  /** Removes the iframe and the listener. */
  close(): void;
}

const count = (messages: PageMessage[], type: PageMessage['type']) =>
  messages.filter((m) => m.type === type).length;

/** Opens `path` of the preview in an iframe and resolves once the first load has announced itself (two `ready`s).
 *  `base` is the preview server's URL; the suite's own server unless a spec starts another. */
export async function openPreview(
  path: string,
  base: string = inject('baseUrl'),
): Promise<Preview> {
  const origin = new URL(base).origin;
  const iframe = document.createElement('iframe');
  iframe.name = 'preview';
  // Big enough that client:visible islands can scroll into view.
  iframe.width = '1024';
  iframe.height = '768';
  iframe.src = `${base}${path}`;
  document.body.append(iframe);

  const messages: PageMessage[] = [];
  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return;
    if (isPageMessage(event.data)) messages.push(event.data);
  };
  window.addEventListener('message', onMessage);

  const isAnswer = (m: PageMessage) =>
    m.type !== 'preview:ready' && m.type !== 'preview:shown';

  let draftId = 0;
  const preview: Preview = {
    messages,
    origin,
    async draft(documents, media, added) {
      const before = messages.length;
      preview.post(documents, media, added);
      return preview.answer(before);
    },
    post(documents, media = {}, added) {
      const message: DraftMessage = {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents,
        media,
        ...(added && { added }),
      };
      iframe.contentWindow?.postMessage(message, origin);
    },
    move(documents, document, moves) {
      draftId += 1;
      for (const { from, path } of moves) {
        const message: HighlightMessage = {
          type: 'preview:highlight',
          kind: 'moved',
          document,
          path,
          from,
          draftId,
        };
        iframe.contentWindow?.postMessage(message, origin);
      }
      const message: DraftMessage = {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents,
        media: {},
        draftId,
      };
      iframe.contentWindow?.postMessage(message, origin);
    },
    editClicks(on) {
      const message: EditClicksMessage = {
        type: 'preview:edit-clicks',
        on,
      };
      iframe.contentWindow?.postMessage(message, origin);
    },
    highlight(document, path, tag) {
      const message: HighlightMessage =
        document === undefined || path === undefined
          ? { type: 'preview:highlight', kind: 'none' }
          : {
              type: 'preview:highlight',
              kind: 'editing',
              document,
              path,
              ...(tag !== undefined && { tag }),
            };
      iframe.contentWindow?.postMessage(message, origin);
    },
    async scrollTo(document, path) {
      const before = messages.length;
      const message: ScrollToMessage = {
        type: 'preview:scroll-to',
        requestId: before,
        document,
        path,
      };
      iframe.contentWindow?.postMessage(message, origin);
      return vi.waitFor(() => {
        const result = messages
          .slice(before)
          .find(
            (item): item is ScrollResultMessage =>
              item.type === 'preview:scroll-result',
          );
        if (result === undefined) throw new Error('no scroll result yet');
        return result;
      }, WAIT);
    },
    async eval<T>(expression: string) {
      return (await commands.previewEval(expression)) as T;
    },
    async answer(since) {
      await vi.waitFor(() => {
        if (!messages.slice(since).some(isAnswer))
          throw new Error('no answer yet');
      }, WAIT);
      // biome-ignore lint/style/noNonNullAssertion: the wait above found one
      return messages.slice(since).find(isAnswer)!;
    },
    close() {
      window.removeEventListener('message', onMessage);
      iframe.remove();
    },
  };

  // A first load announces `ready` twice (astro:page-load fires on it too, see
  // priming.browser.test.ts). A draft that lands between the two is dropped by
  // the bridge, so wait for both before the first draft.
  await vi.waitFor(() => {
    if (count(messages, 'preview:ready') < 2)
      throw new Error('not settled yet');
  }, WAIT);
  return preview;
}

/** Waits until `check` (which reads the preview) is true. */
export async function waitUntil(check: () => Promise<boolean>): Promise<void> {
  await vi.waitFor(async () => {
    if (!(await check())) throw new Error('not yet');
  }, WAIT);
}

/** A file of the sample site's content folder, parsed. */
export async function sampleContent<T>(file: string): Promise<T> {
  return JSON.parse(
    await commands.readFile(`../sample-site/src/content/${file}`),
  ) as T;
}
