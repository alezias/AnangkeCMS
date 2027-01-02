// The shell: the one place that decides what the editor shows. It polls GET /api/status
// and opens the frame only when the preview node is `ready` (waiting for ready avoids the 401 on the first load: the
// frame never asks for a page the node cannot serve). It asks for the preview URL just before it loads the frame (a token lives 60 s),
// reads the bridge's messages from the frame's own origin, and runs the 5 s check. The view is a signal; the
// components only render it. The DOM is passed in: `frameWindow` and `win` are the frame's window and the page's messages.
import { computed, type ReadonlySignal, signal } from '@preact/signals';
import {
  type MediaBody,
  type OverlayBody,
  type SiteBody,
  type StatusAnswerBody,
  samePage,
  withBase,
} from 'cms-contract';
import {
  type AddedItem,
  type ClickMessage,
  type EditorMessage,
  type FieldError,
  isImagePlaceholderLimit,
  type Limit,
  type OwnDocument,
  type Shortcut,
  type ShownMessage,
} from 'preview-protocol';
import {
  type ApiResult,
  type FetchLike,
  getOverlay,
  getPreviewUrl,
  getSite,
  type PublicUploadTarget,
  uploadMedia,
} from '../api/api.ts';
import { startStatusPolling } from '../api/status.ts';
import type { DraftStore } from '../model/draft-store.ts';
import type { FailedPages } from '../model/failed-pages.ts';
import {
  type ShownFields,
  sameFieldPath,
  shownFieldsOf,
  withoutNegativeClaims,
} from '../model/field-map.ts';
import type { PageHover } from '../model/hover-name.ts';
import { type ImageState, NO_IMAGE_STATE } from '../model/image-marks.ts';
import { mergeOverlay } from '../model/overlay.ts';
import {
  backPageOf,
  NO_HISTORY,
  type PageHistory,
  pageGoneFrom,
  pageShownIn,
  wentBackTo,
} from '../model/page-trail.ts';
import type { FieldPath } from '../model/paths.ts';
import type { PreviewCopies } from '../model/preview-copy.ts';
import { rowNameOf } from '../model/row-title.ts';
import { createAnswerWatch } from '../preview/answer-watch.ts';
import {
  createPreviewController,
  DRAFT_PAUSE_MS,
  type PreviewController,
  type PreviewEvent,
  type ScrollAsk,
  type ScrollOutcome,
} from '../preview/controller.ts';
import { isMarkedPage, RELOAD_PAUSE_MS } from '../preview/reload-pause.ts';
import { createRenderRetry, unanswered } from '../preview/render-retry.ts';
import type { Strings } from '../strings/strings.ts';
import { errorLineOf, renderFailureText } from './messages.ts';
import { nodeTextOf, type StatusView, statusViewOf } from './status-view.ts';

/** What the last render could not show, as the shell keeps it. */
interface RenderLimits {
  readonly placeholder: boolean;
  readonly markdownPlugins: boolean;
  readonly unshown: readonly string[] | undefined;
}

const NO_LIMITS: RenderLimits = {
  placeholder: false,
  markdownPlugins: false,
  unshown: undefined,
};

/** The documents a render names as drawn with their built text. */
function unshownTextOf(limits: readonly Limit[]): string[] | undefined {
  const keys = limits.flatMap((limit) =>
    limit.startsWith('mdx-unshown:')
      ? [limit.slice(limit.indexOf(':') + 1)]
      : [],
  );
  return keys.length === 0 ? undefined : keys;
}

/** A line of the status bar's message: a failure that stays until the page renders again or the address changes. */
interface ShellMessage {
  readonly level: 'error';
  readonly text: string;
}

/** Everything the components show. A new object replaces the old one on each change. */
export interface ShellView {
  /** True on an origin other than origins.cms: the shell shows its one message and nothing else. */
  readonly originOnly: boolean;
  /** The address the server named to open instead, when the refusal carried one. */
  readonly cmsOrigin?: string | undefined;
  /** The URL of the frame, or undefined until the node is ready and the URL is asked for. */
  readonly frameSrc: string | undefined;
  /** How many URL answers have been applied to the frame. Two of them can carry the same URL, and each one loads it. */
  readonly frameLoads: number;
  /** The bundle the preview node served when the last of those URLs was asked for. It changes when the site is built again,
   *  and not when the same page is loaded again. */
  readonly frameBuild?: string | undefined;
  /** Why the frame is not loaded (the node's state), or undefined when it is ready. */
  readonly frameText: string | undefined;
  /** True while the frame's page is on its way: the node is ready, starting or restarting, or the site is on its first build.
   *  False when the node failed or stopped, so the frame shows its line and no wait. */
  readonly frameWaits: boolean;
  /** True while the site has no build yet and its first build runs: the wait says so, and that it can take a few minutes. */
  readonly firstBuild: boolean;
  /** True after the frame's first load found no `preview:ready` within 5 s. */
  readonly unanswered: boolean;
  /** True from the start of a load of the frame's page (the first load, Reload preview, a page asked for) until the page is on
   *  screen, or a message or the cover says why it is not. The Reload preview button turns while it is true. */
  readonly loading: boolean;
  /** True from the click that may take the preview to another page until that page is on screen, the page stays, or an error
   *  says why. What the page on screen answered says nothing meanwhile. */
  readonly opening: boolean;
  /** The page the frame showed last, from its `preview:ready`. */
  readonly path: string | undefined;
  /** The pages the preview has shown, for the address above it and its back arrow. Absent before the first page. */
  readonly history?: PageHistory | undefined;
  /** The documents the last render of the page read, in the order it read them. */
  readonly documents: readonly string[];
  /** The documents the newest successful render of the page the frame is on read. Unlike `documents`, it starts empty when the
   *  frame moves to another page, so a page that has not rendered reads none. */
  readonly pageReads: readonly string[];
  /** The collections the last render of the page read whole, in the order it read them. */
  readonly collections: readonly string[];
  /** The page's own document, as its newest successful render named it. Undefined when the render named none, and once the
   *  frame moves to a page that has not rendered. */
  readonly pageOwn?: OwnDocument | undefined;
  /** The entries the newest successful render of the page read by name. Empty when it has not rendered. Undefined from a
   *  render that sent no names: the list then takes every entry as named, as it did before the names were sent. */
  readonly pageNamed?: readonly string[] | undefined;
  /** True after a render refused a draft (422): the frame shows the last valid version until a render succeeds. */
  readonly lastValid: boolean;
  /** The fields the last refused draft names. Empty once a render succeeds. */
  readonly draftErrors: readonly FieldError[];
  /** The status bar's text while the last render showed a placeholder for an empty or unresolved image, else undefined. */
  readonly placeholder: string | undefined;
  /** The status bar's text while the last render showed a Markdown body without the site's Markdown settings (a plugin
   *  failed, or the site's markdown config did not load), else undefined. */
  readonly markdownPlugins: string | undefined;
  /** The MDX documents whose text the last render drew as built, not as it is now. Absent when there is none. */
  readonly unshownText?: readonly string[] | undefined;
  /** True while the newest answer for the page being viewed is a 404: the changes remove the page. The frame still shows the
   *  last page it had, and the editor covers it. It is not a render failure, so Save is not refused for it. */
  readonly pageMissing: boolean;
  /** The first line of the error while the last render of the page in `path` failed. */
  readonly renderFailure?: string | undefined;
  /** True while the address in `path` shows no page: the preview node has no route for it. Absent until a load says so. */
  readonly noPage?: boolean;
  /** The path of the page whose newest render answered, from the frame's last load: the frame names it in `data-rendered`.
   *  Undefined from a load until that render, and while the frame shows a failed render or no page. */
  readonly renderedPath?: string | undefined;
  readonly status: StatusView | undefined;
  /** True from a save of this page that asked for a build, until a status read finds no build running. */
  readonly updating: boolean;
  readonly message: ShellMessage | undefined;
}

/** Whether the frame's page is on its way, and whether the site is on its first build, from a status read. The wait shows while the
 *  node is ready, starting or restarting, and during a first build; a node that failed or stopped keeps its own line. */
