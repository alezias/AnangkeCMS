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
  type HighlightMessage,
  isEditClicksMessage,
  isFieldPath,
  isHighlightMessage,
  isObject,
  isPathLists,
  isProbeOptionsMessage,
  isScrollToMessage,
  type MediaInfo,
  type PageMessage,
  PROBE_KINDS,
  type ProbeOptions,
  type ProbeToken,
  type RenderResponse,
} from 'preview-protocol';

import type { aimClick, resolveClick } from './click.ts';
import { boxOf, isInView, revealElement } from './landing.ts';
import {
  buildLocators,
  elementHash,
  elementKey,
  excludeUnlocated,
  fold,
  hashPositions,
  indexesOf,
  isHidden,
  type LocatedField,
  type Locator,
  matchText,
  nearness,
  resolveLocator,
  samePath,
  showsProbeText,
  showsValue,
  visibleAncestor,
} from './locate.ts';
import type { createOutline, HoverAsk, Outline } from './outline.ts';
import { blockSignature, structuralChange, valuePairs } from './structure.ts';

/** How long the bridge waits on idle before a probe. Short: in the editor's frame the browser reports no idle time after
 *  a page change, so the wait is this limit, and clicks have no positions until the probe answers. */
const IDLE_TIMEOUT_MS = 100;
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
/** While the page takes clicks for editing, every element shows the crosshair, whatever the site sets, except the button of
 *  a file input, which keeps the arrow. */
const PICKER_POINTER_RULE =
  '*, *::before, *::after { cursor: crosshair !important } *::file-selector-button { cursor: default !important }';

type ScrollRequest = Extract<EditorMessage, { type: 'preview:scroll-to' }>;

