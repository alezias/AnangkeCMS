// The preview controller: the protocol with the bridge. It sends the overlay (`preview:draft`) after
// a 120 ms pause, and only the newest one: a change made while a send waits replaces it, so the bridge renders once for a run
// of changes (newest wins). Each draft carries an id from a counter of this editor session, and an answer carries the id of
// the draft it answers: an answer to an older draft is not current, and the shell does not show it as the preview's state
// It turns each page message into an event for the shell, and drops a message whose protocol does not match. The
// module names no DOM type: the shell checks the origin and the source, and passes `post` in.
import {
  type AddedItem,
  type ClickMessage,
  type EditorMessage,
  type FieldError,
  type FieldPath,
  type HighlightMessage,
  isOwnRule,
  isPageMessage,
  type Limit,
  type MediaInfo,
  type OwnDocument,
  PROTOCOL_VERSION,
  type ProbeOptions,
  protocolMismatch,
  type ScrollResultMessage,
  type ScrollToMessage,
  type Shortcut,
  type ShownMessage,
  shortcutOf,
} from 'preview-protocol';
import { sameFieldPath } from '../model/field-map.ts';

/** The pause after the last change, before the overlay is sent. */
export const DRAFT_PAUSE_MS = 120;

/** What a scroll request asks besides the field: a move only for an element out of view. */
export type ScrollAsk = Pick<ScrollToMessage, 'ifAway'>;

/** What the page answered to a `preview:scroll-to`: `size` for a field that is hidden and may show at another size. */
export type ScrollOutcome = ScrollResultMessage['found'] | 'size';

/** The envelope the bridge renders with: the documents (a null value is a deletion) and the media, as the editor sends them. */
interface Envelope {
  readonly documents: Readonly<Record<string, unknown>>;
  readonly media: Readonly<Record<string, MediaInfo>>;
  /** The file of each new document that is not at the usual one. */
  readonly files?: Readonly<Record<string, string>> | undefined;
  /** What the page is to mark as added since the last save. */
  readonly added?: readonly AddedItem[];
}

/** What a page message means for the shell. A `superseded` render is not an event: the shell never shows it. */
export type PreviewEvent =
  | { readonly kind: 'ready'; readonly path: string }
  | {
      readonly kind: 'rendered';
      readonly path: string;
      readonly documents: readonly string[];
      /** The collections the render read whole. Empty for a bundle that names none. */
      readonly collections: readonly string[];
      readonly limits: readonly Limit[];
      /** The `src` of each image placeholder of the render (`""` for an empty image). Empty for a bundle that names none. */
      readonly placeholders: readonly string[];
      readonly renderMs: number;
      /** The page's own document, as the render named it: absent when no rule finds one, and when its rule is one this
       *  editor does not know (the name rules then decide). */
      readonly own?: OwnDocument;
      /** The entries the page read by name while it rendered. Absent from a bundle built before the render sent them. */
      readonly named?: readonly string[];
      /** Whether the answer is to the newest draft. An answer to an older one changes nothing in the shell. */
      readonly current: boolean;
      /** The draft this render answers. Absent for a render without a draft. */
      readonly draftId?: number;
    }
  | {
      readonly kind: 'failed';
      readonly path: string;
      readonly status: number;
      readonly message: string;
      /** The fields a 422 names. Absent for any other failure. */
      readonly errors?: readonly FieldError[];
      /** Whether the answer is to the newest draft. */
      readonly current: boolean;
    }
  /** `newer` is true when the page speaks a later protocol than the editor. */
  | {
      readonly kind: 'mismatch';
      readonly path: string;
      readonly newer: boolean;
    }
  /** The address the frame is on shows no page. */
  | { readonly kind: 'missing'; readonly path: string }
  /** The page at this address threw while it was loaded. `message` is empty when the node does not know the error. */
  | {
      readonly kind: 'broken';
      readonly path: string;
      readonly message: string;
    }
  | {
      readonly kind: 'click';
      readonly document?: string;
      readonly path?: FieldPath;
      readonly text: string;
      readonly tag: string;
      readonly x: number;
      readonly y: number;
      readonly target: ClickMessage['target'];
      readonly offset?: number;
      /** What the site marks at the clicked place. */
      readonly mark?: string;
      /** What stands around the click in other documents, the closest first. */
      readonly near?: NonNullable<ClickMessage['near']>;
      /** The same for the other places of the page that show the clicked document. */
      readonly others?: NonNullable<ClickMessage['others']>;
      readonly href?: string;
      /** The text is the whole text of a link or a button. */
      readonly whole?: true;
    }
  /** A mouse pointer rests on a field of the page: the page asks for its name. */
  | {
      readonly kind: 'hover';
      readonly document: string;
      readonly path: FieldPath;
      readonly text?: string;
      readonly target?: ClickMessage['target'];
      readonly mark?: string;
      readonly whole?: true;
    }
  /** One of the editor's shortcuts, typed in the previewed page. */
  | { readonly kind: 'shortcut'; readonly shortcut: Shortcut }
  | {
      readonly kind: 'scroll-result';
      readonly requestId: number;
      readonly found: ScrollOutcome;
    }
  | {
      readonly kind: 'shown';
      readonly path: string;
      readonly documents: ShownMessage['documents'];
      readonly complete: boolean;
      /** The draft of the render the probe answers for. Absent for an answer of a bundle built before it existed. */
      readonly draftId?: number;
    };