function waitOf(body: StatusAnswerBody): {
  readonly frameWaits: boolean;
  readonly firstBuild: boolean;
} {
  const node = body.node;
  // Without a served bundle the node is stopped while the first build runs. A failed build leaves the build state failed.
  const firstBuild =
    body.bundle === null &&
    node?.state === 'stopped' &&
    body.build?.state === 'building';
  const frameWaits =
    firstBuild ||
    node === undefined ||
    node.state === 'ready' ||
    node.state === 'starting' ||
    node.state === 'restarting';
  return { frameWaits, firstBuild };
}

/** The part of a window the shell posts to. */
interface PostTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** The part of a window the shell listens to: the page's messages. */
interface MessageSource {
  addEventListener(
    type: 'message',
    listener: (event: {
      readonly source: unknown;
      readonly origin: string;
      readonly data: unknown;
    }) => void,
  ): void;
  removeEventListener(
    type: 'message',
    listener: (event: {
      readonly source: unknown;
      readonly origin: string;
      readonly data: unknown;
    }) => void,
  ): void;
}

export interface ShellDeps {
  readonly fetchImpl: FetchLike;
  /** The texts of the language shown, read each time a text is made, so a change of language applies to the next one. */
  readonly strings: () => Strings;
  /** The time zone of the sync time. Undefined: the browser's. */
  readonly timeZone?: string;
  /** The frame's window, or undefined while there is no frame. */
  readonly frameWindow: () => PostTarget | undefined;
  readonly win: MessageSource;
  /** Runs `run` after `ms` and returns a function that cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** The drafts that go to the preview on top of the overlay. Undefined: none. */
  readonly drafts?: Pick<DraftStore, 'entries'>;
  /** Makes the copies of the drafts that the preview is sent. Undefined: the drafts go as they are. */
  readonly copies?: PreviewCopies;
  /** Called when a page other than the one the frame was on announces itself, so also when it then fails to render. The
   *  first page and a reload of the same page do not call it. `asked` is true when the editor asked for this page
   *  (`openPage`). */
  readonly pageChanged?: (asked: boolean) => void;
  /** Whether the preview is in Edit: after each ready the page gets `preview:edit-clicks { on }`. Defaults to true (Edit),
   *  so a click on the page opens its field; false (Browse) lets links in the preview navigate. */
  readonly clickToField?: boolean;
  /** Called when the user switches between Edit and Browse, so the editor can keep the choice. */
  readonly saveClickToField?: (on: boolean) => void;
  /** Called with each status answer's count of changed files and of overwritten documents, null when the server could not count them. */
  readonly changesetCounted?: (
    size: number | null,
    overwritten: number | null,
  ) => void;
  /** The site's `base`, once the schema answered: the preview's paths carry it. */
  readonly base?: () => string | undefined;
  /** Called with each answer of GET /api/site. */
  readonly siteRead?: (site: SiteBody) => void;
}

/** A move to another page that a click may lead to, while where to is still asked. */
export interface PageMove {
  /** `showPage` of the page that was found. */
  show(path: string): void;
  /** The page stays where it is. */
  stay(): void;
}

/** The drafts of a shell without any: no entry, so the overlay goes unchanged. */
const NO_DRAFTS: Pick<DraftStore, 'entries'> = {
  entries: () => new Map(),
};

export interface Shell {
  readonly view: ReadonlySignal<ShellView>;
  /** The newest answer of GET /api/status; undefined before the first one. */
  previewStatus(): StatusAnswerBody | undefined;
  /** The image state of the page the frame is on: its newest render's placeholders, or its render failure. */
  readonly imageState: ReadonlySignal<ImageState>;
  /** The fields the page's last probe located, per document: the form's Show in preview buttons and marks. */
  readonly shown: ReadonlySignal<ShownFields | undefined>;
  /** The field map the side panel splits the read documents by: the page's newest complete probe. A reload of the same
   *  page keeps it until the next complete probe; another page, a mismatch or an incomplete probe clears it. */
  readonly evidence: ReadonlySignal<ShownFields | undefined>;
  /** The last click in the preview, for click-to-field. Each click is a new object. */
  readonly click: ReadonlySignal<ClickMessage | undefined>;
  /** Runs `run` for each of the editor's shortcuts typed in the preview. Returns the function that stops it. */
  onShortcut(run: (shortcut: Shortcut) => void): () => void;
  /** The position in the draft's list of a position in the page's, which lacks the rows that are held back. */
  draftRow?(document: string, list: FieldPath, row: number): number;
  /** A list item was added at this path of the draft: the preview goes to it with the next drafts. */
  added?(document: string, path: FieldPath): void;
  /** Sets what names the field under the page's resting pointer, in Edit. Returns a function that removes it. */
  onHover(name: (hover: PageHover) => Promise<string | undefined>): () => void;
  /** Whether the preview is in Edit: its clicks report fields. In Browse the clicks are not reported and links navigate. */
  readonly clickToField: ReadonlySignal<boolean>;
  /** Switches the preview between Edit (true) and Browse (false) and tells the preview. */
  setClickToField(on: boolean): void;
  /** Writes every text the editor made for the status bar and the frame (the status parts, the last message, the image and
   *  Markdown notes, the frame's note) again in the language shown now. Text the server wrote inside them stays as it is. */
  relabel(): void;
  /** Shows a message of the editor in the status bar, written from the texts so that `relabel` can write it again. */
  report(
    level: ShellMessage['level'],
    text: (strings: Strings) => string,
  ): void;
  /** The documents Save refuses while the page's newest answer is a render failure. */
  readonly renderFailed: ReadonlySignal<readonly string[]>;
  /** The pages whose last render failed. A page leaves when it renders again or is found to be no page. */
  readonly failedPages: ReadonlySignal<FailedPages>;
  /** Asks the page to scroll to a field. Resolves with the page's answer, or `'no'` when the request cannot be sent. */
  scrollTo(
    document: string,
    path: readonly (string | number)[],
    ask?: ScrollAsk,
  ): Promise<ScrollOutcome>;
  /** Outlines the field being edited in the page, or with no path clears the outline. */
  highlight: PreviewController['highlight'];
  /** Asks the page what it answers for the fields of the open document: the form's icons and marks follow it. */
  showFields: PreviewController['showFields'];
  moved: PreviewController['moved'];
  /** The save's 422 names fields: they are marked on the form, as a refused draft's are. */
  saveRefused(errors: readonly FieldError[]): void;
  /** A Save was accepted for these documents: their refusal, if any, is gone. */
  saveAccepted(documents: readonly string[]): void;
  /** A Save was accepted and asked for a build: `updating` stays until a status read finds none running. */
  buildAsked(): void;
  /** A field of this document was edited: its Save refusal stands no longer, until it is saved again. */
  documentEdited(key: string): void;
  /** A draft of this document was discarded: its Save refusal, if any, goes with the edit it refused. */
  draftDiscarded(key: string): void;
  /** A document is gone (deleted, or new and discarded): its own pages are no longer known pages. `declared` is the address
   *  its permalink gives it, without the base. */
  documentGone(key: string, declared?: string): void;
  /** A document was opened from the page's side panel. A later render error refuses it, when it is dirty. */
  noteOpened(key: string): void;
  /** Uploads an image, and registers it with the preview before the caller writes its URL into a draft. An upload for a
   *  public image field (`forPublic`) is not registered: the draft names it by its path, which the preview asks for. */
  uploadImage(
    file: Blob,
    forPublic?: PublicUploadTarget,
  ): Promise<ApiResult<MediaBody>>;
  /** Registers an image of the site that the bundle does not hold, before the caller writes its path into a draft. */
  registerImage(ref: string, info: OverlayBody['media'][string]): void;
  /** Starts the reads and the listener. Returns the function that stops them. */
  start(): () => void;
  /** The frame's `load` event. */
  frameLoaded(): void;
  /** A draft changed: the new drafts go to the frame, on top of the overlay the shell last read. */
  draftsChanged(): void;
  refreshOverlay(): Promise<void>;
  /** Reads GET /api/site again. */
  readSite?(): Promise<void>;
  /** The Reload preview button: asks for a new URL and loads the frame again, when the node is ready. */
  reload(): void;
  /** Loads a path of the site in the frame, as a link click would: the page's own load resets what belongs to the old page. */
  openPage(path: string): void;
  /** Loads a path of the site as a move of the person's own, as a link of the page does: the open document closes unless
   *  it was opened from All site content. */
  followPage(path: string): void;
  /** The back arrow: `followPage` of the page shown before this one, when there is one. */
  back(): void;
  /** `openPage`, unless the frame is on that page, or already on its way to it: the newest page asked for is the one
   *  that loads. */
  showPage(path: string): void;
  /** A click that may move the preview, when the page it goes to is not known yet: the overlay is read now, beside the
   *  lookup, and `view.opening` holds until `show` or `stay`. */
  expectPage(): PageMove;
  /** How many times the calls above, the reload apart, set the frame on its way to a page. It goes up at once, while
   *  `view.path` waits for that page's load: who means to move the preview later reads here that another move won. */
  navigations(): number;
}

