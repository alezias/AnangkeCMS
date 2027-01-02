// The click-to-field probe bridge. It schedules a probe render on idle after a
// page changes, builds the locators from the probe's answer, answers the
// editor's scroll-to and edit-clicks messages, and sends preview:click for a
// click while edit-clicks is on, with the crosshair pointer shown then. What a
// click stands for is click.ts's part, loaded when edit-clicks turns on. Loaded
// lazily from bridge.ts, so its locate code (locate.ts) stays out of the bridge
// entry's size budget.
import {
  type AddedItem,
  type EditorMessage,
  type FieldPath,
  type FieldReference,
  type HighlightMessage,
  isEditClicksMessage,
  isFieldPath,
  isFieldsMessage,
  isHighlightMessage,
  isObject,
  isPathLists,
  isProbeOptionsMessage,
  isScrollToMessage,
  type ListItemId,
  type MediaInfo,
  type PageMessage,
  PROBE_KINDS,
  type ProbeOptions,
  type ProbePictures,
  type ProbeToken,
  type RenderResponse,
} from 'preview-protocol';

import type {
  aimClick,
  BodyOnPage,
  bodyBlocks,
  Clicked,
  resolveClick,
} from './click.ts';
import { boxOf, isInView, revealElement } from './landing.ts';
import {
  buildLocators,
  childReader,
  elementAt,
  elementHash,
  elementKey,
  excludeUnlocated,
  fold,
  hashPositions,
  indexesOf,
  isApart,
  type LocatedField,
  type Locator,
  samePath,
  showsProbeText,
  showsValue,
} from './locate.ts';
import type { createOutline, HoverAsk, Outline } from './outline.ts';
import { cluesOf } from './page-clues.ts';
import {
  type Body,
  evidenceOf,
  isInClosedPanel,
  isUnseen,
  visibleAncestor,
} from './page-evidence.ts';
import { hitsOf } from './page-hits.ts';
import {
  type Answer,
  buildPageMap,
  isMark,
  type MapInput,
  type PageMap,
} from './page-map.ts';
import { fieldOfMark } from './page-marks.ts';
import type { Field } from './page-nodes.ts';
import { isProbePictures } from './page-pictures.ts';
import { createRevealer, markPath } from './reveal.ts';
import { blockSignature, structuralChange, valuePairs } from './structure.ts';

/** How long the bridge waits on idle before a probe. Short: in the editor's frame the browser reports no idle time after
 *  a page change, so the wait is this limit, and clicks have no positions until the probe answers. */
const IDLE_TIMEOUT_MS = 100;
/** How long after a change on the page the marked field is looked at again. */
const RECHECK_MS = 200;
/** The elements that outline.ts draws. */
const DRAWN = 'avc-outline,avc-tag,avc-hover,avc-new,avc-moved';
/** How long the bridge waits on a probe's answer. */
const PROBE_TIMEOUT_MS = 5000;
/** The answers of a page that threw, or was not found, with the probe's values in it. The other failures (a busy or
 *  stopped worker, a draft that does not fit the schema) say nothing about the values. */
const PAGE_FAILED = [404, 500];
const PROBE_RETRY_DELAY_MS = 5000;
/** The minimum wait between two probes that a click or a scroll request starts after a failed one. */
const ASK_AGAIN_MS = 30_000;
/** The minimum wait after the last draft before a structural re-probe. */
const RE_PROBE_DELAY_MS = 1000;
/** While the page takes clicks for editing, every element shows the crosshair, whatever the site sets. */
const PICKER_POINTER_RULE =
  '*, *::before, *::after, *::file-selector-button { cursor: crosshair !important }';
/** An embedded page or plugin keeps the pointer to itself, so the page would get no click on it. */
const FRAMES = 'iframe, object, embed';
const FRAME_POINTER_RULE = `${FRAMES} { pointer-events: none !important }`;

type ScrollRequest = Extract<EditorMessage, { type: 'preview:scroll-to' }>;

/** The element of an answered click, with the field it is for. */
type ClickedAt = Pick<Clicked, 'document' | 'path' | 'at'>;

/** What one probe answered, read and located, ready to install. */
interface ProbeAnswer {
  html: string;
  tokens: Record<string, ProbeToken>;
  located: Map<string, LocatedField>;
  shown: Shown;
  references: readonly FieldReference[];
  items: readonly ListItemId[];
  pictures: ProbePictures | undefined;
  own: string | undefined;
  capped: boolean;
}

/** What `preview:shown` says of each document. */
type Shown = Extract<PageMessage, { type: 'preview:shown' }>['documents'];

export interface ProbeBridge {
  /** A message from the editor that is not a draft: edit-clicks, scroll-to or highlight. */
  handle(data: unknown): void;
  /** A render just landed; a probe may be due when the page changed. The draft
   *  is the overlay the probe re-renders with. `html` is that render's HTML:
   *  a position is trusted only while the page still shows the text the render
   *  has there. Without it no position is trusted. */
  rendered(
    path: string,
    readDocuments: string[],
    draft: {
      documents: Record<string, unknown>;
      media: Record<string, MediaInfo>;
      files?: Record<string, string>;
      draftId?: number;
      added?: readonly AddedItem[];
    },
    html?: string,
  ): void;
  /** The draft with this id gives the page nothing new to show: it failed, or the page loads again for it. A move it
   *  carries gets no tint. */
  drop(draftId?: number): void;
  /** A navigation replaced the page: drop the locators and the click listener. */
  reset(): void;
}