export interface PreviewControllerOptions {
  /** Posts a draft, edit-clicks, scroll-to, highlight, hover-name or probe-options message to the frame. The shell checks the origin before it posts. */
  readonly post: (message: EditorMessage) => void;
  /** Runs `run` after `ms` and returns a function that cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** The pause before a send. A number is a fixed pause; a function chooses it from the current page path, so the
   *  shell can use a longer pause on a page marked to reload. Defaults to DRAFT_PAUSE_MS. */
  readonly pauseMs?: number | ((path: string) => number);
  /** Whether click-to-field is on: after each ready that matches the protocol, the page gets `preview:edit-clicks`
   *  `{ on }` from this state. The bridge turns edit clicks off at each page load, so the editor sends its state again.
   *  Defaults to false; the shell passes the editor's state. */
  readonly editClicks?: boolean;
  /** The bundle the frame runs: the probe options a page reported are kept for it and the page's path. */
  readonly bundleId?: () => string | undefined;
  /** The word that ends the tag of a field that nobody sees now, in the language shown. */
  readonly hiddenWord?: () => string;
}

export interface PreviewController {
  /** Sets the envelope to send. The send waits for the pause; a newer envelope replaces this one. `waited`: the part of the
   *  pause, in ms, that went by while the envelope was made. */
  setEnvelope(envelope: Envelope, waited?: number): void;
  /** Turns edit clicks on or off and tells the ready page now. */
  setEditClicks(on: boolean): void;
  /** Sends the envelope again now, for a draft the page could not render. A send already waiting does it instead. */
  resend(): void;
  /** Asks the page to scroll to a field and returns the request id, or undefined when the page cannot be sent to. */
  scrollTo(
    document: string,
    path: readonly (string | number)[],
    ask?: ScrollAsk,
  ): number | undefined;
  /** Marks the field in the page, or with no path clears the mark. `tag` is the text of the mark's tag, which the page draws when
   *  no element that is seen shows the field; `chosen` the document that the field names. A page that loads again is told once it is ready. */
  highlight(
    document: string,
    path?: readonly (string | number)[],
    tag?: string,
    chosen?: string,
  ): void;
  /** Asks the page what it answers for the fields of a document, now and after each probe. A page that loads again is asked
   *  once it is ready. */
  showFields(document: string): void;
  /** Answers a page's `preview:hover` with the name of that field. Nothing is sent for the field being edited. */
  nameHover(
    document: string,
    path: readonly (string | number)[],
    name: string,
  ): void;
  /** Tells the page, with the next draft, that the list item at `from` is at `path` now. Each move of a pause is told: a
   *  later one counts from where the earlier ones left the list. */
  moved(
    document: string,
    path: readonly (string | number)[],
    from: readonly (string | number)[],
  ): void;
  /** Reads one message from the frame. Returns its event, or undefined for a message that is not the protocol's. */
  handle(data: unknown): PreviewEvent | undefined;
}

/** The options a probe of a page ended with. */
interface ProbedPage {
  readonly options: ProbeOptions;
  /** The documents the list of excluded fields was found with, as text. Absent when the options hold no list. */
  readonly documents?: string;
}

/** The options without the list of excluded fields, or undefined when nothing is left of them. */
function withoutList(options: ProbeOptions): ProbeOptions | undefined {
  return options.json === false ? { json: false } : undefined;
}