/** The real timer: `setTimeout`, cancelled with `clearTimeout`. */
export function scheduleTimeout(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
}

/** The key of the evidence: the bundle and the probe key. A page state under another bundle is another key. */
function evidenceKeyOf(bundleId: string | undefined, probeKey: string): string {
  return JSON.stringify([bundleId ?? null, probeKey]);
}

/** The probe key of a render: its path and its sorted reads. Renders with the same key probe the same page state. */
function probeKeyOf(path: string, reads: readonly string[]): string {
  return JSON.stringify([path, [...reads].sort()]);
}

/** The most renders that one change of a draft asks for beside its own, each with more of what the site refuses held back. */
const MOST_CORRECTIONS = 2;

/** How long the drafts rest before what is held back is sent once more as it is: another field may have put it right. */
const LIFT_PAUSE_MS = 1000;

/** The longest `view.opening` holds: a request that never ends does not keep the preview covered for good. */
export const OPENING_LIMIT_MS = 30_000;

/** How soon after the frame's `load` a second `ready` of the same load comes. A site with client navigation announces a
 *  load twice: as it starts, and once the page has loaded. */
export const REPEAT_READY_MS = 500;

/** A message with its field paths as the page has them: an element that is held back has no place there. */
function forPage(message: EditorMessage, copies: PreviewCopies): EditorMessage {
  if (!('path' in message)) return message;
  const { document } = message;
  const moved =
    message.type === 'preview:highlight' && message.kind === 'moved';
  const path = copies.toPage(document, message.path, moved);
  const from = moved ? copies.toPage(document, message.from) : [];
  if (path === undefined || from === undefined)
    return { type: 'preview:highlight', kind: 'none' };
  return {
    ...message,
    path: [...path],
    ...(moved && { from: [...from] }),
  };
}

/** An event with its field paths as the drafts have them. */
function ofDraft(event: PreviewEvent, copies: PreviewCopies): PreviewEvent {
  if (event.kind === 'shown')
    return {
      ...event,
      documents: Object.fromEntries(
        Object.entries(event.documents).map(([key, found]) => [
          key,
          Object.fromEntries(
            Object.entries(found).map(([name, paths]) => [
              name,
              Array.isArray(paths)
                ? paths.map((path) => copies.toDraft(key, path))
                : paths,
            ]),
          ) as typeof found,
        ]),
      ),
    };
  if (event.kind !== 'click' && event.kind !== 'hover') return event;
  const { document, path } = event;
  const moved =
    document !== undefined && path !== undefined
      ? { ...event, path: [...copies.toDraft(document, path)] }
      : event;
  if (moved.kind !== 'click' || !moved.near) return moved;
  const inDraft = (clues: NonNullable<ClickMessage['near']>) =>
    clues.map((one) =>
      'mark' in one
        ? one
        : { ...one, path: [...copies.toDraft(one.document, one.path)] },
    );
  return {
    ...moved,
    near: inDraft(moved.near),
    ...(moved.others && { others: moved.others.map(inDraft) }),
  };
}