export function startProbe(deps: {
  win: Window & typeof globalThis;
  send: (message: PageMessage) => void;
  currentPath: () => string;
  frame: string;
  /** The bundle the page was built from, when known: a new bundle is a new page for the probe. */
  bundleId?: string | (() => string | null);
  /** Loads the module that draws the outline, on the first highlight that draws one. */
  loadOutline: () => Promise<{ createOutline: typeof createOutline }>;
  /** Loads the module that says what a click stands for, when edit-clicks turns on. */
  loadClick: () => PromiseLike<{
    aimClick: typeof aimClick;
    resolveClick: typeof resolveClick;
    bodyBlocks: typeof bodyBlocks;
  }>;
}): ProbeBridge {
  const { win, send, currentPath, frame, bundleId = '' } = deps;
  const readBundleId =
    typeof bundleId === 'function' ? bundleId : () => bundleId;
  // The bridge's debug flag also logs each probe key, so a browser test can see what a probe answered for.
  const debug =
    (win as Window & { __PREVIEW_BRIDGE_DEBUG__?: boolean })
      .__PREVIEW_BRIDGE_DEBUG__ === true;
  const doc = win.document;

  let editClicks = false;
  // What the editor said this page's probe must leave alone.
  let probeOptions: ProbeOptions | undefined;
  /** The path `probeOptions` is for. */
  let optionsPath = '';
  /** The last click and the last scroll request that wait for a probe. Each is answered when the probe is, or told
   *  that it is dropped. */
  const held = new Map<'click' | 'scroll', (dropped?: boolean) => void>();
  let lastProbedKey: string | undefined;
  let currentKey: string | undefined;
  /** The draftId of the render that set `currentKey`: a probe echoes the one it started with. */
  let currentDraftId: number | undefined;
  let overlay = {
    documents: {} as Record<string, unknown>,
    media: {} as Record<string, MediaInfo>,
    files: undefined as Record<string, string> | undefined,
  };
  let tokens: Record<string, ProbeToken> | undefined;
  /** The same probe's references, list items with an id, and the page's own document. */
  let references: readonly FieldReference[] = [];
  let items: readonly ListItemId[] = [];
  let pictures: ProbePictures | undefined;
  let ownDocument: string | undefined;
  /** Which element of the page stands for what, until the page or its positions change. */
  let map: PageMap | undefined;
  /** The same map read the other way: what a click is for, and what stands around it. */
  let clicksOf: ReturnType<typeof clicksIn> | undefined;
  /** The documents that the probe behind `tokens` was sent. */
  let probeDocuments: Record<string, unknown> = {};
  let located: Map<string, LocatedField> | undefined;
  let scheduled = false;
  let probing = false;
  let probingKey: string | undefined;
  let needsProbe = false;
  let probeSeq = 0;
  let structuralPending = false;
  let structuralTimer: number | undefined;
  /** A change can have moved any element: no position holds until the next probe. */
  let invalidated = false;
  let retryTimer: number | undefined;
  let retryUsed = false;
  /** The key of the page whose probe failed last; empty after a probe that answered. */
  let failedKey: string | undefined = '';
  let mayAskAgain = true;

  /** The HTML of the render that landed last, and the hash of the text it has at each located position. The hashes
   *  are made on the first check after a render or a probe and dropped with either, so typing costs nothing here. */
  let renderHtml: string | undefined;
  let probeHtml = '';
  let renderHashes: Map<string, number> | undefined;
  /** The documents the page reads in the render that landed last. */
  let pageReads: readonly string[] = [];

  /** A structural, unmappable, image or block-signature change can move any
   *  element on the page, so it invalidates the locators of every document. */
  const invalidateAllDocuments = (): void => {
    invalidated = !!tokens;
    map = undefined;
    // A change after the move: which items show is no longer known, and the next probe says it.
    if (move?.applied) move.items = undefined;
  };

  const isProbeToken = (value: unknown): value is ProbeToken =>
    isObject(value) &&
    typeof value.document === 'string' &&
    isFieldPath(value.path) &&
    PROBE_KINDS.some((kind) => kind === value.kind);
  const isProbeResult = (
    value: unknown,
  ): value is {
    readonly tokens: Record<string, ProbeToken>;
    readonly capped: boolean;
    readonly skipped?: Record<string, FieldPath[]>;
    readonly references?: FieldReference[];
    readonly items?: ListItemId[];
    readonly pictures?: ProbePictures;
  } =>
    isObject(value) &&
    typeof value.capped === 'boolean' &&
    isObject(value.tokens) &&
    Object.values(value.tokens).every(isProbeToken) &&
    (value.skipped === undefined || isPathLists(value.skipped)) &&
    (value.pictures === undefined || isProbePictures(value.pictures));

  const isMarkdownDocument = (
    value: unknown,
  ): value is { data: Record<string, unknown>; body: string } =>
    isObject(value) && isObject(value.data) && typeof value.body === 'string';

  const childOf = (parent: unknown, part: string | number): unknown =>
    typeof parent === 'object' && parent !== null && Object.hasOwn(parent, part)
      ? (parent as Record<string | number, unknown>)[part]
      : undefined;

  /** The token's field in the draft, beside what the probe ran with. Undefined for a document that is not in the draft.
   *  `value` is undefined where the draft does not set the field, and `parent` then is what would hold it. */
  const draftOf = ({ document, path }: ProbeToken) => {
    let value: unknown = overlay.documents[document];
    if (value === undefined) return undefined;
    let probed: unknown = probeDocuments[document];
    let parent: unknown;
    for (const part of path) {
      parent = value;
      value = childOf(parent, part);
      probed = childOf(probed, part);
      if (value === undefined) break;
    }
    return { value, probed, parent };
  };

  /** The field's value in the draft when it differs from the one the probe ran with. */
  const edited = (token: ProbeToken): unknown => {
    const draft = draftOf(token);
    return draft && draft.value !== draft.probed ? draft.value : undefined;
  };

  /** Whether the element shows the token's value in the draft. A document that is not in the draft has no value here,
   *  so a string or a link is compared with what the probe had at the position: the tokens themselves can change the order
   *  of a sorted list. That text is never old, since a document that leaves the draft starts a new probe. A value that is
   *  not found as it is (the site formats it, or it looks like markup) passes the same way while it is the one the probe
   *  ran with. A field the draft does not set (the schema fills it) passes. A list item past the end was removed: it
   *  fails. */
  const showsDraftValue = (
    element: Element,
    token: ProbeToken,
    locator: Locator,
  ): boolean => {
    const asProbed = () => showsProbeText(element, token.kind, locator);
    const draft = draftOf(token);
    if (draft === undefined) return asProbed();
    const { value, probed, parent } = draft;
    if (value === undefined) return !Array.isArray(parent);
    return (
      showsValue(element, token.kind, value, locator.attribute) ||
      (value === probed && asProbed())
    );
  };

  /** Whether the page still shows what the last render has at a position: the element has the tag name the probe saw
   *  (the caller checked it), and its text hashes to the text of the same chain in that render's HTML. Both sides are
   *  rendered text, so formatting inside a value cannot break it, and each render replaces it. It fails when a script
   *  moved or changed the element after the render: the chain then reaches another element or other text.
   *  The field's draft value is compared too, since a new render can put another field at the same position.
   *  An image or a Markdown block is not compared by its text, only by its place (the tag names on the way to it are
   *  the same in the probe and in the render): its element is a container, and a script that adds
   *  text inside it (a copy button in a code block) would otherwise fail it after every probe. */
  const trusted = (
    element: Element,
    locator: Locator,
    token: ProbeToken,
  ): boolean => {
    if (renderHashes === undefined) {
      const positions = Array.from(
        located?.values() ?? [],
        (field) => field.locators,
      ).flat();
      renderHashes =
        renderHtml === undefined
          ? new Map()
          : hashPositions(win, renderHtml, positions, probeHtml);
    }
    const hash = renderHashes.get(elementKey(locator.tagName, locator.indexes));
    if (token.kind === 'image' || token.kind === 'markdown')
      return hash !== undefined;
    return (
      hash === elementHash(element) && showsDraftValue(element, token, locator)
    );
  };

  /** Whether any value that differs between the two passes the test. */
  const someChange = (
    before: unknown,
    after: unknown,
    path: FieldPath,
    test: (path: FieldPath, before: unknown, after: unknown) => boolean,
  ): boolean => {
    if (Array.isArray(before) && Array.isArray(after))
      return before.some((item, index) =>
        someChange(item, after[index], [...path, index], test),
      );
    if (isObject(before) && isObject(after))
      return valuePairs(before, after).some(([key, left, right]) =>
        someChange(left, right, [...path, key], test),
      );
    return !Object.is(before, after) && test(path, before, after);
  };

  /** Whether a draft change invalidates the document's locators: a structural
   *  change, an unmappable or image field change, or a Markdown block-signature
   *  change. String, link and paragraphed Markdown edits keep them. */
  const invalidatesDocument = (
    document: string,
    before: unknown,
    after: unknown,
  ): boolean => {
    if (structuralChange(before, after)) return true;
    const markdown = isMarkdownDocument(before) || isMarkdownDocument(after);
    return someChange(before, after, [], (path, old, now) => {
      const texts = typeof old === 'string' && typeof now === 'string';
      if (tokens === undefined) return !texts;
      const kind = Object.values(tokens).find(
        (entry) => entry.document === document && samePath(entry.path, path),
      )?.kind;
      if (kind === 'string' || kind === 'link') return false;
      const comparable =
        kind === 'markdown'
          ? texts
          : kind === undefined && markdown && samePath(path, ['body']);
      return (
        !comparable ||
        blockSignature(String(old ?? '')) !== blockSignature(String(now ?? ''))
      );
    });
  };

  /** Drops the list of fields the next probe leaves alone, and keeps that data files are left alone. */
  const forgetExcluded = (): void => {
    probeOptions = probeOptions?.json === false ? { json: false } : undefined;
  };

  const sendShown = (
    path: string,
    documents: Shown,
    complete: boolean,
    draftId: number | undefined,
  ): void => {
    send({
      type: 'preview:shown',
      path,
      documents,
      complete,
      ...(draftId === undefined ? {} : { draftId }),
      ...(probeOptions === undefined ? {} : { options: probeOptions }),
    });
  };

  /** Groups each token's field path per document: where the page located them (body or head), the landmarks of the ones in
   *  the body, and the allocated paths, which the editor needs to tell a token the page did not locate from no token. A
   *  field without a position that the probe names as skipped is listed as that, and then never as allocated. */
  const groupShown = (
    nextTokens: Record<string, ProbeToken>,
    nextLocated: Map<string, LocatedField>,
    skipped: Record<string, FieldPath[]> = {},
  ): Shown => {
    const add = <Key extends string>(
      lists: { [key in Key]?: FieldPath[] },
      key: Key,
      path: FieldPath,
    ): void => {
      lists[key] = [...(lists[key] ?? []), path];
    };
    // One entry per field: a field can have several tokens.
    const fields = new Map<string, Field & { found: LocatedField[] }>();
    const fieldOf = ({ document, path }: Field) => {
      const key = JSON.stringify([document, path]);
      const field = fields.get(key) ?? { document, path, found: [] };
      fields.set(key, field);
      return field;
    };
    // The mark at the end of a body is no position of the field.
    for (const [token, entry] of Object.entries(nextTokens))
      if (!entry.end)
        fieldOf(entry).found.push(nextLocated.get(token) as LocatedField);
    const left = new Set(
      Object.entries(skipped).flatMap(([document, paths]) =>
        paths.map((path) => fieldOf({ document, path })),
      ),
    );
    const grouped = new Map<string, Shown[string]>();
    for (const field of fields.values()) {
      const { document, path, found } = field;
      const entry = grouped.get(document) ?? {
        body: [],
        head: [],
        allocated: [],
      };
      grouped.set(document, entry);
      const locators = found.flatMap((one) => one.locators);
      const place = locators.length
        ? 'body'
        : found.some(({ head }) => head)
          ? 'head'
          : left.has(field)
            ? 'skipped'
            : undefined;
      if (place) add(entry, place, path);
      if (place !== 'skipped') add(entry, 'allocated', path);
      for (const landmark of new Set(locators.map((item) => item.landmark)))
        if (landmark) {
          entry.landmarks ??= {};
          add(entry.landmarks, landmark, path);
        }
    }
    return Object.fromEntries(grouped);
  };

  const cancelStructural = (): void => {
    win.clearTimeout(structuralTimer);
    structuralTimer = undefined;
    structuralPending = false;
  };

  const cancelRetry = (): void => {
    win.clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  /** Starts a probe on idle, with a timeout so a busy tab still probes. A browser
   *  without `requestIdleCallback` probes nothing: the editor's click-to-field
   *  is a progressive enhancement, and the unit tests (happy-dom) have no such
   *  callback, so no probe fires there either. */
  const schedule = (): void => {
    cancelStructural();
    cancelRetry();
    if (scheduled || typeof win.requestIdleCallback !== 'function') return;
    scheduled = true;
    try {
      win.requestIdleCallback(
        () => {
          scheduled = false;
          void runProbe();
        },
        { timeout: IDLE_TIMEOUT_MS },
      );
    } catch (error) {
      scheduled = false;
      throw error;
    }
  };

  /** Starts a probe, or the next one when one is running. */
  const probeNext = (): void => {
    if (probing) needsProbe = true;
    else schedule();
  };

  const scheduleRetry = (): void => {
    if (
      !invalidated ||
      retryUsed ||
      scheduled ||
      probing ||
      structuralTimer !== undefined
    )
      return;
    retryTimer = win.setTimeout(() => {
      retryTimer = undefined;
      if (invalidated) probeNext();
    }, PROBE_RETRY_DELAY_MS);
    retryUsed = true;
  };

  /** Coalesces a structural draft change into one idle re-probe, at least one
   *  second after the last draft. A later draft resets the wait. */
  const scheduleStructuralReProbe = (): void => {
    win.clearTimeout(structuralTimer);
    structuralTimer = win.setTimeout(() => {
      structuralTimer = undefined;
      if (!structuralPending) return;
      structuralPending = false;
      probeNext();
    }, RE_PROBE_DELAY_MS);
    hurry();
  };

  const probeDue = (): boolean =>
    structuralTimer !== undefined || scheduled || probing;

  /** A click or a scroll request that found no position gives a failed probe one more chance, when none is due. */
  const askAgain = (): void => {
    if (
      !mayAskAgain ||
      failedKey !== currentKey ||
      probeDue() ||
      retryTimer !== undefined
    )
      return;
    mayAskAgain = false;
    win.setTimeout(() => {
      mayAskAgain = true;
    }, ASK_AGAIN_MS);
    schedule();
  };

  /** Answers a waiting click or scroll request with what is known now. */
  const release = (kind: 'click' | 'scroll', dropped?: boolean): void => {
    const answer = held.get(kind);
    held.delete(kind);
    answer?.(dropped);
  };

  /** A waiting click or scroll request does not wait out the pause after a change of structure. */
  const hurry = (): void => {
    if (held.size === 0 || structuralTimer === undefined) return;
    cancelStructural();
    probeNext();
  };

  /** Keeps a click or a scroll request until the probe answers, for no longer than a probe may take. `answer` is told
   *  to drop it when another one replaced or overtook it, or its page is gone. */
  const hold = (
    kind: 'click' | 'scroll',
    answer: (dropped: boolean) => void,
  ): void => {
    const path = currentPath();
    const timer = win.setTimeout(() => release(kind), PROBE_TIMEOUT_MS);
    held.set(kind, (dropped) => {
      win.clearTimeout(timer);
      answer(dropped || path !== currentPath());
    });
    hurry();
  };

  const runProbe = async (): Promise<void> => {
    if (probing) return;
    // Resolve the page before marking the probe active, so a throwing path getter leaves no probe stuck open.
    const path = currentPath();
    // The page this probe answers for; a render that lands while the probe is in
    // flight moves `currentKey` on, so the probe must not record that newer page.
    const key = currentKey;
    // The draft the probe answers for: captured with the key, so an answer carries the draft it was started for.
    const draftId = currentDraftId;
    // This probe reads the current overlay, so it also covers any structural
    // change still waiting for its own idle re-probe.
    cancelStructural();
    probing = true;
    const id = ++probeSeq;
    probingKey = key;
    let settled = false;
    const settle = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      probing = false;
      probingKey = undefined;
      if (id === probeSeq && ok) lastProbedKey = key;
      if (needsProbe) {
        needsProbe = false;
        schedule();
      }
      if (!probeDue()) {
        release('click');
        release('scroll');
      }
    };
    const fail = (): void => {
      if (settled) return;
      // A failure of a page that has moved on is moot: the newer page still owes its probe.
      if (id === probeSeq && key === currentKey) {
        failedKey = key;
        sendShown(path, {}, false, draftId);
      }
      settle(false);
      scheduleRetry();
    };
    let timeoutId: number | undefined;
    const { documents, media, files } = overlay;
    let options = probeOptions;
    // The render this probe answers for.
    const rendered = renderHtml;
    const ask = async (
      sent: ProbeOptions | undefined,
      late: () => void,
    ): Promise<[Response, string]> => {
      timeoutId = win.setTimeout(late, PROBE_TIMEOUT_MS);
      const response = await win.fetch(
        `/__preview/render?path=${encodeURIComponent(path)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          body: JSON.stringify({
            documents,
            media,
            files,
            // The front server skips the reload marks for a probe (the body is
            // authoritative), so its token-bearing HTML is never kept and served.
            probe: sent ?? true,
          }),
          cache: 'no-store',
          credentials: 'same-origin',
        },
      );
      const text = await response.text();
      win.clearTimeout(timeoutId);
      return [response, text];
    };
    /** The answer, with everything it needs computed before any shared state changes: a malformed answer must leave the
     *  previous tokens, locators and index paired as they were. Undefined for one that says nothing. */
    const read = ([response, text]: [Response, string]):
      | ProbeAnswer
      | undefined => {
      if (!response.ok) return undefined;
      const { html, probe, own } = JSON.parse(text) as RenderResponse;
      if (!isProbeResult(probe)) return undefined;
      const located = buildLocators(win, html, probe.tokens);
      return {
        html,
        tokens: probe.tokens,
        located,
        shown: groupShown(probe.tokens, located, probe.skipped),
        references: probe.references ?? [],
        items: probe.items ?? [],
        pictures: probe.pictures,
        own: own?.document,
        capped: probe.capped,
      };
    };
    const install = (
      answer: ProbeAnswer,
      sent: ProbeOptions | undefined,
    ): void => {
      if (settled) return;
      // A probe whose page moved on while it was in flight is stale: discard it, so it never installs its locators or
      // emits a shown for the old render. The newer page's probe (recorded by `needsProbe`) still runs.
      if (id !== probeSeq || key !== currentKey) {
        settle(false);
        return;
      }
      // The page's next probe starts from the options that gave an answer.
      probeOptions = sent;
      optionsPath = path;
      tokens = answer.tokens;
      located = answer.located;
      references = answer.references;
      items = answer.items;
      pictures = answer.pictures;
      ownDocument = answer.own;
      map = undefined;
      probeHtml = answer.html;
      probeDocuments = documents;
      renderHashes = undefined;
      // Only a complete successful answer ends the invalidation and its retry. It covers every document.
      invalidated = false;
      failedKey = '';
      retryUsed = false;
      cancelRetry();
      say = () =>
        sendShown(path, withAnswers(answer.shown), !answer.capped, draftId);
      // What waits for the positions is answered after them.
      say();
      settle(true);
      place();
      // New positions put the tint right, and after them the move is done with.
      if (move?.applied) {
        move.probed = true;
        move.items = shownItems(move.document, move.path.slice(0, -1));
      }
      tintMoved();
    };
    try {
      let reply = await ask(options, fail);
      let again = false;
      if (
        !settled &&
        id === probeSeq &&
        key === currentKey &&
        PAGE_FAILED.includes(reply[0].status) &&
        options?.json !== false
      ) {
        // Site code may compute with a value of a data file and fail on its token: ask once more without them.
        options = { ...options, json: false };
        again = true;
        reply = await ask(options, fail);
      }
      if (settled) return;
      const first = read(reply);
      if (first === undefined) return fail();
      // A page change gets two probes at most.
      const narrowed =
        again || rendered === undefined || id !== probeSeq || key !== currentKey
          ? undefined
          : excludeUnlocated(
              win,
              { probe: first.html, render: rendered },
              first.tokens,
              first.located,
              options,
            );
      if (narrowed === undefined) return install(first, options);
      // The answer waits for the second probe, so no field is said to be missing for a moment. Without a second
      // answer the first one stands.
      let second: ProbeAnswer | undefined;
      try {
        second = read(await ask(narrowed, () => install(first, options)));
      } catch {
        win.clearTimeout(timeoutId);
      }
      if (second === undefined) install(first, options);
      else install(second, narrowed);
    } catch {
      win.clearTimeout(timeoutId);
      fail();
    }
  };

  let clicks: Awaited<ReturnType<typeof deps.loadClick>> | undefined;
  let loadingClick: PromiseLike<void> | undefined;
  /** Moves on when edit-clicks turns off: a click that still waits for the click module is dropped. */
  let clickEpoch = 0;

  const loadClick = (): PromiseLike<void> =>
    (loadingClick ??= deps.loadClick().then(
      (module) => {
        clicks = module;
      },
      () => {
        loadingClick = undefined; // the next click asks again
      },
    ));

  /** What the page map says of a click: undefined before the first positions, and while they are out of date and new ones
   *  are due, since a mark alone can miss what stands inside it. */
  const answerAt = (
    element: Element,
    caret?: CaretPosition | null,
  ): Clicked | undefined => {
    if (!tokens || isLost()) return undefined;
    pageMap();
    return clicksOf && clicks?.resolveClick(clicksOf, element, caret);
  };

  const isInFrameBox = (x: number, y: number): boolean =>
    Array.from(doc.querySelectorAll(FRAMES)).some((frame) => {
      const box = frame.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    });

  /** Reads the page at a point. In the box of a frame the frames take the pointer for the read, so that the answer is
   *  what is really on top there, and give it up again in the same task. */
  const readAt = <Read>(x: number, y: number, read: () => Read): Read => {
    const sheet = isInFrameBox(x, y) ? frameSheet : undefined;
    if (!sheet) return read();
    sheet.disabled = true;
    try {
      return read();
    } finally {
      sheet.disabled = false;
    }
  };

  /** The frame that is on top at a point. What the site lays over a frame, and what it shows through one, is not it. */
  const frameAt = (x: number, y: number): Element | undefined =>
    isInFrameBox(x, y)
      ? (readAt(x, y, () => doc.elementFromPoint(x, y)?.closest(FRAMES)) ??
        undefined)
      : undefined;

  /** What a click at a point says, but for what it is for, and the element it is aimed at. */
  const aimAt = (target: Element, x: number, y: number) => {
    const {
      element = target,
      onText = true,
      ...aimed
    } = readAt(x, y, () => clicks?.aimClick(target, x, y)) ?? {};
    // A frame is a picture. What it holds in the page is only for a browser that cannot show it.
    const frame = element.closest(FRAMES);
    const text = frame ? '' : fold(element.textContent).slice(0, 200);
    const click = {
      type: 'preview:click' as const,
      text,
      tag: element.tagName,
      x,
      y,
      target: element.closest(`img,picture,svg,video,${FRAMES}`)
        ? 'image'
        : text
          ? 'text'
          : 'other',
      ...aimed,
    } satisfies PageMessage;
    return { element, onText, click };
  };

  /** The message of a click or a hover with its answer. A click on no text of its own that found a part is on empty space. The mark
   *  around it is left out where it has nothing more to say: the answer stands inside the marked element, or the mark
   *  names the whole page. */
  const withAnswer = (
    { element, onText, click }: ReturnType<typeof aimAt>,
    answer: Clicked | undefined,
  ) => {
    const { mark, ...rest } = click;
    const marked = element.closest('[data-cms]');
    const { at, behind: _, ...field }: Partial<Clicked> = answer ?? {};
    return {
      ...rest,
      ...(at &&
        !onText &&
        field.text === undefined &&
        click.target === 'text' && { target: 'other' as const }),
      ...(mark !== undefined &&
        marked &&
        !clicksOf?.isSettled(marked, answer) && { mark }),
      ...field,
    };
  };

  /** The question for a resting pointer: what a click there would open, when it is known. A click that would search for its
   *  text asks nothing. */
  const hover: HoverAsk = (target, x, y) => {
    if (!editClicks) return undefined;
    const aimed = aimAt(frameAt(x, y) ?? target, x, y);
    const answer = answerAt(aimed.element);
    if (answer === undefined) return undefined;
    const { at, document, path } = answer;
    send({
      ...withAnswer(aimed, answer),
      document,
      path,
      type: 'preview:hover',
    });
    return { at, document, path };
  };

  /** A mouse that moves over the page: the first movement loads the module that draws. Touch and pen have no hover. */
  const onPointer = (event: Event): void => {
    if ((event as PointerEvent).pointerType !== 'mouse') return;
    const point = () => outline?.point(event as MouseEvent, hover);
    if (outline) point();
    else void loadOutline().then(point);
  };

  const onClick = (event: Event): void => {
    if (!editClicks) return;
    const target = event.target;
    if (target === null || (target as Node).nodeType !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    const { clientX: x, clientY: y, detail } = event as MouseEvent;
    // Read now: the page can scroll before a held click is answered. A click made with the keyboard has no point.
    const frame = detail ? frameAt(x, y) : undefined;
    // In a frame the caret would be in what lies behind it.
    const caret = frame ? undefined : doc.caretPositionFromPoint?.(x, y);
    const answer = (): void => {
      // Of the clicks that wait for a probe only the last counts.
      release('click', true);
      const aimed = aimAt(frame ?? (target as Element), x, y);
      const { element } = aimed;
      const reply = (found?: Clicked): void => {
        noteClick(found);
        const said = withAnswer(aimed, found);
        // The editor reads the mark, and falls back on the rest when that names nothing real.
        const { document, path } =
          (said.mark && found?.path.length && found.behind) || said;
        send({
          ...said,
          ...(path && { document, path }),
          ...(found && clicksOf?.clues(element, found.document)),
        });
      };
      const found = answerAt(element, caret);
      // Without the click module no probe can make a click's answer better.
      if (found === undefined && clicks) askAgain();
      if (found === undefined && clicks && probeDue()) {
        // Only new positions are worth a second look: the old ones have given their answer.
        const seen = located;
        hold('click', (dropped) => {
          if (!dropped)
            reply(located === seen ? undefined : answerAt(element, caret));
        });
      } else reply(found);
    };
    // A click overtakes a scroll request. Now, so one that comes after this click still stands.
    release('scroll', true);
    reveal.drop();
    if (clicks) {
      answer();
      return;
    }
    const epoch = clickEpoch;
    const path = currentPath();
    void loadClick().then(() => {
      if (epoch === clickEpoch && path === currentPath()) answer();
    });
  };

  // The crosshair, and the frames that give up the pointer, are constructed sheets among the page's adopted sheets, so
  // they reach the light DOM and leave with edit-clicks. Sheets the site adopted itself are kept as they are. The frames
  // have a sheet of their own, which is turned off to ask what is on top of a point.
  let pickerSheets: CSSStyleSheet[] | undefined;
  let frameSheet: CSSStyleSheet | undefined;
  const sheetOf = (rule: string): CSSStyleSheet => {
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync(rule);
    return sheet;
  };
  const setPickerPointer = (on: boolean): void => {
    if (!('adoptedStyleSheets' in doc)) return;
    frameSheet ??= sheetOf(FRAME_POINTER_RULE);
    pickerSheets ??= [sheetOf(PICKER_POINTER_RULE), frameSheet];
    const others = doc.adoptedStyleSheets.filter(
      (adopted) => !pickerSheets?.includes(adopted),
    );
    doc.adoptedStyleSheets = on ? [...others, ...pickerSheets] : others;
  };

  const setEditClicks = (on: boolean): void => {
    if (editClicks === on) return;
    if (on) {
      doc.addEventListener('click', onClick, true);
      doc.addEventListener('pointermove', onPointer, true);
      editClicks = true;
      setPickerPointer(true);
      void loadClick();
      if (marked) reveal.mark(marked);
      // Edit is on from the start of every page, before its first render, and that render schedules the page's probe:
      // a probe here too would render the page twice on the server.
      if (currentKey !== undefined) schedule();
    } else {
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('pointermove', onPointer, true);
      editClicks = false;
      clickEpoch += 1;
      release('click', true);
      setPickerPointer(false);
      reveal.end();
    }
  };

  /** What the page's fields show now is lost, and a probe is on its way to say it. */
  const isLost = (): boolean => invalidated && probeDue();

  /** The field that a `data-cms` mark names. */
  const markedField = (mark: string): Field | undefined =>
    fieldOfMark(mark, tokens, items);

  /** The records of what the page changed, without those of the elements the outline draws, which it writes in at each
   *  mark and each frame. */
  const pageChanges = (records: MutationRecord[]): MutationRecord[] => {
    const isDrawn = (node: Node): boolean =>
      !!(node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(
        DRAWN,
      );
    return records.filter(
      ({ type, target, addedNodes, removedNodes }) =>
        !isDrawn(target) &&
        (type !== 'childList' ||
          ![...addedNodes, ...removedNodes].every(isDrawn)),
    );
  };

  /** The map holds elements, so it is built again when it is asked after a change of the page. A style or a class changes
   *  nothing that the map was built from, and a page can animate them without end: such a change can only show, hide or
   *  move an element, which is read each time the map is asked. */
  const onChanges = (records: MutationRecord[]): void => {
    const changes = pageChanges(records);
    if (
      changes.some(
        ({ attributeName }) =>
          attributeName !== 'style' && attributeName !== 'class',
      )
    )
      map = undefined;
    if (changes.length) recheckSoon();
  };
  const watcher = new win.MutationObserver(onChanges);
  watcher.observe(doc.documentElement, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  win.addEventListener('resize', () => {
    // Which source a picture takes follows the width.
    map = undefined;
    recheckSoon();
  });
  // A panel that opens or closes slowly has its size only at the end, and nothing on the page changes then.
  for (const type of ['transitionend', 'animationend'])
    doc.addEventListener(type, () => recheckSoon(), true);

  /** The page map read from the page. */
  const clicksIn = (input: MapInput, built: PageMap, bodies: Body[]) => ({
    body: input.body,
    bodies,
    own: input.own,
    at: hitsOf(input, built),
    clues: (element: Element, document: string) =>
      cluesOf(input, built, element, document),
    /** Whether the mark on an element has nothing to add to the answer: that stands inside the element, or is closer on it,
     *  or the mark names the whole page. */
    isSettled: (marked: Element, answer: Clicked | undefined): boolean => {
      const own = input.evidence.find(
        (one) => isMark(one) && one.element === marked,
      );
      if (answer && answer.at !== marked) return marked.contains(answer.at);
      const node = own && built.nearest(own);
      if (!node) return false;
      return answer
        ? node.document !== answer.document || !samePath(node.path, answer.path)
        : built.isWholePage(node, marked);
    },
  });

  let mapLost = false;
  const pageMap = (): PageMap => {
    const lost = isLost();
    // The observer is not told of the records taken here.
    onChanges(watcher.takeRecords());
    if (lost !== mapLost) map = undefined;
    mapLost = lost;
    if (map) return map;
    // After a change of structure no position holds. The text a field had can stand at another item then, so it is not
    // looked for while a probe is due.
    const now = new Map(lost ? [] : located);
    if (invalidated)
      for (const [token, field] of now)
        now.set(token, { ...field, locators: [] });
    const { bodies, ...found } = evidenceOf(doc, {
      tokens: tokens ?? {},
      located: now,
      trusted,
      edited,
      marked: markedField,
      // After a change of structure a path can be another item's by now.
      pictures: invalidated ? undefined : pictures,
    });
    const input: MapInput = {
      ...found,
      body: doc.body,
      references,
      own: ownDocument,
      hidden: isUnseen,
    };
    map = buildPageMap(input);
    clicksOf = clicksIn(input, map, bodies);
    return map;
  };

  /** The document whose fields the editor asked the answers of. */
  let asked = '';
  /** Tells the editor again what the last probe found. */
  let say: (() => void) | undefined;
  /** What the page shows, with the answers for the fields of the document that the editor asked for. */
  const withAnswers = (shown: Shown): Shown =>
    pageReads.includes(asked)
      ? {
          ...shown,
          [asked]: {
            body: [],
            head: [],
            ...shown[asked],
            ...pageMap().fieldsOf(asked),
          },
        }
      : shown;

  const sendScroll = (
    requestId: number,
    found: 'yes' | 'hidden' | 'no',
    size?: boolean | undefined,
  ): void => {
    send({
      type: 'preview:scroll-result',
      requestId,
      found,
      ...(size && { size }),
    });
  };

  /** What the box goes round for a field: the element that stands for it, or the nearest one that is seen. A box around the
   *  whole page would mark nothing. */
  interface Place extends Answer {
    box: Element | undefined;
    /** The body it is, when it is one. */
    body?: BodyOnPage | undefined;
  }
  const placeOf = (document: string, path: FieldPath): Place => {
    const answer = pageMap().resolve(document, path);
    // A part is not known to be the field's while a probe is due to say it.
    const { element, hidden }: Answer =
      answer.step === 'near' && isLost() ? { step: 'none' } : answer;
    const box = element && hidden ? visibleAncestor(element) : element;
    return { ...answer, box: box === doc.body ? undefined : box };
  };

  /** The blocks of the body that a field is, when it is one that is seen. */
  const blocksOf = (
    document: string,
    path: FieldPath,
    place: Place,
  ): Element[] | undefined => {
    const { box, hidden } = place;
    if (!box || hidden || !clicks || !clicksOf) return undefined;
    place.body = clicks.bodyBlocks(
      clicksOf,
      { document, path },
      box,
      place.body,
    );
    return place.body?.blocks;
  };

  /** Whether the element shows the field itself. */
  const isExact = ({ step }: Answer): boolean =>
    step === 'own' || step === 'later';

  /** The place of the marked field that its last click landed on, while that element is seen, connected and still one of the
   *  field's places on the page map. A Markdown body and a field that names another document keep the map's place. */
  const clickedPlaceOf = (): Place | undefined => {
    const at = clickedPlace;
    const field = marked;
    if (
      !field ||
      !at ||
      at.document !== field.document ||
      !samePath(at.path, field.path) ||
      field.chosen !== undefined ||
      !at.at.isConnected ||
      isUnseen(at.at) ||
      Object.values(tokens ?? {}).some(
        (token) =>
          token.kind === 'markdown' &&
          token.document === field.document &&
          samePath(token.path, field.path),
      )
    )
      return undefined;
    const current = pageMap();
    const node = current.nearest(field);
    if (
      node?.path.length !== field.path.length ||
      !current.placesOf(node).includes(at.at) ||
      current.isUnsure(node, at.at)
    )
      return undefined;
    return {
      step: 'own',
      element: at.at,
      node,
      hidden: false,
      box: at.at === doc.body ? undefined : at.at,
    };
  };

  /** The place of the marked field. Between two probes a text that is typed can leave its position, and what stands beside
   *  it with it: the box then stays where it is, unless the field itself is found. */
  const placeOfMarked = (why?: 'field' | 'positions'): Place | undefined => {
    if (!marked || isLeftOut(marked.document, marked.path)) return undefined;
    const next = clickedPlaceOf() ?? placeOf(marked.document, marked.path);
    return !why &&
      drawn?.box?.isConnected &&
      !isExact(next) &&
      (next.step !== drawn.step || next.hidden === drawn.hidden)
      ? drawn
      : next;
  };

  /** Tells the site's own scripts which field is being edited. */
  const reveal = createRevealer({
    win,
    detailOf: ({ document, path }) => {
      const place =
        (marked?.document === document &&
          samePath(marked.path, path) &&
          placeOfMarked()) ||
        placeOf(document, path);
      const shows = isExact(place) && place.element !== doc.body;
      return {
        document,
        path: markPath({ document, path }, tokens),
        ...(shows && place.element && { element: place.element }),
      };
    },
    ready: () => {
      map = undefined;
      if (marked) mark('positions');
    },
  });
  // A patch can have closed what a script of the site opened. This comes after the site's own listeners, which were there
  // before this module.
  doc.addEventListener('cms:updated', () => {
    if (editClicks && marked) reveal.again(marked, placeOfMarked()?.element);
  });

  /** Brings a field into view and answers how it was found. With `wait`, a request that the next probe may answer better is
   *  held for it. */
  const scrollTo = (request: ScrollRequest, wait: boolean): void => {
    const { requestId, document, path, ifAway } = request;
    // The line of a left-out item is all there is to go to.
    if (isLeftOut(document, path)) {
      sendScroll(requestId, 'no');
      return;
    }
    // The choice has just changed: the next positions move the page, and these are still the old ones.
    if (ifAway && marked?.wait) {
      sendScroll(requestId, 'yes');
      return;
    }
    const place =
      (marked?.document === document &&
        samePath(marked.path, path) &&
        placeOfMarked()) ||
      placeOf(document, path);
    const { box, element, hidden, node } = place;
    if (wait && !box && !hidden) {
      askAgain();
      if (probeDue()) {
        hold('scroll', (dropped) => {
          if (dropped) sendScroll(requestId, 'no');
          else scrollTo(request, false);
        });
        return;
      }
    }
    const target = box && boxOf(box, true);
    // With `ifAway`, a page that shows any part of what the mark goes round stays where it is.
    if (
      target &&
      !(
        ifAway &&
        (blocksOf(document, path, place) ?? [target]).some((one) =>
          isInView(one, win),
        )
      )
    )
      revealElement(target, win, !!(node?.target || node?.children.size));
    sendScroll(
      requestId,
      hidden ? 'hidden' : box ? 'yes' : 'no',
      // Another width of the page opens no panel.
      hidden && !!element && !isInClosedPanel(element),
    );
  };

  /** The field the editor has marked, and the box that marks it: loaded on the first mark. `tag` is the text of its tag. */
  let marked:
    | {
        document: string;
        path: FieldPath;
        tag?: string;
        hidden?: string;
        chosen?: string;
        /** The choice changed: the box stays where it is until the positions of a render after that are known. */
        wait?: 'render' | 'positions' | undefined;
      }
    | undefined;
  /** The answered click that was made last, until the highlight that follows it takes it or a highlight other than a clear
   *  comes. */
  let pendingClick: ClickedAt | undefined;
  /** The element of the last click on the marked field: the field's box goes round it while the field stays marked. */
  let clickedPlace: ClickedAt | undefined;
  let outline: Outline | undefined;
  let loading: Promise<void> | undefined;

  /** Whether the positions are the ones of the page as it is. */
  const isKnown = (): boolean =>
    located !== undefined && lastProbedKey === currentKey && !probeDue();

  /** Where the box is, or was asked to be. */
  let drawn: Place | undefined;

  /** Puts the box on the marked field, with its tag when the element does not show the field to anybody. */
  const mark = (why?: 'field' | 'positions'): Element | undefined => {
    if (marked?.wait) return undefined;
    drawn = placeOfMarked(why);
    const { box, hidden } = drawn ?? {};
    const word = hidden && marked?.hidden;
    const tag =
      marked?.tag && drawn && drawn.step !== 'own'
        ? `${marked.tag}${word ? ` · ${word}` : ''}`
        : undefined;
    outline?.show(
      box,
      why,
      tag,
      hidden,
      drawn && marked && blocksOf(marked.document, marked.path, drawn),
    );
    // A field with no place: its tag stands alone on the corner, once the page reads its document. Its positions are
    // known once a probe has answered for the render (`located`), with none due; the outline waits for them only for a
    // new field.
    outline?.corner(
      !box && marked && pageReads.includes(marked.document) ? tag : undefined,
      isKnown(),
      why,
    );
    return box;
  };

  /** Puts the box right when the marked field shows or hides, or stands elsewhere, with no new render. */
  const recheck = (): void => {
    if (!marked || marked.wait) return;
    const { box, hidden } = placeOfMarked() ?? {};
    if (box !== drawn?.box || hidden !== drawn?.hidden) mark('positions');
  };

  let recheckTimer: number | undefined;
  /** Looks at the marked field once, a moment after the first of a run of changes. A page can change all the time, so the
   *  wait does not start over at each. */
  const recheckSoon = (): void => {
    if (!marked || recheckTimer !== undefined) return;
    recheckTimer = win.setTimeout(() => {
      recheckTimer = undefined;
      recheck();
    }, RECHECK_MS);
  };

  /** Notes the element of an answered click. A click on the field that is marked already moves the box at once, since no
   *  highlight may follow it. */
  const noteClick = (found?: Clicked): void => {
    pendingClick = found && {
      document: found.document,
      path: found.path,
      at: found.at,
    };
    if (
      pendingClick &&
      marked?.document === pendingClick.document &&
      samePath(marked.path, pendingClick.path)
    ) {
      clickedPlace = pendingClick;
      recheck();
    }
  };

  /** Puts the box right after new positions. After a change of the choice it goes to the new place now, and the page
   *  follows when that is out of view. */
  const place = (): void => {
    const changed = marked?.wait === 'positions';
    if (marked && changed) marked.wait = undefined;
    const element = mark('positions');
    markAdded();
    const box = changed && element && boxOf(element, true);
    if (box && !isInView(box, win)) revealElement(box, win, true);
  };

  /** By index in a list, in that order, the places of each item that the page shows. */
  type ShownItems = Map<number, number[][]>;

  /** A list item the editor moved: its tint starts once a render with its draft, or a newer one, is applied. */
  let move:
    | (Extract<HighlightMessage, { kind: 'moved' }> & {
        applied?: boolean;
        /** A probe made after that render has answered. */
        probed?: boolean | undefined;
        /** The place the tint is on. */
        place?: string;
        /** By index after the move, the places of the list's items that the page shows. Undefined when the positions
         *  are lost: the tint then waits for the next probe. */
        items?: ShownItems | undefined;
      })
    | undefined;

  /** Where the page map has an item with no field of its own on the page, such as a reference, which stands where the
   *  document it names stands. */
  const mapPlaces = (document: string, item: FieldPath): number[][] => {
    const { step, element } = pageMap().resolve(document, item);
    return element && (step === 'own' || step === 'later')
      ? [indexesOf(doc.body, element, childReader())]
      : [];
  };

  /** For each field of a list item, the place the last probe found it at. A script beside the item that holds the value is
   *  no part of the item. */
  const fieldPlacesOf = (document: string, item: FieldPath): number[][] =>
    Object.entries(tokens ?? {}).flatMap(([token, entry]) => {
      if (
        entry.document !== document ||
        !samePath(entry.path.slice(0, item.length), item)
      )
        return [];
      const place = located
        ?.get(token)
        ?.locators.find((one) => one.attribute !== 'alt' && !isApart(one));
      return place ? [place.indexes] : [];
    });

  /** The places of a list item: of its fields, or else the page map's, unless its positions are lost, when the map
   *  would still say what stood at each place before. */
  const placesOf = (document: string, item: FieldPath): number[][] => {
    const found = fieldPlacesOf(document, item);
    return found.length || invalidated ? found : mapPlaces(document, item);
  };

  /** The items of a list that the page shows now. One that renders nothing has no place, and is left out. */
  const shownItems = (document: string, list: FieldPath): ShownItems => {
    const node = pageMap().nearest({ document, path: list });
    const rows = [
      ...(node?.path.length === list.length ? node.children.keys() : []),
      ...Object.values(tokens ?? {}).flatMap(({ document: key, path }) =>
        key === document && samePath(path.slice(0, list.length), list)
          ? [path[list.length]]
          : [],
      ),
    ].map(Number);
    return new Map(
      [...new Set(rows)]
        .sort((a, b) => a - b)
        .flatMap((row) => {
          const places = placesOf(document, [...list, row]);
          return places.length ? [[row, places]] : [];
        }),
    );
  };

  /** The items that the page shows of a moved item's list, as they are once the move is applied: the places stay, and the
   *  items that show take them in their new order. A move that follows another before the positions are back starts from
   *  what that one left. */
  const itemsAfter = (
    document: string,
    path: FieldPath,
    from: number,
  ): ShownItems | undefined => {
    const list = path.slice(0, -1);
    const to = Number(path.at(-1));
    const before =
      move?.document === document && samePath(move.path.slice(0, -1), list)
        ? move.items
        : invalidated
          ? undefined
          : shownItems(document, list);
    if (!before) return undefined;
    const places = [...before.values()];
    return new Map(
      [...before.keys()]
        .map((row) =>
          row === from
            ? to
            : row - Number(row > from) + Number(row - Number(row > from) >= to),
        )
        .sort((a, b) => a - b)
        .map((row, index) => [row, places[index] as number[][]]),
    );
  };

  /** Puts the tint on the moved item, and brings the item into view. One that the page does not show has neither. */
  const tintMoved = (): void => {
    if (move?.applied !== true || outline === undefined) return;
    const { path, from, probed, place: last, items } = move;
    // The outline can load after the new positions have answered: the move is kept until both are there.
    if (probed) move = undefined;
    const [row, old] = [Number(path.at(-1)), Number(from.at(-1))];
    const own = items?.get(row);
    if (!items || !own) return;
    // Beside it: the item where it was, or the nearest one when none shows there.
    const rows = [...items.keys()];
    const at = rows.indexOf(row);
    const beside = items.get(old) ?? items.get(rows[at ? at - 1 : 1] as number);
    const place = outline.itemOf(own, beside ?? []);
    if (place === undefined || String(place) === last) return;
    const element = outline.tint(
      place,
      last === undefined ? row < old : undefined,
    );
    if (element === undefined) return;
    if (move) move.place = String(place);
    revealElement(element, win);
  };

  /** The list items added since the last save, as the newest render's draft names them. */
  let added: readonly AddedItem[] = [];

  /** Whether a field is of a new item that the preview leaves out, so that it has no place. With an item of the page at
   *  that place in the list, the path is that one's. */
  const isLeftOut = (document: string, path: FieldPath): boolean =>
    added.some(
      (item) =>
        item.mark === 'line' &&
        item.document === document &&
        samePath(path.slice(0, item.path.length), item.path) &&
        placesOf(document, item.path).length === 0,
    );

  /** Hands the outline where the added items are, once the positions are known: before that it takes its marks off,
   *  since the old places can be other items by now. */
  const markAdded = (): void => {
    outline?.added(
      (isKnown() ? added : []).flatMap((item) => {
        const { document, path, mark: kind } = item;
        if (!pageReads.includes(document)) return [];
        const row = Number(path.at(-1));
        const at = (index: number): number[][] =>
          placesOf(document, [...path.slice(0, -1), index]);
        // A line for a left-out item goes under the item above it, or with none over the one that has its place.
        const under = kind === 'line' && at(row - 1).length > 0;
        const mine = under ? row - 1 : row;
        const before = at(mine - 1);
        return {
          ...item,
          own: at(mine),
          other: before.length > 0 ? before : at(mine + 1),
          under,
        };
      }),
    );
  };

  const loadOutline = (): Promise<void> => {
    loading ??= deps.loadOutline().then(
      (module) => {
        outline = module.createOutline(
          win,
          boxOf,
          revealElement,
          elementAt,
          editClicks,
        );
      },
      () => {
        loading = undefined; // the next mark asks again
      },
    );
    return loading;
  };

  /** Takes in a render that landed: what it invalidates, and whether a probe is due. */
  const landed: ProbeBridge['rendered'] = (
    path,
    readDocuments,
    draft,
    html,
  ) => {
    // A site can change its path without a page load, and then no reset comes.
    if (path !== optionsPath) probeOptions = undefined;
    renderHtml = html;
    renderHashes = undefined;
    map = undefined;
    pageReads = readDocuments;
    const previousKey = currentKey;
    const previous = overlay.documents;
    const changed: string[] = [];
    // The first render of a page has nothing to compare with: what the editor remembered for it stays.
    let listOutdated = false;
    for (const [key, before, after] of valuePairs(previous, draft.documents))
      if (invalidatesDocument(key, before, after)) {
        changed.push(key);
        listOutdated ||= currentKey !== undefined;
      }
    // Such a change can turn on what a listed field shows, in its own document or in another, and a listed field has
    // no token to be found by. The next probe looks again.
    if (listOutdated) forgetExcluded();
    const nextKey = `${readBundleId() ?? ''}|${path}|${[...readDocuments].sort().join(',')}`;
    if (debug) console.info(`[preview-probe] key ${nextKey}`);
    if (changed.length > 0) {
      invalidateAllDocuments();
      structuralPending = true;
      // An in-flight probe answers for the old structure: discard it.
      if (probing) probeSeq += 1;
      cancelRetry();
      retryUsed = false;
    }
    overlay = {
      documents: draft.documents,
      media: draft.media,
      files: draft.files,
    };
    currentKey = nextKey;
    currentDraftId = draft.draftId;
    if (previousKey !== nextKey) {
      // A new page: its probe covers every document, so a pending re-probe
      // for the old page is moot.
      cancelStructural();
      cancelRetry();
      retryUsed = false;
      if (probing || nextKey !== lastProbedKey) probeNext();
      return;
    }
    if (nextKey !== lastProbedKey && !(probing && structuralPending)) {
      // A probe that is in flight for this page already answers for it.
      if (!probing || probingKey !== nextKey) probeNext();
      return;
    }
    if (structuralPending) scheduleStructuralReProbe();
  };

  return {
    handle(data) {
      outline?.hear(data);
      if (isEditClicksMessage(data)) {
        setEditClicks(data.on);
        return;
      }
      if (isScrollToMessage(data)) {
        // One request waits for a probe at a time, and each gets its answer: the editor waits for every one.
        release('scroll', true);
        // Whether any block of a body is in view is the click module's to say, so the request waits for it. After a load
        // that fails it is answered without.
        if (data.ifAway && !clicks && String(data.path) === 'body') {
          hold('scroll', (dropped) => {
            if (dropped) sendScroll(data.requestId, 'no');
            else scrollTo(data, true);
          });
          // A newer request can be held by the time the module is there: that one waits for its probe.
          const own = held.get('scroll');
          void loadClick().then(() => {
            if (held.get('scroll') === own) release('scroll');
          });
        } else if (editClicks && !data.ifAway)
          reveal.ask(data, () => scrollTo(data, true));
        else scrollTo(data, true);
        return;
      }
      if (isHighlightMessage(data)) {
        // A move has its own tint: it leaves the box of the field being edited as it is, and that box leaves it.
        if (data.kind === 'moved') {
          move = {
            ...data,
            items: itemsAfter(
              data.document,
              data.path,
              Number(data.from.at(-1)),
            ),
          };
          void loadOutline();
          return;
        }
        // The same field again (a tag that follows typing) keeps the box's state, so a burst of changes still flashes once.
        const again =
          data.kind === 'editing' &&
          marked?.document === data.document &&
          samePath(marked.path, data.path);
        // The click that this highlight answers gives the box its element. Another field or a field opened from the form gives
        // the box back the page map's place; the same field again keeps the element it has. The editor clears the mark on a
        // click and then marks the field that was clicked, so a clear while a click waits keeps the wait for that mark.
        const answered = pendingClick;
        const waiting = data.kind === 'none' && answered !== undefined;
        if (!waiting) pendingClick = undefined;
        clickedPlace = waiting
          ? clickedPlace
          : data.kind === 'editing' &&
              answered?.document === data.document &&
              samePath(answered.path, data.path)
            ? answered
            : data.kind === 'editing' && again
              ? clickedPlace
              : undefined;
        marked =
          data.kind === 'editing'
            ? {
                ...data,
                wait:
                  again && data.chosen && data.chosen !== marked?.chosen
                    ? 'render'
                    : again
                      ? marked?.wait
                      : undefined,
              }
            : undefined;
        // Before the box is put, so that it goes round what the site has opened.
        if (editClicks) reveal.mark(marked, waiting);
        // Clearing a mark that was never drawn loads nothing.
        if (marked !== undefined) {
          void loadOutline().then(() => mark(again ? undefined : 'field'));
          // The blocks of a body are the click module's to say.
          if (!clicks) void loadClick().then(() => mark('positions'));
        } else void loading?.then(() => mark('field'));
        return;
      }
      if (isFieldsMessage(data)) {
        asked = data.document;
        // While a probe is due, its answer says it.
        if (!isLost()) say?.();
        return;
      }
      if (isProbeOptionsMessage(data)) {
        probeOptions = data.options;
        optionsPath = currentPath();
      }
    },
    rendered(...render) {
      landed(...render);
      // Before the box is put: a left-out item has none.
      const items = render[2].added;
      added = Array.isArray(items) ? items : [];
      if (marked?.wait) {
        marked.wait = 'positions';
        if (!probeDue()) place();
      } else mark();
      // The outline is loaded for the first item to mark.
      if (added.length > 0 && !outline) void loadOutline().then(markAdded);
      else markAdded();
      const draftId = render[2].draftId;
      if (move && draftId !== undefined && draftId >= move.draftId) {
        move.applied = true;
        void loadOutline().then(tintMoved);
      }
    },
    drop(draftId) {
      if (move && draftId !== undefined && draftId >= move.draftId)
        move = undefined;
    },
    reset() {
      added = [];
      move = undefined;
      reveal.reset();
      outline?.end();
      marked = undefined;
      pendingClick = undefined;
      clickedPlace = undefined;
      mark('field');
      setEditClicks(false);
      release('scroll', true);
      probeOptions = undefined;
      located = undefined;
      tokens = undefined;
      renderHtml = undefined;
      probeHtml = '';
      renderHashes = undefined;
      invalidated = false;
      map = undefined;
      clicksOf = undefined;
      say = undefined;
      retryUsed = false;
      lastProbedKey = undefined;
      currentKey = undefined;
      currentDraftId = undefined;
      needsProbe = false;
      probingKey = undefined;
      cancelStructural();
      cancelRetry();
      probeSeq += 1;
    },
  };
}