export function createPreviewController(
  options: PreviewControllerOptions,
): PreviewController {
  const { post, schedule, pauseMs = DRAFT_PAUSE_MS } = options;
  let editClicks = options.editClicks ?? false;
  let envelope: Envelope = { documents: {}, media: {} };
  let cancelSend: (() => void) | undefined;
  /** Set by a page whose protocol does not match: nothing is sent to it. */
  let mismatched = false;
  /** Set once a ready matched the protocol: edit-clicks can be sent to the page now. */
  let announced = false;
  /** Set by a ready that matched the protocol, until the first draft after it has sent the page's probe options. */
  let optionsDue = false;
  /** The id of the newest draft sent: a counter for this editor session. Undefined after a ready, until the next send. */
  let draftCounter = 0;
  let latest: number | undefined;
  /** The mark the page was last asked for. */
  let marked: HighlightMessage | undefined;
  /** The document whose fields the page was last asked about. */
  let asked: string | undefined;
  /** The moves that the next draft carries, in the order they were made. */
  let moves: { document: string; path: FieldPath; from: FieldPath }[] = [];
  /** The documents of the newest draft sent. */
  let sent: Envelope['documents'] = {};
  /** The id of the newest scroll request; a counter for this editor session. */
  let scrollCounter = 0;
  /** The path the page last announced, for a pause that depends on it. Empty before the first ready. */
  let currentPath = '';
  /** What the last probe of each page ended with, by bundle and path. */
  const probeOptions = new Map<string, ProbedPage>();
  /** The bundle of the page that announced itself last: the one its answers come from, also once the editor knows a newer. */
  let pageBundle: string | undefined;
  const pageKey = (path: string) => JSON.stringify([pageBundle, path]);

  function send(): void {
    cancelSend = undefined;
    if (mismatched) return;
    const draftId = ++draftCounter;
    latest = draftId;
    sent = { ...envelope.documents };
    // The page's options go out once per ready, just before its first draft, and only while they hold for that draft.
    if (optionsDue) {
      optionsDue = false;
      const known = remembered(pageKey(currentPath), sent);
      if (known !== undefined)
        post({ type: 'preview:probe-options', options: known });
    }
    for (const move of moves)
      post({ type: 'preview:highlight', kind: 'moved', ...move, draftId });
    moves = [];
    post({
      type: 'preview:draft',
      protocol: PROTOCOL_VERSION,
      documents: sent,
      media: { ...envelope.media },
      ...(envelope.files ? { files: { ...envelope.files } } : {}),
      draftId,
      ...(envelope.added?.length ? { added: envelope.added } : {}),
    });
  }

  /** The pause for the page the frame is on now. */
  function pauseFor(): number {
    return typeof pauseMs === 'function' ? pauseMs(currentPath) : pauseMs;
  }

  function sendLater(waited = 0): void {
    cancelSend?.();
    cancelSend = schedule(send, pauseFor() - waited);
  }

  /** An answer is current when it answers the newest draft. An answer without an id (a bundle built before ids) is current. */
  function isCurrent(draftId: number | undefined): boolean {
    return draftId === undefined || draftId === latest;
  }

  /** Keeps what the probe of a page ended with. A list of fields holds only for the documents its probe rendered,
   *  and those are known for an answer to the newest draft alone. */
  function remember(
    page: string,
    found: ProbeOptions,
    draftId: number | undefined,
  ): void {
    if (
      found.exclude !== undefined &&
      draftId !== undefined &&
      draftId === latest
    ) {
      probeOptions.set(page, {
        options: found,
        documents: JSON.stringify(sent),
      });
      return;
    }
    const options = withoutList(found);
    if (options === undefined) probeOptions.delete(page);
    else probeOptions.set(page, { options });
  }

  /** The remembered options of a page that still hold for these documents: the list only while they are the ones it
   *  was found with. A field it names can show something else, or be another field, once they change. */
  function remembered(
    page: string,
    documents: Envelope['documents'],
  ): ProbeOptions | undefined {
    const known = probeOptions.get(page);
    if (
      known?.documents === undefined ||
      known.documents === JSON.stringify(documents)
    )
      return known?.options;
    return withoutList(known.options);
  }

  /** A click event with its optional document and path copied, so later changes to the message cannot alter it. */
  function clickEventOf(data: ClickMessage): PreviewEvent {
    return {
      kind: 'click',
      ...(data.document === undefined ? {} : { document: data.document }),
      ...(data.path === undefined ? {} : { path: [...data.path] }),
      text: data.text,
      tag: data.tag,
      x: data.x,
      y: data.y,
      target: data.target,
      ...(data.offset === undefined ? {} : { offset: data.offset }),
      ...(data.mark === undefined ? {} : { mark: data.mark }),
      ...(data.near === undefined ? {} : { near: [...data.near] }),
      ...(data.others === undefined ? {} : { others: [...data.others] }),
      ...(data.href === undefined ? {} : { href: data.href }),
      ...(data.whole === undefined ? {} : { whole: data.whole }),
    };
  }

  return {
    resend() {
      if (cancelSend === undefined) send();
    },
    setEnvelope(next, waited) {
      envelope = {
        ...next,
        documents: { ...next.documents },
        media: { ...next.media },
      };
      sendLater(waited);
    },
    setEditClicks(on) {
      editClicks = on;
      if (announced && !mismatched) post({ type: 'preview:edit-clicks', on });
    },
    scrollTo(document, path, ask) {
      if (mismatched) return undefined;
      const requestId = ++scrollCounter;
      post({
        type: 'preview:scroll-to',
        requestId,
        document,
        path: [...path],
        ...ask,
      });
      return requestId;
    },
    highlight(document, path, tag, chosen) {
      marked = path && {
        type: 'preview:highlight',
        kind: 'editing',
        document,
        path: [...path],
        ...(tag === undefined
          ? {}
          : {
              tag,
              ...(options.hiddenWord && { hidden: options.hiddenWord() }),
            }),
        ...(chosen && { chosen }),
      };
      if (announced && !mismatched)
        post(marked ?? { type: 'preview:highlight', kind: 'none' });
    },
    showFields(document) {
      asked = document;
      if (announced && !mismatched) post({ type: 'preview:fields', document });
    },
    nameHover(document, path, name) {
      if (!announced || mismatched) return;
      if (
        marked?.kind === 'editing' &&
        marked.document === document &&
        sameFieldPath(marked.path, path)
      )
        return;
      post({
        type: 'preview:hover-name',
        document,
        path: [...path],
        name,
      });
    },
    moved(document, path, from) {
      moves.push({ document, path: [...path], from: [...from] });
    },
    handle(data) {
      if (!isPageMessage(data)) return undefined;
      if (data.type === 'preview:missing' || data.type === 'preview:failed') {
        currentPath = data.path;
        // No bridge is on this page: nothing is sent to it, and no earlier answer is current.
        announced = false;
        latest = undefined;
        return data.type === 'preview:missing'
          ? { kind: 'missing', path: data.path }
          : { kind: 'broken', path: data.path, message: data.message ?? '' };
      }
      if (data.type === 'preview:ready') {
        const mismatch = protocolMismatch(data);
        mismatched = mismatch !== null;
        currentPath = data.path;
        // The page (re)loaded: its answers to the old drafts are not current, and it gets the overlay again, so its
        // first render learns its documents.
        latest = undefined;
        if (mismatch !== null) {
          announced = false;
          const newer =
            typeof data.protocol === 'number' &&
            data.protocol > PROTOCOL_VERSION;
          return { kind: 'mismatch', path: data.path, newer };
        }
        announced = true;
        optionsDue = true;
        // A page that loads again has nothing that moved.
        moves = [];
        pageBundle = options.bundleId?.();
        // The bridge starts with edit clicks off at each page load: send the editor's state again after every ready.
        post({ type: 'preview:edit-clicks', on: editClicks });
        if (marked !== undefined) post(marked);
        if (asked !== undefined)
          post({ type: 'preview:fields', document: asked });
        sendLater();
        return { kind: 'ready', path: data.path };
      }
      if (data.type === 'preview:click') {
        return clickEventOf(data);
      }
      if (data.type === 'preview:hover') {
        return {
          kind: 'hover',
          document: data.document,
          path: [...data.path],
          ...(data.text === undefined ? {} : { text: data.text }),
          ...(data.target === undefined ? {} : { target: data.target }),
          ...(data.mark === undefined ? {} : { mark: data.mark }),
          ...(data.whole === undefined ? {} : { whole: data.whole }),
        };
      }
      if (data.type === 'preview:scroll-result') {
        return {
          kind: 'scroll-result',
          requestId: data.requestId,
          found: data.found === 'hidden' && data.size ? 'size' : data.found,
        };
      }
      if (data.type === 'preview:key') {
        const shortcut = shortcutOf(data);
        return shortcut && { kind: 'shortcut', shortcut };
      }
      if (data.type === 'preview:shown') {
        // Only a complete probe says that the page needs no options: a failed one leaves the record as it is.
        if (data.options !== undefined)
          remember(pageKey(data.path), data.options, data.draftId);
        else if (data.complete) probeOptions.delete(pageKey(data.path));
        return {
          kind: 'shown',
          path: data.path,
          documents: data.documents,
          complete: data.complete,
          ...(data.draftId === undefined ? {} : { draftId: data.draftId }),
        };
      }
      const current = isCurrent(data.draftId);
      if (data.type === 'preview:rendered') {
        return {
          kind: 'rendered',
          path: data.path,
          documents: data.documents.filter(
            (key): key is string => typeof key === 'string',
          ),
          collections: data.collections ?? [],
          limits: data.limits,
          placeholders: (data.placeholders ?? []).map((item) => item.src),
          renderMs: data.renderMs,
          ...(data.own !== undefined && isOwnRule(data.own.rule)
            ? { own: data.own }
            : {}),
          ...(data.named === undefined ? {} : { named: data.named }),
          current,
          ...(data.draftId === undefined ? {} : { draftId: data.draftId }),
        };
      }
      return {
        kind: 'failed',
        path: data.path,
        status: data.status,
        message: data.message,
        ...(data.errors === undefined ? {} : { errors: data.errors }),
        current,
      };
    },
  };
}