export function createShell(deps: ShellDeps): Shell {
  const { fetchImpl, strings, timeZone, frameWindow, win, schedule, copies } =
    deps;
  const drafts = deps.drafts ?? NO_DRAFTS;
  const initial: ShellView = {
    originOnly: false,
    frameSrc: undefined,
    frameLoads: 0,
    frameText: strings().frameWaiting,
    frameWaits: true,
    firstBuild: false,
    unanswered: false,
    loading: false,
    opening: false,
    path: undefined,
    documents: [],
    pageReads: [],
    collections: [],
    pageNamed: [],
    lastValid: false,
    draftErrors: [],
    placeholder: undefined,
    markdownPlugins: undefined,
    pageMissing: false,
    status: undefined,
    updating: false,
    message: undefined,
  };
  const view = signal<ShellView>(initial);
  /** A save of this page asked for a build that no status read has yet found finished. */
  let rebuildAsked = false;
  /** Reads the status now, and drops the reads still in flight: set when the status poll starts. */
  let restartStatusReads: (() => void) | undefined;
  /** Set by the first page that announces itself: only a page after it can be another one. */
  let pageAnnounced = false;
  /** True when the URL the frame was last pointed at is one `openPage` asked for, until a page announces itself. */
  let askedForPage = false;
  /** The page last asked for, while `askedForPage` holds. */
  let askedPath = '';
  /** True when that page was asked for as a move of the person's own: it closes what a link of the page closes. */
  let askedAsLink = false;
  /** The page the editor asked for, not as a link, until that page itself answers or another is asked for. An answer of the
   *  page before, or the frame's load, can come first: the page still counts as asked when it does arrive. */
  let awaitedPage: string | undefined;

  /** Whether the editor asked for the page that answered. */
  function askedFor(address: string): boolean {
    const own = awaitedPage !== undefined && samePage(awaitedPage, address);
    if (own) awaitedPage = undefined;
    return own || (askedForPage && !askedAsLink);
  }
  /** The page the back arrow asked for, until the preview shows it. The list loses its later steps only then, so a page
   *  being left that announces itself again meanwhile adds none. */
  let goingBack: string | undefined;
  /** By document, the addresses the preview has said are its own page. */
  const ownPages = new Map<string, Set<string>>();
  /** The image state of the page the frame is on, from its newest answer. */
  const imageState = signal<ImageState>(NO_IMAGE_STATE);
  /** The fields the page's last probe located; undefined before the first answer of the current page. */
  const shown = signal<ShownFields | undefined>(undefined);
  /** The side panel's split basis: the newest complete probe of the page; see `Shell.evidence`. */
  const evidence = signal<ShownFields | undefined>(undefined);
  /** The key (bundle and probe key) of the answer that set `evidence` and `shown`. A current render or a bundle change with another key
   *  drops their negative claims, since no answer for the new key has come yet. Undefined when none is held. */
  let shownKey: string | undefined;
  /** The last click in the preview. */
  const click = signal<ClickMessage | undefined>(undefined);
  /** Whether the preview is in Edit. */
  const clickToField = signal(deps.clickToField ?? true);
  /** The answers each sent scroll request waits for. */
  const pendingScrolls = new Map<number, (found: ScrollOutcome) => void>();
  /** Resolves every pending scroll request, for a page that moved on without answering. */
  const settleScrolls = (found: ScrollOutcome): void => {
    for (const resolve of pendingScrolls.values()) resolve(found);
    pendingScrolls.clear();
  };
  /** The documents the page's newest render read, and the ones opened from its side panel: what its render failure refuses. */
  let readsOfPage: readonly string[] = [];
  const openedFromPage = new Set<string>();
  /** The newest current render of this page instance: its draft, its probe key and its reads. A probe answer is accepted
   *  for it, or for an earlier render with the same probe key. Undefined from a page load until its first current render. */
  let latestRender:
    | {
        readonly draftId: number | undefined;
        readonly key: string;
        readonly reads: readonly string[];
      }
    | undefined;
  /** The run of current renders that share the probe key of the newest current render: the ids of its drafted renders
   *  (first and last), and whether it has undrafted ones. Draft ids grow within a page, so an answer whose draft id lies in
   *  the run is for that key. Any render of another key ends the run. A page load, a bundle change and a mismatch end it. */
  let renderRun:
    | {
        readonly key: string;
        first: number | undefined;
        last: number | undefined;
        undrafted: boolean;
      }
    | undefined;
  /** The start of a run no current render has opened yet: the probe key and the draft id of the first non-current render
   *  of that key while no run was open. The bridge probes a key once, for the render its probe started with, so the run
   *  that a current render of this key opens starts from this draft. Any render of another key clears it. */
  let pendingStart:
    | { readonly key: string; readonly draftId: number }
    | undefined;
  /** The one probe answer held for the pending start: its draft id lies from the pending start on, and it came before a
   *  current render of that key opened the run. That render replays it through the normal acceptance. */
  let heldAnswer: Extract<PreviewEvent, { kind: 'shown' }> | undefined;
  const failedDocumentsOfPage = (): readonly string[] => [
    ...new Set([...readsOfPage, ...openedFromPage]),
  ];
  const renderFailed = computed(() =>
    imageState.value.kind === 'error' ? imageState.value.documents : [],
  );
  const failedPages = signal<FailedPages>(new Map());
  /** Records the page's failed render with what it had read, or with no reads drops the page. */
  function markPage(page: string, reads?: readonly string[]): void {
    const next = new Map(failedPages.peek());
    if (reads !== undefined) next.set(page, reads);
    else if (!next.delete(page)) return;
    failedPages.value = next;
  }
  const update = (patch: Partial<ShellView>): void => {
    view.value = { ...view.value, ...patch };
  };
  /** The field errors of the page's newest render that refused its draft (422). A clean render clears them. */
  let renderErrors: readonly FieldError[] = [];
  /** The field errors of each document a Save refused. They stay until that document is edited or saved again. */
  const saveErrors = new Map<string, readonly FieldError[]>();
  /** The field errors the form marks: the render's refusal and every Save refusal that stands. */
  const errorsShown = (): readonly FieldError[] => [
    ...renderErrors,
    ...[...saveErrors.values()].flat(),
  ];

  /** The origin the frame's messages come from: the one the preview URL named. */
  let previewOrigin: string | undefined;
  /** The page the frame is on or was asked for; a reload asks for it again. */
  let path = '/';
  /** True while the node is ready. The frame loads at the step to ready, and again after each one. */
  let nodeReady = false;
  /** The last status body, so the texts made from it can be written again in another language. */
  let lastStatus: StatusAnswerBody | undefined;
  /** The level of the last message and how to write it from the texts: its data (a path, a render time, the server's text)
   *  is held in the function, so `relabel` can write it again in another language. */
  let lastMessage:
    | {
        readonly level: ShellMessage['level'];
        readonly text: (strings: Strings) => string;
      }
    | undefined;
  /** What the newest successful render showed: an image placeholder, a Markdown body without the site's plugins. */
  let limits = NO_LIMITS;
  /** True once the frame was asked for a URL in this ready period, so a status read does not ask again. */
  let frameAsked = false;
  /** The bundle the node reported at the last ready status, and the one the frame was last loaded with. */
  let nodeBundleId: string | undefined;
  let frameBundleId: string | undefined;
  /** The newest openPreview request. An older answer must not apply after it or after the node stops being ready. */
  let previewSeq = 0;
  /** The openPreview request still waiting for its URL, with its page and the bundle it was made for. */
  let pendingPreview:
    | { readonly bundleId: string | undefined; readonly target: string }
    | undefined;
  /** True from the frame's navigation to its first `preview:ready` of that navigation. */
  let answered = false;
  /** True from a navigation to its `load` event: only that load starts the 5 s check. */
  let awaitingLoad = false;
  const shortcutListeners = new Set<(shortcut: Shortcut) => void>();
  let hoverNamer: Parameters<Shell['onHover']>[0] | undefined;
  /** The newest refreshOverlay request. An older answer must not install, even when it arrives after a newer one. */
  let overlaySeq = 0;
  /** The newest of those requests, to wait for it. */
  let newestRead: Promise<void> | undefined;
  /** The overlay the shell last read; the drafts go on top of it. Undefined until the first read. */
  let overlayBody: OverlayBody | undefined;
  /** The images uploaded in this session, by their staging URL, and the chosen ones the bundle does not hold, by their
   *  path from the site folder: the overlay's media map, which the preview reads. */
  const stagedMedia = new Map<string, OverlayBody['media'][string]>();
  /** False once the newest overlay read failed or was dropped for a new bundle: it then stands for no page load. */
  let overlayCurrent = false;
  /** The bundle the held overlay was read for. */
  let overlayBundle: string | undefined;
  /** The page of the load whose overlay read was started with it: its `preview:ready` needs no other read. */
  let loadRead: string | undefined;
  /** The page of the first `ready` of such a load, while the second one can still come, and from when the frame is known
   *  to have loaded. */
  let firstReady: { readonly path: string; loadedAt?: number } | undefined;
  /** The move to another page under way. `target` is undefined while the page it goes to is still asked. */
  let switching: { readonly target: string | undefined } | undefined;
  let cancelLimit: (() => void) | undefined;

  function startSwitch(target: string | undefined) {
    switching = { target };
    cancelLimit?.();
    cancelLimit = schedule(endSwitch, OPENING_LIMIT_MS);
    update({ opening: true });
    return switching;
  }

  /** Before the frame has loaded the page it was pointed at, an answer for another page than the one a switch goes to can
   *  be the page before it, still alive, or where the new page redirected. It ends nothing: the frame's `load` does. */
  let answeredElsewhere = false;

  function elsewhere(address: string): boolean {
    return (
      awaitingLoad &&
      pendingPreview === undefined &&
      switching?.target !== undefined &&
      !samePage(switching.target, address)
    );
  }

  /** An answer of the frame's page. One for another page is held until the load. */
  function answeredBy(address: string): { readonly early: boolean } {
    const early = elsewhere(address);
    answeredElsewhere = early;
    if (!early) {
      answered = true;
      watch.answered();
    }
    return { early };
  }

  /** The frame loaded, and only another page answered: that was where the new page redirected. */
  function arrivedElsewhere(): void {
    answeredElsewhere = false;
    answered = true;
    askedForPage = false;
    loadRead = undefined;
    void refreshOverlay();
    endSwitch();
    update({ loading: false });
  }

  function endSwitch(): void {
    if (switching === undefined) return;
    switching = undefined;
    cancelLimit?.();
    update({ opening: false });
  }

  const watch = createAnswerWatch({
    schedule,
    onUnanswered: () => {
      endSwitch();
      update({ unanswered: true, loading: false });
    },
  });

  /** The pages the site marks to reload, read from GET /api/site. Empty until that read answers (or when it fails). */
  let reloadPaths: readonly string[] = [];

  /** How many times in a row the copies of the same drafts were corrected after a refusal. */
  let corrections = 0;
  /** True from a change that left something held back until it is lifted. */
  let liftDue = false;
  let cancelLift: (() => void) | undefined;

  /** The add the preview is still to go to, and the first draft that carried it to the page. Adds are numbered so that
   *  the page goes to each one once. */
  let goal:
    | { document: string; at: FieldPath; draftId?: number | undefined }
    | undefined;
  let adds = 0;
  /** What the page is to show for the rows added since the last save. */
  function addedItems(made: PreviewCopies): AddedItem[] {
    const texts = strings();
    const items = made.added().map((row): AddedItem => {
      const { document, path, missing, out, plain } = row;
      const goes =
        goal?.document === document && sameFieldPath(goal.at, row.at);
      let tag: string | undefined;
      let mark: AddedItem['mark'];
      if (out) {
        const { item, value, position, count } = row;
        const name = rowNameOf(item, value, position, count, texts.itemTitle);
        tag = texts.newLine(name, missing);
        mark = 'line';
      } else if (!plain) {
        // Tinted until the save; the tag only while something is to fill in.
        mark = 'open';
        if (missing) tag = texts.newTag(texts.toFillIn(missing));
      }
      return {
        document,
        path: path as AddedItem['path'],
        tag,
        mark,
        go: goes ? adds : undefined,
      };
    });
    return items.filter((item) => item.mark || item.go);
  }

  const controller = createPreviewController({
    post(message) {
      const target = frameWindow();
      if (message.type === 'preview:draft') {
        copies?.posted();
        // Only the pending add has the newest number: one built into a draft before it does not count.
        if (goal && message.added?.some((item) => item.go === adds))
          goal.draftId ??= message.draftId;
      }
      if (target !== undefined && previewOrigin !== undefined)
        target.postMessage(
          copies === undefined ? message : forPage(message, copies),
          previewOrigin,
        );
    },
    schedule,
    // A page marked to reload gets a longer pause before the draft is sent, so typing ends in one reload.
    pauseMs: (path) =>
      isMarkedPage(path, reloadPaths, deps.base?.())
        ? RELOAD_PAUSE_MS
        : DRAFT_PAUSE_MS,
    editClicks: deps.clickToField ?? true,
    bundleId: () => frameBundleId,
    hiddenWord: () => strings().hiddenWord,
  });

  /** A render the node did not answer waits here while its draft is sent again. */
  const retry = createRenderRetry({
    schedule,
    resend: () => controller.resend(),
  });

  /** Drops the negative claims of the evidence the shell holds: the split basis, and the marks that say a field is not shown
   *  or used in metadata. The body locators stay, since "Show in preview" uses them and its answer comes from the bridge. */
  function forgetNegativeClaims(): void {
    evidence.value = undefined;
    const held = shown.peek();
    if (held !== undefined) shown.value = withoutNegativeClaims(held);
    shownKey = undefined;
  }

  /** Follows the run of renders that share one probe key. A render of another key, current or not, ends the run. A current
   *  render of the run's key extends it, or starts a run if none is open. A non-current render of the run's key extends it
   *  too: its probe key is the run's, and a render of another key would have ended the run first, so every draft id in the
   *  run has this key. A current render without a draft id marks the run undrafted. A non-current render with no run open
   *  sets the pending start, and the run a current render of its key opens starts from it. */
  function observeRender(
    current: boolean,
    draftId: number | undefined,
    key: string,
  ): void {
    if (renderRun !== undefined && renderRun.key !== key) renderRun = undefined;
    if (pendingStart !== undefined && pendingStart.key !== key) forgetPending();
    if (renderRun === undefined) {
      if (!current) {
        if (pendingStart === undefined && draftId !== undefined)
          pendingStart = { key, draftId };
        return;
      }
      const start = pendingStart?.draftId;
      pendingStart = undefined;
      renderRun = { key, first: start, last: start, undrafted: false };
    }
    if (draftId === undefined) {
      if (current) renderRun.undrafted = true;
      return;
    }
    if (renderRun.first === undefined || renderRun.last === undefined) {
      renderRun.first = draftId;
      renderRun.last = draftId;
      return;
    }
    renderRun.last = Math.max(renderRun.last, draftId);
  }

  /** Whether a probe answer may replace the evidence: it is for this page and bundle, and its documents are among the
   *  newest current render's reads. Its draft is that render's own, or lies in the run of its probe key. An answer with no
   *  draft id is accepted only while the run is undrafted. The bridge builds an answer for the render its probe started
   *  with, so an answer for a superseded draft carries that draft's id. */
  function answersLatestRender(
    answer: Pick<ShownMessage, 'path' | 'documents' | 'draftId'>,
  ): boolean {
    const render = latestRender;
    if (
      render === undefined ||
      answer.path !== path ||
      frameBundleId !== nodeBundleId
    )
      return false;
    const run = renderRun;
    const inRun =
      run !== undefined &&
      run.key === render.key &&
      (answer.draftId === undefined
        ? run.undrafted
        : run.first !== undefined &&
          run.last !== undefined &&
          answer.draftId >= run.first &&
          answer.draftId <= run.last);
    const newest =
      answer.draftId !== undefined && answer.draftId === render.draftId;
    if (!inRun && !newest) return false;
    const reads = new Set(render.reads);
    return Object.keys(answer.documents).every((key) => reads.has(key));
  }

  /** Clears the pending start and the answer held for it. */
  function forgetPending(): void {
    pendingStart = undefined;
    heldAnswer = undefined;
  }

  /** Installs a probe answer when it answers the newest current render. Otherwise it is held when it may be the answer of
   *  the pending start's run, which no current render has opened yet; any other answer is dropped. */
  function acceptShown(event: Extract<PreviewEvent, { kind: 'shown' }>): void {
    const render = latestRender;
    if (render === undefined || !answersLatestRender(event)) {
      if (
        pendingStart !== undefined &&
        event.draftId !== undefined &&
        event.draftId >= pendingStart.draftId
      )
        heldAnswer = event;
      return;
    }
    // These are the positions of the draft that carried the add, or of a later one: the page has gone there.
    if ((event.draftId ?? 0) >= (goal?.draftId ?? Number.POSITIVE_INFINITY))
      goal = undefined;
    const next = shownFieldsOf(event.path, event.documents, event.complete);
    shown.value = next;
    evidence.value = event.complete ? next : undefined;
    shownKey = evidenceKeyOf(nodeBundleId, render.key);
  }

  /** Puts a bridge event on the view. A `superseded` render (409) is not shown: a newer render took its place. */
  function react(event: PreviewEvent): void {
    switch (event.kind) {
      case 'ready': {
        retry.settled();
        const { early } = answeredBy(event.path);
        // A page load is a new bridge: nothing it sends can answer a render it has not made yet.
        latestRender = undefined;
        renderRun = undefined;
        forgetPending();
        // A new page load clears the probe's field map until its next probe answers, and ends waits of a page that moved on.
        shown.value = undefined;
        settleScrolls('no');
        // A ready for the page the frame is on keeps its render failure and documents until its new answer arrives;
        // a ready for another page starts it fresh.
        const otherPage = event.path !== path;
        const asked = askedFor(event.path);
        if (otherPage && pageAnnounced) deps.pageChanged?.(asked);
        pageAnnounced = true;
        if (!early) askedForPage = false;
        if (otherPage) {
          readsOfPage = [];
          openedFromPage.clear();
          imageState.value = NO_IMAGE_STATE;
          evidence.value = undefined;
          shownKey = undefined;
        }
        // The page the user navigated to inside the frame: a reload asks for this one.
        path = event.path;
        if (!early) {
          // A load the editor asked for had its overlay read started with it, which also serves its second `ready`. Any other
          // load (a link of the page, a reload of its own), a redirect, or a read that failed or went with its bundle is
          // read again. While a newer page is on its way, that page's read serves.
          const repeated =
            firstReady?.path === event.path &&
            (firstReady.loadedAt === undefined ||
              performance.now() - firstReady.loadedAt < REPEAT_READY_MS);
          const read =
            overlayCurrent &&
            (repeated ||
              (loadRead !== undefined &&
                (pendingPreview !== undefined ||
                  samePage(loadRead, event.path))));
          firstReady =
            read && !repeated && pendingPreview === undefined
              ? {
                  path: event.path,
                  ...(awaitingLoad ? {} : { loadedAt: performance.now() }),
                }
              : undefined;
          if (pendingPreview === undefined) loadRead = undefined;
          if (!read) void refreshOverlay();
          // The page that was opening is here, unless a newer one is asked for. A page that only loads again is not it.
          if (
            pendingPreview === undefined &&
            (switching?.target !== undefined || otherPage)
          )
            endSwitch();
        }
        // A page the changes removed stays removed across a load of the same page, until its next answer; another page is
        // not the one that was removed. A load of a page that is failing leaves the bar's message: the render's answer
        // says whether it still fails.
        const stillFailing =
          !otherPage && view.peek().renderFailure !== undefined;
        let history = view.peek().history ?? NO_HISTORY;
        if (goingBack !== undefined && samePage(goingBack, event.path)) {
          history = wentBackTo(history, goingBack);
          goingBack = undefined;
        } else if (
          goingBack !== undefined &&
          otherPage &&
          !stepsAfter(history, goingBack).some((step) =>
            samePage(step, event.path),
          )
        ) {
          // It led elsewhere, or another move won. A step on the way back, or the page being left, can still arrive.
          goingBack = undefined;
        }
        update({
          path: event.path,
          history: pageShownIn(history, event.path),
          noPage: false,
          unanswered: false,
          ...(early ? {} : { loading: false }),
          renderedPath: undefined,
          ...(otherPage
            ? {
                pageMissing: false,
                pageReads: [],
                // Without names, the list keeps the entries it has until the render of this page answers.
                pageNamed: undefined,
                pageOwn: undefined,
                renderFailure: undefined,
              }
            : {}),
          ...(stillFailing ? {} : { message: undefined }),
        });
        return;
      }
      case 'missing':
        showNoPage(event.path);
        return;
      case 'broken':
        showBrokenPage(event.path, event.message);
        return;
      case 'mismatch': {
        const { early } = answeredBy(event.path);
        retry.settled();
        shown.value = undefined;
        evidence.value = undefined;
        shownKey = undefined;
        latestRender = undefined;
        renderRun = undefined;
        forgetPending();
        settleScrolls('no');
        if (!early && pendingPreview === undefined) {
          loadRead = undefined;
          endSwitch();
        }
        update({
          pageMissing: false,
          noPage: false,
          ...(early ? {} : { loading: false }),
          message: messageOf('error', (texts) =>
            event.newer ? texts.previewMismatch : texts.previewOutdated,
          ),
        });
        return;
      }
      case 'shown':
        acceptShown(event);
        return;
      case 'click': {
        // A click that was sent before the switch to Browse is dropped: Browse reports no clicks.
        if (!clickToField.peek()) return;
        const { kind: _, ...clicked } = event;
        click.value = { type: 'preview:click', ...clicked };
        return;
      }
      case 'shortcut':
        for (const run of shortcutListeners) run(event.shortcut);
        return;
      case 'hover': {
        // Nothing but the answer changes: no document opens.
        if (!clickToField.peek()) return;
        void hoverNamer?.(event).then((name) => {
          // Edit can have ended while the document was read.
          if (name !== undefined && clickToField.peek())
            controller.nameHover(event.document, event.path, name);
        });
        return;
      }
      case 'scroll-result': {
        const resolve = pendingScrolls.get(event.requestId);
        if (resolve === undefined) return;
        pendingScrolls.delete(event.requestId);
        resolve(event.found);
        return;
      }
      case 'rendered': {
        // Only the newest draft's answer is the preview's state. An older one changes nothing: not the documents, the
        // collections, nor the render that probe answers are checked against.
        const key = probeKeyOf(event.path, event.documents);
        if (!event.current) {
          observeRender(false, event.draftId, key);
          return;
        }
        retry.settled();
        const placeholders = event.limits.some(isImagePlaceholderLimit);
        const nextImage: ImageState = placeholders
          ? {
              kind: 'placeholder',
              documents: event.documents,
              srcs: event.placeholders,
            }
          : NO_IMAGE_STATE;
        readsOfPage = event.documents;
        if (event.own !== undefined) {
          const { document } = event.own;
          ownPages.set(
            document,
            (ownPages.get(document) ?? new Set()).add(event.path),
          );
        }
        if (
          shownKey !== undefined &&
          shownKey !== evidenceKeyOf(nodeBundleId, key)
        )
          forgetNegativeClaims();
        observeRender(true, event.draftId, key);
        latestRender = { draftId: event.draftId, key, reads: event.documents };
        copies?.accepted(event.documents);
        renderErrors = copies?.marks() ?? [];
        markPage(event.path);
        imageState.value = nextImage;
        limits = {
          placeholder: placeholders,
          markdownPlugins: event.limits.includes('markdown-plugins'),
          unshown: unshownTextOf(event.limits),
        };
        update({
          documents: event.documents,
          pageReads: event.documents,
          collections: event.collections,
          pageOwn: event.own,
          pageNamed: event.named,
          pageMissing: false,
          lastValid: false,
          renderFailure: undefined,
          draftErrors: errorsShown(),
          ...limitTextsOf(strings()),
          message: undefined,
          renderedPath: event.path,
        });
        // A render that opened the run from the pending start replays the answer held for it.
        liftLater();
        const held = heldAnswer;
        heldAnswer = undefined;
        if (held !== undefined) acceptShown(held);
        return;
      }
      case 'failed':
        if (event.status === 409 || !event.current) return;
        // No answer from the node, as while it is restarted: the draft is sent again before anything is shown.
        if (unanswered(event.status, event.message)) {
          retry.failed(() => failed(event));
          return;
        }
        retry.settled();
        if (event.status === 422 && copies !== undefined) {
          const { again, errors } = copies.refused(event.errors ?? []);
          if (again && corrections < MOST_CORRECTIONS) {
            sendCopies(corrections + 1);
            return;
          }
          failed({ ...event, errors });
          return;
        }
        failed(event);
    }
  }

  /** A failed render that nothing corrects: what was lifted is held back again, else the failure is shown. */
  function failed(event: Extract<PreviewEvent, { kind: 'failed' }>): void {
    if (copies?.restore()) {
      sendCopies(MOST_CORRECTIONS);
      return;
    }
    showFailure(event);
    liftLater();
  }

  /** Lifts what is held back once the drafts have rested, one time for each change. */
  function liftLater(): void {
    if (!liftDue) return;
    cancelLift?.();
    cancelLift = schedule(() => {
      liftDue = false;
      copies?.lift();
      sendCopies(0);
    }, LIFT_PAUSE_MS);
  }

  /** The frame is on a page with no bridge: nothing it sent before can be answered now. */
  function frameAnswered(address: string): void {
    retry.settled();
    const { early } = answeredBy(address);
    latestRender = undefined;
    renderRun = undefined;
    forgetPending();
    shown.value = undefined;
    settleScrolls('no');
    if (early) return;
    if (pendingPreview === undefined) {
      loadRead = undefined;
      endSwitch();
    }
    update({ loading: false });
  }

  /** Takes the view to a page with no bridge: it holds nothing of the page before it. */
  function leavePage(address: string): void {
    const otherPage = address !== path;
    const asked = askedFor(address);
    // The page asked for is still to come after an answer that was held.
    if (!elsewhere(address)) askedForPage = false;
    if (otherPage && pageAnnounced) deps.pageChanged?.(asked);
    pageAnnounced = true;
    readsOfPage = [];
    openedFromPage.clear();
    imageState.value = NO_IMAGE_STATE;
    evidence.value = undefined;
    shownKey = undefined;
    renderErrors = [];
    limits = NO_LIMITS;
    path = address;
    update({
      path: address,
      unanswered: false,
      renderedPath: undefined,
      pageMissing: false,
      lastValid: false,
      documents: [],
      pageReads: [],
      collections: [],
      pageNamed: [],
      pageOwn: undefined,
      draftErrors: errorsShown(),
      ...limitTextsOf(strings()),
    });
  }

  /** The frame is on an address that shows no page. */
  function showNoPage(address: string): void {
    frameAnswered(address);
    // A page to go back to that is no longer one is not waited for.
    if (goingBack !== undefined && samePage(goingBack, address))
      goingBack = undefined;
    const { history } = view.peek();
    if (history !== undefined)
      update({ history: pageGoneFrom(history, address) });
    // A page the changes removed, loaded again after the site was built without it, stays as it is shown.
    if (address === path && view.peek().pageMissing) {
      askedFor(address);
      if (!elsewhere(address)) askedForPage = false;
      return;
    }
    leavePage(address);
    markPage(address);
    update({
      noPage: true,
      renderFailure: undefined,
      message: undefined,
    });
  }

  /** The page threw while it was loaded: it is said as a failed render. What it reads is not known. */
  function showBrokenPage(address: string, error: string): void {
    frameAnswered(address);
    leavePage(address);
    markPage(address, []);
    const line = errorLineOf(error);
    update({
      noPage: false,
      renderFailure: line,
      message: messageOf('error', (texts) =>
        line === ''
          ? texts.renderWarning(address)
          : texts.renderFailed(address, line),
      ),
    });
  }

  /** Puts a failed render on the view. */
  function showFailure(event: Extract<PreviewEvent, { kind: 'failed' }>): void {
    // A page that has not rendered since the address changed still lists the entries of the page before it.
    const listed =
      view.peek().pageReads.length === 0
        ? {
            documents: [],
            collections: [],
            pageNamed: [],
            pageOwn: undefined,
          }
        : {};
    if (event.status === 404) {
      // The changes remove the page being viewed: that is the page's own state, not a failed render, so Save is not
      // refused for it. The editor covers the frame, which keeps the last page it showed.
      imageState.value = NO_IMAGE_STATE;
      renderErrors = [];
      markPage(event.path);
      update({
        ...listed,
        renderFailure: undefined,
        pageMissing: true,
        lastValid: false,
        loading: false,
        draftErrors: errorsShown(),
        renderedPath: undefined,
        message: undefined,
      });
      return;
    }
    // A render failure (not a refused draft, 422) refuses the page's documents until its newest answer renders.
    imageState.value =
      event.status === 422
        ? NO_IMAGE_STATE
        : { kind: 'error', documents: failedDocumentsOfPage(), srcs: [] };
    if (event.status === 422) renderErrors = event.errors ?? [];
    // A node that did not answer says nothing of the page. What a page that never rendered reads is not known.
    const broken =
      event.status !== 422 && !unanswered(event.status, event.message);
    if (broken)
      markPage(
        event.path,
        readsOfPage.length === 0
          ? []
          : [
              ...new Set([
                ...failedDocumentsOfPage(),
                ...view.peek().collections,
              ]),
            ],
      );
    update({
      ...listed,
      ...(broken ? { renderFailure: errorLineOf(event.message) } : {}),
      pageMissing: false,
      loading: false,
      // A refused draft: the frame keeps the last valid version, and the form marks the fields it names.
      ...(event.status === 422
        ? { lastValid: true, draftErrors: errorsShown() }
        : {}),
      renderedPath: undefined,
      message: messageOf('error', (texts) =>
        renderFailureText(texts, event.path, event.status, event.message),
      ),
    });
  }

  function onMessage(event: {
    readonly source: unknown;
    readonly origin: string;
    readonly data: unknown;
  }): void {
    const target = frameWindow();
    if (
      previewOrigin === undefined ||
      target === undefined ||
      event.source !== target ||
      event.origin !== previewOrigin
    )
      return;
    const found = controller.handle(event.data);
    if (found !== undefined)
      react(copies === undefined ? found : ofDraft(found, copies));
  }

  /** Sends the overlay the shell last read, with the drafts and the uploads on top, to the controller. Nothing is sent before a read. */
  function sendDrafts(): void {
    copies?.restore();
    liftDue = false;
    sendCopies(0, true);
  }

  /** Sends the copies of the drafts, corrected this many times in a row. `changed`: for a change, not for an answer. */
  function sendCopies(corrected: number, changed = false): void {
    cancelLift?.();
    corrections = corrected;
    const overlay = overlayBody;
    if (overlay === undefined) return;
    // The form is drawn again before the copies are made: the pause counts from here.
    const began = performance.now();
    const send = (entries: Parameters<typeof mergeOverlay>[1]): void => {
      const added = copies ? addedItems(copies) : [];
      controller.setEnvelope(
        {
          ...mergeOverlay(overlay, entries, Object.fromEntries(stagedMedia)),
          added,
        },
        performance.now() - began,
      );
    };
    if (copies === undefined) send(drafts.entries());
    else
      void copies.make(drafts.entries()).then((entries) => {
        if (changed) liftDue = copies.holding();
        if (entries !== undefined) send(entries);
      });
  }

  /** Uploads an image (`POST /api/media`). The staged image is registered with the preview here, before the caller writes its URL
   *  into a draft: the preview resolves a draft's image from the overlay's media map, so the draft's preview shows it. */
  async function uploadImage(
    file: Blob,
    forPublic?: PublicUploadTarget,
  ): Promise<ApiResult<MediaBody>> {
    const answer = await uploadMedia(fetchImpl, file, forPublic);
    if (answer.ok && forPublic === undefined) {
      const { url, width, height, format } = answer.body;
      stagedMedia.set(url, { url, width, height, format });
    }
    return answer;
  }

  /** A message for the view, kept as its writer too, so `relabel` can write it again in another language. */
  function messageOf(
    level: ShellMessage['level'],
    text: (texts: Strings) => string,
  ): ShellMessage {
    lastMessage = { level, text };
    return { level, text: text(strings()) };
  }

  /** The status bar's notes about what the newest successful render showed, in the given texts. */
  function limitTextsOf(
    texts: Strings,
  ): Pick<ShellView, 'placeholder' | 'markdownPlugins' | 'unshownText'> {
    return {
      unshownText: limits.unshown,
      placeholder: limits.placeholder ? texts.imagePlaceholder : undefined,
      markdownPlugins: limits.markdownPlugins
        ? texts.markdownPlugins
        : undefined,
    };
  }

  /** Fetches the overlay and hands it to the controller, which sends it to the frame. A failure shows its message.
   *  An answer whose request is no longer the newest changes nothing, so a newer read's overlay is never replaced. */
  function refreshOverlay(): Promise<void> {
    newestRead = readOverlay();
    return newestRead;
  }

  async function readOverlay(): Promise<void> {
    const seq = ++overlaySeq;
    overlayCurrent = true;
    const bundleId = nodeBundleId;
    const overlay = await getOverlay(fetchImpl);
    if (seq !== overlaySeq) return;
    if (overlay.ok) {
      overlayBody = overlay.body;
      overlayBundle = bundleId;
      sendDrafts();
    } else {
      overlayCurrent = false;
      // Signed out has its own line above Save and Publish.
      if (overlay.failure.code !== 'signed-out')
        update({
          message: messageOf('error', (texts) =>
            overlay.failure.kind === 'network'
              ? texts.requestFailed
              : texts.requestAnswerFailed(overlay.failure.text),
          ),
        });
    }
  }

  /** Reads the site: the pages it marks to reload (a failed read leaves none, so every page uses the short pause), and
   *  what `siteRead` takes from it. */
  async function readSite(): Promise<void> {
    const site = await getSite(fetchImpl);
    if (!site.ok) return;
    reloadPaths = site.body.reloadPaths;
    deps.siteRead?.(site.body);
  }

  /** Asks for the overlay and a fresh URL side by side, then points the frame at it. The page waits for the overlay only
   *  when none is held for this bundle: its first draft would lack the saved changes. `reading` is false when the read
   *  was started with the click. A refusal for another origin shows its one message.
   *  A request still waiting when another starts, or when the status leaves its bundle, returns 'stale' and changes nothing. */
  async function openPreview(
    target: string = path,
    asked = false,
    asLink = false,
    reading = true,
  ): Promise<'applied' | 'failed' | 'stale'> {
    // The turn starts here, before any read, so that a press shows it at once.
    update({ loading: true });
    const seq = ++previewSeq;
    const request = { bundleId: nodeBundleId, target };
    pendingPreview = request;
    // A page already on its way elsewhere makes this one a move too, also back to the page on screen.
    if (
      pageAnnounced &&
      (!samePage(target, path) || switching?.target !== undefined)
    )
      startSwitch(target);
    if (reading || !overlayCurrent) void refreshOverlay();
    loadRead = target;
    if (overlayBody === undefined || overlayBundle !== nodeBundleId) {
      // The newest read, also one that started with the click or took its place meanwhile.
      let read: Promise<void> | undefined;
      do {
        read = newestRead;
        await read;
      } while (read !== newestRead);
      if (seq !== previewSeq) return 'stale';
    }
    const answer = await getPreviewUrl(fetchImpl, target);
    if (seq !== previewSeq) return 'stale';
    pendingPreview = undefined;
    if (request.bundleId !== nodeBundleId) return 'stale';
    if (!answer.ok) {
      if (answer.failure.code === 'cross-origin') {
        update({
          originOnly: true,
          cmsOrigin: answer.failure.body.cmsOrigin,
          frameSrc: undefined,
          frameText: undefined,
          loading: false,
        });
        endSwitch();
        return 'applied';
      }
      update({
        ...(answer.failure.code !== 'signed-out' && {
          message: messageOf('error', (texts) =>
            answer.failure.kind === 'network'
              ? texts.requestFailed
              : texts.requestAnswerFailed(answer.failure.text),
          ),
        }),
        loading: false,
      });
      loadRead = undefined;
      endSwitch();
      return 'failed';
    }
    previewOrigin = answer.body.origin;
    answered = false;
    awaitingLoad = true;
    firstReady = undefined;
    answeredElsewhere = false;
    watch.answered();
    askedForPage = asked;
    askedAsLink = asLink;
    askedPath = target;
    awaitedPage = asked && !asLink ? target : undefined;
    frameBundleId = request.bundleId;
    update({
      unanswered: false,
      frameSrc: answer.body.url,
      frameLoads: view.value.frameLoads + 1,
      frameBuild: request.bundleId,
    });
    return 'applied';
  }

  function onStatusBody(body: StatusAnswerBody): void {
    if (view.value.originOnly) return;
    const node = body.node;
    nodeReady = node?.state === 'ready';
    const previousBundleId = nodeBundleId;
    nodeBundleId = nodeReady ? (node?.bundleId ?? undefined) : undefined;
    // A new bundle is a new bridge: the renders and answers of the old one no longer apply.
    if (nodeBundleId !== previousBundleId) {
      renderRun = undefined;
      forgetPending();
      latestRender = undefined;
      forgetNegativeClaims();
      // An overlay read that started for the old bundle must not install after the change, even when no new read follows.
      overlaySeq += 1;
      overlayCurrent = false;
    }
    // Only a read that started after the save reaches here (status.ts restart). The server starts a save's build before it
    // answers the save, so such a read that finds no build running means none runs: the notice ends.
    if (body.build?.state !== 'building') rebuildAsked = false;
    lastStatus = body;
    deps.changesetCounted?.(
      body.changesetSize ?? null,
      body.overwrittenSize ?? null,
    );
    const wait = waitOf(body);
    update({
      status: statusViewOf(body, strings(), timeZone),
      updating: rebuildAsked,
      frameText: nodeReady ? undefined : nodeTextOf(strings(), node),
      frameWaits: wait.frameWaits,
      firstBuild: wait.firstBuild,
    });
    if (!nodeReady) {
      frameAsked = false;
      frameBundleId = undefined;
      pendingPreview = undefined;
      previewSeq += 1;
      loadRead = undefined;
      endSwitch();
      update({ loading: false });
      return;
    }
    // A new bundle reloads the frame even when no read saw the node leave ready: the bridge reads its config once at
    // startup, so a new bundle must reach it through a fresh page and a fresh bridge.
    if (
      frameAsked &&
      frameBundleId !== undefined &&
      nodeBundleId !== undefined &&
      frameBundleId !== nodeBundleId
    ) {
      frameAsked = false;
      frameBundleId = undefined;
    }
    // A URL request made for another bundle is stale: drop it and ask for the current bundle.
    if (
      pendingPreview !== undefined &&
      pendingPreview.bundleId !== nodeBundleId
    ) {
      previewSeq += 1;
      pendingPreview = undefined;
      frameAsked = false;
    }
    if (frameAsked) return;
    frameAsked = true;
    void openPreview().then((result) => {
      if (result === 'failed') frameAsked = false;
    });
  }

  /** The pages listed after the one being gone back to. */
  const stepsAfter = (history: PageHistory, target: string) =>
    history.trail.slice(wentBackTo(history, target).trail.length);

  /** The page the frame is on, or the one it is on its way to. */
  const heading = (): string =>
    pendingPreview?.target ?? (askedForPage ? askedPath : path);
  let navigations = 0;

  function showPage(target: string, reading = true): void {
    if (!nodeReady || view.value.originOnly || samePage(heading(), target))
      return;
    goingBack = undefined;
    navigations++;
    void openPreview(target, true, false, reading);
  }

  function expectPage(): PageMove {
    // A page already on its way keeps its own wait.
    if (
      !nodeReady ||
      view.value.originOnly ||
      !pageAnnounced ||
      switching?.target !== undefined
    )
      return { show: (target) => showPage(target), stay: () => undefined };
    const move = startSwitch(undefined);
    void refreshOverlay();
    return {
      // A move that another one replaced reads for itself.
      show: (target) => showPage(target, switching !== move),
      stay: () => {
        if (switching === move) endSwitch();
      },
    };
  }

  function followPage(target: string): void {
    if (!nodeReady || view.value.originOnly) return;
    goingBack = undefined;
    navigations++;
    void openPreview(target, true, true);
  }

  return {
    view,
    previewStatus: () => lastStatus,
    imageState,
    shown,
    evidence,
    click,
    clickToField,
    renderFailed,
    failedPages,
    relabel() {
      if (view.peek().originOnly) return;
      const texts = strings();
      update({
        ...limitTextsOf(texts),
        // A message that was cleared stays cleared: only the one on screen is written again.
        ...(lastMessage === undefined || view.peek().message === undefined
          ? {}
          : {
              message: {
                level: lastMessage.level,
                text: lastMessage.text(texts),
              },
            }),
        ...(lastStatus === undefined
          ? { frameText: texts.frameWaiting }
          : {
              status: statusViewOf(lastStatus, texts, timeZone),
              frameText: nodeReady
                ? undefined
                : nodeTextOf(texts, lastStatus.node),
            }),
      });
      // The tags in the page have words of their own.
      if (copies) sendDrafts();
    },
    report(level, text) {
      update({ message: messageOf(level, text) });
    },
    setClickToField(on) {
      clickToField.value = on;
      deps.saveClickToField?.(on);
      controller.setEditClicks(on);
    },
    scrollTo(document, path, ask) {
      if (
        frameWindow() === undefined ||
        previewOrigin === undefined ||
        (copies !== undefined && copies.toPage(document, path) === undefined)
      )
        return Promise.resolve('no');
      const requestId = controller.scrollTo(document, path, ask);
      if (requestId === undefined) return Promise.resolve('no');
      return new Promise<ScrollOutcome>((resolve) => {
        pendingScrolls.set(requestId, resolve);
      });
    },
    highlight: controller.highlight,
    showFields: controller.showFields,
    moved: controller.moved,
    noteOpened(key) {
      openedFromPage.add(key);
      const state = imageState.peek();
      if (state.kind === 'error' && !state.documents.includes(key))
        imageState.value = { ...state, documents: [...state.documents, key] };
    },
    saveRefused(errors) {
      for (const key of new Set(errors.map((error) => error.key)))
        saveErrors.set(
          key,
          errors.filter((error) => error.key === key),
        );
      update({ draftErrors: errorsShown() });
    },
    saveAccepted(documents) {
      for (const key of documents) saveErrors.delete(key);
      update({ draftErrors: errorsShown() });
    },
    buildAsked() {
      rebuildAsked = true;
      update({ updating: true });
      // A status read that started before this save may still answer with no build: the reads from now on are the ones that count.
      restartStatusReads?.();
    },
    documentEdited(key) {
      if (saveErrors.delete(key)) update({ draftErrors: errorsShown() });
    },
    draftRow(document, list, row) {
      if (!copies) return row;
      const shown = copies.toPage(document, list) ?? list;
      return Number(copies.toDraft(document, [...shown, row]).at(-1));
    },
    added(document, at) {
      goal = { document, at };
      adds++;
    },
    onHover(name) {
      hoverNamer = name;
      return () => {
        if (hoverNamer === name) hoverNamer = undefined;
      };
    },
    onShortcut(run) {
      shortcutListeners.add(run);
      return () => {
        shortcutListeners.delete(run);
      };
    },
    draftDiscarded(key) {
      if (saveErrors.delete(key)) update({ draftErrors: errorsShown() });
    },
    documentGone(key, declared) {
      const gone = [...(ownPages.get(key) ?? [])];
      ownPages.delete(key);
      if (declared !== undefined) gone.push(withBase(deps.base?.(), declared));
      const { history } = view.peek();
      if (history !== undefined && gone.length > 0)
        update({ history: gone.reduce(pageGoneFrom, history) });
    },
    start() {
      win.addEventListener('message', onMessage);
      void readSite();
      const poll = startStatusPolling({
        fetchImpl,
        schedule,
        onBody: onStatusBody,
      });
      restartStatusReads = poll.restart;
      return () => {
        poll.stop();
        cancelLimit?.();
        retry.settled();
        watch.answered();
        win.removeEventListener('message', onMessage);
      };
    },
    frameLoaded() {
      if (firstReady !== undefined) firstReady.loadedAt ??= performance.now();
      // A newer page on its way keeps its wait: its own load comes.
      if (answeredElsewhere && pendingPreview === undefined) arrivedElsewhere();
      if (!awaitingLoad) return;
      awaitingLoad = false;
      if (!answered) watch.arm();
    },
    draftsChanged() {
      sendDrafts();
    },
    refreshOverlay,
    readSite,
    uploadImage,
    registerImage(ref, info) {
      stagedMedia.set(ref, info);
    },
    reload() {
      if (!nodeReady || view.value.originOnly) return;
      goingBack = undefined;
      void openPreview();
    },
    openPage(target) {
      if (!nodeReady || view.value.originOnly) return;
      goingBack = undefined;
      navigations++;
      void openPreview(target, true);
    },
    followPage,
    back() {
      const { history } = view.peek();
      if (!nodeReady || view.value.originOnly || history === undefined) return;
      // A second press goes one step further than the page still being gone to: one that has not arrived, or that sent
      // the preview back to the page it was leaving.
      const target =
        goingBack === undefined
          ? backPageOf(history, heading())
          : backPageOf(wentBackTo(history, goingBack), goingBack);
      if (target === undefined) return;
      goingBack = target;
      navigations++;
      void openPreview(target, true, true).then((result) => {
        // A page that could not be asked for is asked for again by the next press.
        if (result === 'failed' && goingBack === target) goingBack = undefined;
      });
    },
    showPage: (target) => showPage(target),
    expectPage,
    navigations: () => navigations,
  };
}