/** What one probe answered, read and located, ready to install. */
interface ProbeAnswer {
  html: string;
  tokens: Record<string, ProbeToken>;
  located: Map<string, LocatedField>;
  shown: Shown;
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
  };
  let tokens: Record<string, ProbeToken> | undefined;
  /** The documents that the probe behind `tokens` was sent. */
  let probeDocuments: Record<string, unknown> = {};
  let located: Map<string, LocatedField> | undefined;
  let byLocator = new Map<string, Array<{ token: string; locator: Locator }>>();
  let scheduled = false;
  let probing = false;
  let probingKey: string | undefined;
  let needsProbe = false;
  let probeSeq = 0;
  let structuralPending = false;
  let structuralTimer: number | undefined;
  const invalidatedDocuments = new Set<string>();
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

  const rebuildIndex = (): void => {
    byLocator = new Map();
    for (const [token, field] of located ?? []) {
      if (invalidatedDocuments.has(tokens?.[token]?.document ?? '')) continue;
      for (const locator of field.locators) {
        const key = elementKey(locator.tagName, locator.indexes);
        const list = byLocator.get(key) ?? [];
        list.push({ token, locator });
        byLocator.set(key, list);
      }
    }
  };

  /** A structural, unmappable, image or block-signature change can move any
   *  element on the page, so it invalidates the locators of every document. */
  const invalidateAllDocuments = (): void => {
    for (const entry of Object.values(tokens ?? {}))
      invalidatedDocuments.add(entry.document);
    rebuildIndex();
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
  } =>
    isObject(value) &&
    typeof value.capped === 'boolean' &&
    isObject(value.tokens) &&
    Object.values(value.tokens).every(isProbeToken) &&
    (value.skipped === undefined || isPathLists(value.skipped));

  const isMarkdownDocument = (
    value: unknown,
  ): value is { data: Record<string, unknown>; body: string } =>
    isObject(value) && isObject(value.data) && typeof value.body === 'string';

  const childOf = (parent: unknown, part: string | number): unknown =>
    typeof parent === 'object' && parent !== null && Object.hasOwn(parent, part)
      ? (parent as Record<string | number, unknown>)[part]
      : undefined;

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
    let value: unknown = overlay.documents[token.document];
    if (value === undefined) return asProbed();
    let probed: unknown = probeDocuments[token.document];
    for (const part of token.path) {
      const parent: unknown = value;
      value = childOf(parent, part);
      probed = childOf(probed, part);
      if (value === undefined) return !Array.isArray(parent);
    }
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

  /** The element at a position, when it can be trusted. */
  const trustedElement = (
    locator: Locator,
    token: ProbeToken,
  ): Element | undefined => {
    const element = resolveLocator(doc, locator);
    return element && trusted(element, locator, token) ? element : undefined;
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

  /** Groups each token's field path per document: the allocated paths, where the page located them (body or head), and
   *  the landmarks of the ones in the body. An allocated token the page did not locate is still listed, so the editor can
   *  tell it from no token. A field without a position is listed as relative when a relative of it is in the body. When a
   *  relative is only in the head, the field is not listed as allocated, so nothing says that the page does not show it.
   *  Any other field the probe names as skipped is listed as that, and then never as allocated. */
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
    const fields = new Map<
      string,
      {
        document: string;
        path: FieldPath;
        locators: Locator[];
        head: boolean;
        skipped: boolean;
      }
    >();
    const fieldOf = (document: string, path: FieldPath) => {
      const key = JSON.stringify([document, path]);
      const field = fields.get(key) ?? {
        document,
        path,
        locators: [],
        head: false,
        skipped: false,
      };
      fields.set(key, field);
      return field;
    };
    for (const [token, { document, path }] of Object.entries(nextTokens)) {
      const field = fieldOf(document, path);
      const found = nextLocated.get(token);
      field.locators.push(...(found?.locators ?? []));
      field.head ||= found?.head === true;
    }
    for (const [document, paths] of Object.entries(skipped))
      for (const path of paths) fieldOf(document, path).skipped = true;

    const grouped = new Map<
      string,
      Shown[string] & { allocated: FieldPath[] }
    >();
    for (const { document, path, locators, head } of fields.values()) {
      const entry = grouped.get(document) ?? {
        body: [],
        head: [],
        allocated: [],
      };
      grouped.set(document, entry);
      if (locators.length > 0) entry.body.push(path);
      else if (head) entry.head.push(path);
      for (const landmark of new Set(locators.map((item) => item.landmark)))
        if (landmark) {
          entry.landmarks ??= {};
          add(entry.landmarks, landmark, path);
        }
    }
    const markdown = new Set(
      Object.values(nextTokens)
        .filter((token) => token.frontmatter)
        .map((token) => token.document),
    );
    for (const { document, path, locators, head, skipped } of fields.values()) {
      const entry = grouped.get(document);
      if (entry === undefined) continue;
      const near = (paths: FieldPath[]): boolean =>
        paths.some(
          (other) => nearness(path, other, markdown.has(document)) > 0,
        );
      const placed = head || locators.length > 0;
      const relative = !placed && near(entry.body);
      if (relative) add(entry, 'relative', path);
      else if (!placed && skipped) add(entry, 'skipped', path);
      if (placed || (!skipped && (relative || !near(entry.head))))
        entry.allocated.push(path);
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
      invalidatedDocuments.size === 0 ||
      retryUsed ||
      scheduled ||
      probing ||
      structuralTimer !== undefined
    )
      return;
    retryTimer = win.setTimeout(() => {
      retryTimer = undefined;
      if (invalidatedDocuments.size > 0) probeNext();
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
    const { documents, media } = overlay;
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
      const { html, probe } = JSON.parse(text) as RenderResponse;
      if (!isProbeResult(probe)) return undefined;
      const located = buildLocators(win, html, probe.tokens);
      return {
        html,
        tokens: probe.tokens,
        located,
        shown: groupShown(probe.tokens, located, probe.skipped),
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
      probeHtml = answer.html;
      probeDocuments = documents;
      renderHashes = undefined;
      // Only a complete successful answer ends the invalidation and its retry. It covers every document.
      invalidatedDocuments.clear();
      failedKey = '';
      rebuildIndex();
      sendShown(path, answer.shown, !answer.capped, draftId);
      retryUsed = false;
      cancelRetry();
      settle(true);
      place();
      // New positions put the tint right, and after them the move is done with.
      if (move) move.probed = move.applied;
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

  const fieldAt = (
    element: Element,
    caret: CaretPosition | null | undefined,
    hit?: (at: Element) => void,
  ) =>
    tokens &&
    clicks?.resolveClick(
      {
        body: doc.body,
        tokens,
        located,
        invalidated: invalidatedDocuments,
        at: (node) =>
          byLocator.get(elementKey(node.tagName, indexesOf(doc.body, node))),
        trusted,
        trustedElement,
      },
      element,
      caret,
      hit,
    );

  /** What a click at a point says, but for the field, and the element it is aimed at. */
  const aimAt = (target: Element, x: number, y: number) => {
    const { element = target, ...aimed } = clicks?.aimClick(target, x, y) ?? {};
    const text = fold(element.textContent).slice(0, 200);
    const click = {
      type: 'preview:click' as const,
      text,
      tag: element.tagName,
      x,
      y,
      target: element.closest('img,picture,svg,video')
        ? 'image'
        : text
          ? 'text'
          : 'other',
      ...aimed,
    } satisfies PageMessage;
    return [element, click] as const;
  };

  /** The question for a resting pointer: the field a click there would open, when its position is known. A click that
   *  would search for its text asks nothing. */
  const hover: HoverAsk = (target, x, y) => {
    if (!editClicks) return undefined;
    let [at, click] = aimAt(target, x, y);
    const field = fieldAt(at, undefined, (node) => {
      at = node;
    });
    if (field === undefined) return undefined;
    send({ ...click, ...field, type: 'preview:hover' });
    return { at, ...field };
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
    const { clientX: x, clientY: y } = event as MouseEvent;
    // Read now: the page can scroll before a held click is answered.
    const caret = doc.caretPositionFromPoint?.(x, y);
    const answer = (): void => {
      // Of the clicks that wait for a probe only the last counts.
      release('click', true);
      const [element, click] = aimAt(target as Element, x, y);
      const reply = (field?: ReturnType<typeof fieldAt>): void => {
        send({ ...click, ...field });
      };
      const field = fieldAt(element, caret);
      // Without the click module no probe can make a click's answer better.
      if (field === undefined && clicks) askAgain();
      if (field === undefined && clicks && probeDue()) {
        // Only new positions are worth a second look: the old ones have given their answer.
        const seen = located;
        hold('click', (dropped) => {
          if (!dropped)
            reply(located === seen ? undefined : fieldAt(element, caret));
        });
      } else reply(field);
    };
    // A click overtakes a scroll request. Now, so one that comes after this click still stands.
    release('scroll', true);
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

  // The crosshair is a constructed sheet among the page's adopted sheets, so it reaches the light DOM and leaves
  // with edit-clicks. Sheets the site adopted itself are kept as they are.
  let pickerSheet: CSSStyleSheet | undefined;
  const setPickerPointer = (on: boolean): void => {
    if (!('adoptedStyleSheets' in doc)) return;
    if (pickerSheet === undefined) {
      pickerSheet = new win.CSSStyleSheet();
      pickerSheet.replaceSync(PICKER_POINTER_RULE);
    }
    const others = doc.adoptedStyleSheets.filter(
      (adopted) => adopted !== pickerSheet,
    );
    doc.adoptedStyleSheets = on ? [...others, pickerSheet] : others;
  };

  const setEditClicks = (on: boolean): void => {
    if (editClicks === on) return;
    if (on) {
      doc.addEventListener('click', onClick, true);
      doc.addEventListener('pointermove', onPointer, true);
      editClicks = true;
      setPickerPointer(true);
      void loadClick();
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
    }
  };

  /** The element on the page that shows a token's field, if one can be trusted. After a change of structure the text the
   *  field had can stand at another item, so it is not looked for while a probe is due. A position that does not hold is
   *  passed over, not forgotten: the page can show its text there again. */
  const elementOf = (token: string, entry: ProbeToken): Element | undefined => {
    const field = located?.get(token);
    if (field === undefined) return undefined;
    if (!invalidatedDocuments.has(entry.document)) {
      // An image's alt that repeats a text comes after it: a title shows as its heading, not as the picture above it.
      for (const locator of [...field.locators].sort(
        (a, b) => Number(a.attribute === 'alt') - Number(b.attribute === 'alt'),
      )) {
        const element = trustedElement(locator, entry);
        if (element) return element;
      }
    } else if (probeDue()) return undefined;
    if (
      (entry.kind === 'string' || entry.kind === 'link') &&
      field.text !== undefined
    ) {
      const matches = matchText(doc, field.text);
      if (matches.length === 1) return matches[0];
    }
    return undefined;
  };

  const sendScroll = (
    requestId: number,
    found: 'yes' | 'hidden' | 'no',
    via?: 'self' | 'head' | 'relative',
  ): void => {
    send({
      type: 'preview:scroll-result',
      requestId,
      found,
      ...(via && { via }),
    });
  };

  /** The element that shows a field, and how it was found: the field itself, or, with `relative`, the nearest field of
   *  the same list item or group that the page shows; `shared` is then the path of the part both are in. `head` says that the field is in the head only. After a structural
   *  change the paths of a document can name other items, so no relative is used until the next probe. */
  const find = (
    document: string,
    path: FieldPath,
    relative: boolean,
  ): {
    element?: Element;
    via?: 'self' | 'head' | 'relative' | undefined;
    shared?: FieldPath;
  } => {
    const stale = invalidatedDocuments.has(document);
    // More than any relative can have.
    const own = path.length + 1;
    const near = (entry: ProbeToken): number => {
      if (entry.document !== document) return 0;
      if (samePath(entry.path, path)) return own;
      return relative && !stale
        ? nearness(path, entry.path, entry.frontmatter)
        : 0;
    };
    let via: 'head' | undefined;
    for (const [token, entry] of Object.entries(tokens ?? {}).sort(
      ([, a], [, b]) => near(b) - near(a),
    )) {
      const depth = near(entry);
      const self = depth === own;
      if (depth === 0 || (!self && via)) break;
      const element = elementOf(token, entry);
      if (element)
        return self
          ? { element, via: 'self' }
          : { element, via: 'relative', shared: path.slice(0, depth) };
      if (self && located?.get(token)?.head) via = 'head';
    }
    return { via };
  };

  /** Brings a field into view and answers how it was found. A field that is only in the head moves nothing. With `wait`,
   *  a request that the next probe may answer better is held for it. */
  const scrollTo = (request: ScrollRequest, wait: boolean): void => {
    const { requestId, document, path, relative, ifAway, chosen } = request;
    // The choice has just changed: the next positions move the page, and these are still the old ones.
    if (ifAway && marked?.wait && marked.chosen === chosen) {
      sendScroll(requestId, 'yes');
      return;
    }
    const found = find(document, path, relative);
    // A list item or group asked for as itself has no token: what holds its fields stands for it.
    const part =
      relative || found.element ? undefined : holderOf(document, path);
    const at =
      chosen === undefined ? undefined : markedElement(document, path, chosen);
    const element = at?.element ?? found.element ?? part;
    const via = at?.element
      ? at.relative
        ? 'relative'
        : 'self'
      : part
        ? 'self'
        : found.via;
    // Not found, or a relative was not looked for.
    if (
      wait &&
      !element &&
      (!via || (relative && invalidatedDocuments.has(document)))
    ) {
      askAgain();
      if (probeDue()) {
        hold('scroll', (dropped) => {
          if (dropped) sendScroll(requestId, 'no');
          else scrollTo(request, false);
        });
        return;
      }
    }
    const hidden = element ? (at?.hidden ?? isHidden(element)) : via === 'head';
    const target =
      element && boxOf(hidden ? visibleAncestor(element) : element, true);
    // With `ifAway`, a page that shows any part of what the mark goes round stays where it is.
    const seen =
      ifAway &&
      target &&
      boxOf(markedElement(document, path, chosen).element ?? target, true);
    if (target && !(seen && isInView(seen, win)))
      revealElement(target, win, part !== undefined || !!at?.element);
    sendScroll(requestId, hidden ? 'hidden' : element ? 'yes' : 'no', via);
  };

  /** The smallest element that holds all of these. */
  const holding = (inside: Element[]): Element | undefined => {
    let holder = inside[0] ?? null;
    while (holder && !inside.every((element) => holder?.contains(element)))
      holder = holder.parentElement;
    return holder ?? undefined;
  };

  /** The elements of the located fields of a document inside a list item or an object, or, with `inside` false, of those
   *  outside it. */
  const elementsOf = (
    document: string,
    path: FieldPath,
    inside = true,
  ): Element[] =>
    Object.entries(tokens ?? {}).flatMap(([token, entry]) =>
      entry.document === document &&
      samePath(entry.path.slice(0, path.length), path) === inside
        ? (elementOf(token, entry) ?? [])
        : [],
    );

  /** The smallest element that holds every located field inside a list item or an object. */
  const holderOf = (document: string, path: FieldPath): Element | undefined =>
    holding(elementsOf(document, path));

  /** For each located field of a document, the elements that show it, in page order. All its positions count, since a
   *  page can show a document in several places. An image's alt does not: it repeats a text that is beside it. */
  const shownAt = (document: string): Element[][] => {
    const fields = new Map<string, Element[]>();
    for (const [token, entry] of Object.entries(tokens ?? {})) {
      if (entry.document !== document || invalidatedDocuments.has(document))
        continue;
      for (const locator of located?.get(token)?.locators ?? []) {
        const element =
          locator.attribute !== 'alt' && trustedElement(locator, entry);
        if (!element) continue;
        const key = String(entry.path);
        fields.set(key, [...(fields.get(key) ?? []), element]);
      }
    }
    return Array.from(fields.values(), (list) =>
      list.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)),
    );
  };

  /** Where the page shows the document that the field at `path` names: from what holds the fields of the list item or
   *  group the field is in, outwards, the first element that shows the document, and in it the first showing. The search
   *  does not reach a field of the document outside the field's outermost list item, or outside the group when no list is
   *  around. A field that is in neither starts from what holds the document's own fields. A list item with no text takes
   *  the document's place when the page has only one. */
  const chosenElement = (
    document: string,
    path: FieldPath,
    chosen: string,
  ): Element | undefined => {
    const fields = shownAt(chosen);
    const { shared } = find(document, path, true);
    const from =
      shared ?? (path.some((key) => typeof key === 'number') ? undefined : []);
    let part = from && holderOf(document, from);
    if (from && part) {
      const item = from.findIndex((key) => typeof key === 'number') + 1;
      const outside = elementsOf(
        document,
        from.slice(0, item || from.length),
        false,
      );
      for (
        ;
        part && !outside.some((element) => part?.contains(element));
        part = part.parentElement ?? undefined
      ) {
        const first = fields.flatMap(
          (list) => list.find((element) => part?.contains(element)) ?? [],
        );
        if (first.length) return holding(first);
      }
      return undefined;
    }
    return !shared && fields.every((list) => new Set(list).size === 1)
      ? holding(fields.flat())
      : undefined;
  };

  /** The element the mark goes round: the field's own, or what holds the fields of a list item or group. For a field
   *  found through a relative it holds the whole part both are in, so the box says no text is that field's. A box around
   *  the whole page would mark nothing. */
  const markedElement = (
    document: string,
    path: FieldPath,
    chosen?: string,
  ): {
    element: Element | undefined;
    relative: boolean;
    hidden: boolean;
  } => {
    let element =
      (chosen && chosenElement(document, path, chosen)) ||
      find(document, path, false).element ||
      holderOf(document, path);
    let relative = false;
    if (!element) {
      const { shared } = find(document, path, true);
      element = shared && holderOf(document, shared);
      relative = true;
    }
    const hidden = !!element && isHidden(element);
    if (element && hidden) element = visibleAncestor(element);
    return {
      element: element === doc.body ? undefined : element,
      relative,
      hidden,
    };
  };

  /** The field the editor has marked, and the box that marks it: loaded on the first mark. `tag` is the text of its tag. */
  let marked:
    | {
        document: string;
        path: FieldPath;
        tag?: string;
        chosen?: string;
        /** The choice changed: the box stays where it is until the positions of a render after that are known. */
        wait?: 'render' | 'positions' | undefined;
      }
    | undefined;
  let outline: Outline | undefined;
  let loading: Promise<void> | undefined;

  /** Puts the box on the marked field, and its tag when the field was found through a relative. */
  const mark = (why?: 'field' | 'positions'): Element | undefined => {
    if (marked?.wait) return undefined;
    const found =
      marked && markedElement(marked.document, marked.path, marked.chosen);
    outline?.show(
      found?.element,
      why,
      found?.relative ? marked?.tag : undefined,
    );
    // A field with no place and no section: its tag stands alone on the corner, once the page reads its document. Its
    // positions are known once a probe has answered for the render (`located`), with none due; the outline waits for
    // them only for a new field.
    outline?.corner(
      found?.element === undefined &&
        marked?.tag !== undefined &&
        pageReads.includes(marked.document)
        ? marked.tag
        : undefined,
      located !== undefined && lastProbedKey === currentKey && !probeDue(),
      why,
    );
    return found?.element;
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

  /** A list item the editor moved: its tint starts once a render with its draft, or a newer one, is applied. */
  let move:
    | (Extract<HighlightMessage, { kind: 'moved' }> & {
        applied?: boolean;
        /** A probe made after that render has answered. */
        probed?: boolean | undefined;
        /** The place the tint is on. */
        place?: string;
      })
    | undefined;

  /** For each field of a list item, the place the last probe found it at. */
  const placesOf = (document: string, item: FieldPath): number[][] =>
    Object.entries(tokens ?? {}).flatMap(([token, entry]) => {
      if (
        entry.document !== document ||
        !samePath(entry.path.slice(0, item.length), item)
      )
        return [];
      const place = located
        ?.get(token)
        ?.locators.find(({ attribute }) => attribute !== 'alt');
      return place ? [place.indexes] : [];
    });

  /** Puts the tint on the moved item, and brings the item into view. */
  const tintMoved = (): void => {
    if (move?.applied !== true || outline === undefined) return;
    const { document, path, from, probed, place: last } = move;
    // The outline can load after the new positions have answered: the move is kept until both are there.
    if (probed) move = undefined;
    const place = outline.itemOf(
      placesOf(document, path),
      placesOf(document, from),
    );
    if (place === undefined || String(place) === last) return;
    const element = outline.tint(
      place,
      last === undefined
        ? Number(path.at(-1)) < Number(from.at(-1))
        : undefined,
    );
    if (element === undefined) return;
    if (move) move.place = String(place);
    revealElement(element, win);
  };

  /** The list items added since the last save, as the newest render's draft names them. */
  let added: readonly AddedItem[] = [];

  /** Hands the outline where the added items are, once the positions are known: before that it takes its marks off,
   *  since the old places can be other items by now. */
  const markAdded = (): void => {
    const known =
      located !== undefined && lastProbedKey === currentKey && !probeDue();
    outline?.added(
      (known ? added : []).flatMap((item) => {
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
        outline = module.createOutline(win, boxOf, revealElement, editClicks);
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
    overlay = { documents: draft.documents, media: draft.media };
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
        // One request waits at a time, and each gets its answer: the editor waits for every one.
        release('scroll', true);
        scrollTo(data, true);
        return;
      }
      if (isHighlightMessage(data)) {
        // A move has its own tint: it leaves the box of the field being edited as it is, and that box leaves it.
        if (data.kind === 'moved') {
          move = data;
          void loadOutline();
          return;
        }
        // The same field again (a tag that follows typing) keeps the box's state, so a burst of changes still flashes once.
        const again =
          data.kind === 'editing' &&
          marked?.document === data.document &&
          samePath(marked.path, data.path);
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
        // Clearing a mark that was never drawn loads nothing.
        if (marked !== undefined)
          void loadOutline().then(() => mark(again ? undefined : 'field'));
        else void loading?.then(() => mark('field'));
        return;
      }
      if (isProbeOptionsMessage(data)) {
        probeOptions = data.options;
        optionsPath = currentPath();
      }
    },
    rendered(...render) {
      landed(...render);
      if (marked?.wait) {
        marked.wait = 'positions';
        if (!probeDue()) place();
      } else mark();
      const items = render[2].added;
      added = Array.isArray(items) ? items : [];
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
      outline?.end();
      marked = undefined;
      mark('field');
      setEditClicks(false);
      release('scroll', true);
      probeOptions = undefined;
      located = undefined;
      tokens = undefined;
      renderHtml = undefined;
      probeHtml = '';
      renderHashes = undefined;
      invalidatedDocuments.clear();
      rebuildIndex();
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
