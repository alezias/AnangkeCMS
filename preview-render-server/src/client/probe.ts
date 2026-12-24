// The click-to-field probe bridge. It schedules a probe render on idle after a
// page changes, builds the locators from the probe's answer, answers the
// editor's scroll-to and edit-clicks messages, and sends preview:click for a
// click while edit-clicks is on, with the crosshair pointer shown then. Loaded
// lazily from bridge.ts, so its locate code (locate.ts) stays out of the bridge
// entry's size budget.
import {
  type FieldPath,
  isEditClicksMessage,
  isProbeOptionsMessage,
  isScrollToMessage,
  type MediaInfo,
  type PageMessage,
  PROBE_KINDS,
  type ProbeKind,
  type ProbeOptions,
  type ProbeToken,
  type RenderResponse,
} from 'preview-protocol';

import { revealElement } from './landing.ts';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
  isHidden,
  type LocatedField,
  type Locator,
  matchText,
  resolveLocator,
  samePath,
  showsProbeText,
  showsValue,
  visibleAncestor,
} from './locate.ts';
import { blockSignature, structuralChange } from './structure.ts';

/** How long the bridge waits on idle before a probe. Short: in the editor's frame the browser reports no idle time after
 *  a page change, so the wait is this limit, and clicks have no positions until the probe answers. */
const IDLE_TIMEOUT_MS = 100;
/** How long the bridge waits on a probe's answer. */
const PROBE_TIMEOUT_MS = 5000;
/** The answers of a page that threw, or was not found, with the probe's values in it. The other failures (a busy or
 *  stopped worker, a draft that does not fit the schema) say nothing about the values. */
const PAGE_FAILED = [404, 500];
const PROBE_RETRY_DELAY_MS = 5000;
/** The minimum wait after the last draft before a structural re-probe. */
const RE_PROBE_DELAY_MS = 1000;
/** While the page takes clicks for editing, every element shows the crosshair, whatever the site sets. */
const PICKER_POINTER_RULE =
  '*, *::before, *::after { cursor: crosshair !important }';

/** What `preview:shown` says of each document. */
type Shown = Extract<PageMessage, { type: 'preview:shown' }>['documents'];

export interface ProbeBridge {
  /** A message from the editor that is not a draft: edit-clicks or scroll-to. */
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
    },
    html?: string,
  ): void;
  /** A navigation replaced the page: drop the locators and the click listener. */
  reset(): void;
}

/** Whether two locators point at the same tag, attribute and index chain. */
export function sameLocator(a: Locator, b: Locator): boolean {
  return (
    a.tagName === b.tagName &&
    a.attribute === b.attribute &&
    a.indexes.length === b.indexes.length &&
    a.indexes.every((value, index) => value === b.indexes[index])
  );
}

export function startProbe(deps: {
  win: Window & typeof globalThis;
  send: (message: PageMessage) => void;
  currentPath: () => string;
  frame: string;
  /** The bundle the page was built from, when known: a new bundle is a new page for the probe. */
  bundleId?: string | (() => string | null);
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
  /** The last click made while a probe was due or running: it is answered when the probe is. */
  let held: { path: string; timer: number; send(): void } | undefined;
  let lastProbedKey: string | undefined;
  let currentKey: string | undefined;
  /** The draftId of the render that set `currentKey`: a probe echoes the one it started with. */
  let currentDraftId: number | undefined;
  let overlay = {
    documents: {} as Record<string, unknown>,
    media: {} as Record<string, MediaInfo>,
  };
  let tokens: Record<string, ProbeToken> | undefined;
  let located: Map<string, LocatedField> | undefined;
  let byLocator = new Map<string, Array<{ token: string; locator: Locator }>>();
  let scheduled = false;
  let probing = false;
  let probingKey: string | undefined;
  let needsProbe = false;
  let probeSeq = 0;
  let structuralPending = false;
  let structuralTimer: number | undefined;
  let invalidatedDocuments = new Set<string>();
  let retryTimer: number | undefined;
  let retryUsed = false;

  /** The HTML of the render that landed last, and the hash of the text it has at each located position. The hashes
   *  are made on the first check after a render or a probe and dropped with either, so typing costs nothing here. */
  let renderHtml: string | undefined;
  let probeHtml = '';
  let renderHashes: Map<string, number> | undefined;

  const buildIndex = (
    nextLocated: Map<string, LocatedField> | undefined,
    nextInvalidated: ReadonlySet<string>,
    nextTokens: Record<string, ProbeToken> | undefined,
  ): Map<string, Array<{ token: string; locator: Locator }>> => {
    const index = new Map<string, Array<{ token: string; locator: Locator }>>();
    if (nextLocated === undefined) return index;
    for (const [token, field] of nextLocated) {
      if (nextInvalidated.has(nextTokens?.[token]?.document ?? '')) continue;
      for (const locator of field.locators) {
        const key = elementKey(locator.tagName, locator.indexes);
        const list = index.get(key) ?? [];
        list.push({ token, locator });
        index.set(key, list);
      }
    }
    return index;
  };

  const rebuildIndex = (): void => {
    byLocator = buildIndex(located, invalidatedDocuments, tokens);
  };

  const dropLocator = (token: string, locator: Locator): void => {
    const field = located?.get(token);
    if (field === undefined) return;
    const index = field.locators.findIndex((item) =>
      sameLocator(item, locator),
    );
    if (index < 0) return;
    field.locators.splice(index, 1);
    rebuildIndex();
  };

  /** A structural, unmappable, image or block-signature change can move any
   *  element on the page, so it invalidates the locators of every document. */
  const invalidateAllDocuments = (): void => {
    const documents: string[] = [];
    for (const entry of Object.values(tokens ?? {}))
      documents.push(entry.document);
    const nextInvalidated = new Set(invalidatedDocuments);
    for (const document of documents) nextInvalidated.add(document);
    const nextIndex = buildIndex(located, nextInvalidated, tokens);
    invalidatedDocuments = nextInvalidated;
    byLocator = nextIndex;
  };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

  const isProbeKind = (value: unknown): value is ProbeKind =>
    PROBE_KINDS.some((kind) => kind === value);
  const isProbePath = (value: unknown): value is FieldPath =>
    Array.isArray(value) &&
    value.every((part) => typeof part === 'string' || typeof part === 'number');
  const isProbeToken = (value: unknown): value is ProbeToken =>
    isRecord(value) &&
    typeof value.document === 'string' &&
    isProbePath(value.path) &&
    isProbeKind(value.kind);
  const isProbeResult = (
    value: unknown,
  ): value is {
    readonly tokens: Record<string, ProbeToken>;
    readonly capped: boolean;
    readonly skipped?: Record<string, FieldPath[]>;
  } =>
    isRecord(value) &&
    typeof value.capped === 'boolean' &&
    isRecord(value.tokens) &&
    Object.values(value.tokens).every(isProbeToken) &&
    (value.skipped === undefined ||
      (isRecord(value.skipped) &&
        Object.values(value.skipped).every(
          (paths) => Array.isArray(paths) && paths.every(isProbePath),
        )));

  const isMarkdownDocument = (
    value: unknown,
  ): value is { data: Record<string, unknown>; body: string } =>
    isRecord(value) && isRecord(value.data) && typeof value.body === 'string';

  /** Whether the element shows the token's value in the draft. A document that is not in the draft has no value here,
   *  so a string or a link is compared with what the probe had at the position: the tokens themselves can change the order
   *  of a sorted list. That text is never old, since a document that leaves the draft starts a new probe. A number cannot
   *  be compared, because the probe replaced it, so it passes. A field the draft does not set (the schema fills it) passes. A list item past the end was removed: it fails. */
  const showsDraftValue = (
    element: Element,
    token: ProbeToken,
    locator: Locator,
  ): boolean => {
    let value: unknown = overlay.documents[token.document];
    if (value === undefined)
      return (
        token.kind === 'number' || showsProbeText(element, token.kind, locator)
      );
    for (const part of token.path) {
      const parent: unknown = value;
      value =
        typeof parent === 'object' &&
        parent !== null &&
        Object.hasOwn(parent, part)
          ? (parent as Record<string | number, unknown>)[part]
          : undefined;
      if (value === undefined) return !Array.isArray(parent);
    }
    return showsValue(element, token.kind, value, locator.attribute);
  };

  /** Whether the page still shows what the last render has at a position: the element has the tag name the probe saw
   *  (the caller checked it), and its text hashes to the text of the same chain in that render's HTML. Both sides are
   *  rendered text, so formatting inside a value cannot break it, and each render replaces it. It fails when a script
   *  moved or changed the element after the render: the chain then reaches another element or other text.
   *  The field's draft value is compared too, since a new render can put another field at the same position.
   *  An image or a Markdown block relies on the tag name alone: its element is a container, and a script that adds
   *  text inside it (a copy button in a code block) would otherwise fail it after every probe. */
  const trusted = (
    element: Element,
    locator: Locator,
    token: ProbeToken,
  ): boolean => {
    if (token.kind === 'image' || token.kind === 'markdown') return true;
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
    return (
      renderHashes.get(elementKey(locator.tagName, locator.indexes)) ===
        elementHash(element) && showsDraftValue(element, token, locator)
    );
  };

  interface ValueChange {
    path: FieldPath;
    before: unknown;
    after: unknown;
  }

  const collectChanges = (
    before: unknown,
    after: unknown,
    path: FieldPath,
    changes: ValueChange[],
  ): void => {
    if (Array.isArray(before) && Array.isArray(after)) {
      for (let index = 0; index < before.length; index++)
        collectChanges(before[index], after[index], [...path, index], changes);
      return;
    }
    if (isRecord(before) && isRecord(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys)
        collectChanges(
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined,
          [...path, key],
          changes,
        );
      return;
    }
    if (!Object.is(before, after)) changes.push({ path, before, after });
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
    const changes: ValueChange[] = [];
    collectChanges(before, after, [], changes);
    if (changes.length === 0) return false;
    const kinds = new Map<string, ProbeToken['kind']>();
    for (const entry of Object.values(tokens ?? {}))
      if (entry.document === document)
        kinds.set(JSON.stringify(entry.path), entry.kind);
    if (tokens === undefined) {
      return changes.some(
        (change) =>
          typeof change.before !== 'string' || typeof change.after !== 'string',
      );
    }
    for (const change of changes) {
      const path = change.path;
      const kind = kinds.get(JSON.stringify(path));
      if (kind === undefined) {
        if (markdown && path.length === 1 && path[0] === 'body') {
          if (
            blockSignature(String(change.before ?? '')) !==
            blockSignature(String(change.after ?? ''))
          )
            return true;
          continue;
        }
        return true;
      }
      if (kind === 'string' || kind === 'link') continue;
      if (kind === 'image') return true;
      if (kind === 'markdown') {
        if (
          typeof change.before !== 'string' ||
          typeof change.after !== 'string' ||
          blockSignature(change.before) !== blockSignature(change.after)
        )
          return true;
        continue;
      }
      return true;
    }
    return false;
  };

  /** The chain of child-element indexes from body to an element. */
  const indexesOf = (element: Element): number[] => {
    const chain: number[] = [];
    let node: Element = element;
    while (node !== doc.body) {
      const parent = node.parentElement;
      if (parent === null) return [];
      const index = Array.prototype.indexOf.call(parent.children, node);
      if (index < 0) return [];
      chain.push(index);
      node = parent;
    }
    return chain.reverse();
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

  /** Groups each token's field path per document: the allocated paths, and where the page located them (body or
   *  head). An allocated token the page did not locate is still listed, so the editor can tell it from no token. A field
   *  the probe names as skipped is listed as that when it was not located, and then never as allocated. */
  const groupShown = (
    nextTokens: Record<string, ProbeToken>,
    nextLocated: Map<string, LocatedField>,
    skipped: Record<string, FieldPath[]> = {},
  ): Shown => {
    const grouped = new Map<
      string,
      Shown[string] & { allocated: FieldPath[] }
    >();
    const entryOf = (document: string) => {
      const entry = grouped.get(document) ?? {
        body: [],
        head: [],
        allocated: [],
      };
      grouped.set(document, entry);
      return entry;
    };
    const keyOf = (document: string, path: FieldPath): string =>
      JSON.stringify([document, path]);
    const unknown = new Map<string, [string, FieldPath]>();
    for (const [document, paths] of Object.entries(skipped))
      for (const path of paths)
        unknown.set(keyOf(document, path), [document, path]);
    for (const [token, { document, path }] of Object.entries(nextTokens)) {
      const entry = entryOf(document);
      const field = nextLocated.get(token);
      const where = field?.head
        ? 'head'
        : field?.locators.length
          ? 'body'
          : undefined;
      const key = keyOf(document, path);
      if (where !== undefined) {
        entry[where].push(path);
        unknown.delete(key);
      }
      if (!unknown.has(key)) entry.allocated.push(path);
    }
    for (const [document, path] of unknown.values()) {
      const entry = entryOf(document);
      entry.skipped = [...(entry.skipped ?? []), path];
    }
    return Object.fromEntries(grouped);
  };

  const cancelStructural = (): void => {
    if (structuralTimer !== undefined) {
      win.clearTimeout(structuralTimer);
      structuralTimer = undefined;
    }
    structuralPending = false;
  };

  const cancelRetry = (): void => {
    if (retryTimer !== undefined) {
      win.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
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
      if (invalidatedDocuments.size === 0) return;
      if (probing) {
        needsProbe = true;
        return;
      }
      schedule();
    }, PROBE_RETRY_DELAY_MS);
    retryUsed = true;
  };

  /** Coalesces a structural draft change into one idle re-probe, at least one
   *  second after the last draft. A later draft resets the wait. */
  const scheduleStructuralReProbe = (): void => {
    if (structuralTimer !== undefined) {
      win.clearTimeout(structuralTimer);
      structuralTimer = undefined;
    }
    structuralTimer = win.setTimeout(() => {
      structuralTimer = undefined;
      if (!structuralPending) return;
      structuralPending = false;
      if (probing) {
        needsProbe = true;
        return;
      }
      schedule();
    }, RE_PROBE_DELAY_MS);
  };

  const dropHeld = (): void => {
    if (held !== undefined) win.clearTimeout(held.timer);
    held = undefined;
  };

  /** Answers the held click with what is known now. A click on a page that is gone is dropped. */
  const answerHeld = (): void => {
    const click = held;
    dropHeld();
    if (click?.path === currentPath()) click.send();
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
      if (!scheduled && structuralTimer === undefined) answerHeld();
    };
    const fail = (): void => {
      if (settled) return;
      // A failure of a page that has moved on is moot: the newer page still owes its probe.
      if (id === probeSeq && key === currentKey)
        sendShown(path, {}, false, draftId);
      settle(false);
      scheduleRetry();
    };
    let timeoutId: number | undefined;
    const { documents, media } = overlay;
    let options = probeOptions;
    const ask = async (): Promise<[Response, string]> => {
      timeoutId = win.setTimeout(fail, PROBE_TIMEOUT_MS);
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
            probe: options ?? true,
          }),
          cache: 'no-store',
          credentials: 'same-origin',
        },
      );
      const text = await response.text();
      win.clearTimeout(timeoutId);
      return [response, text];
    };
    try {
      let [response, text] = await ask();
      if (
        !settled &&
        id === probeSeq &&
        key === currentKey &&
        PAGE_FAILED.includes(response.status) &&
        options?.json !== false
      ) {
        // Site code may compute with a value of a data file and fail on its token: ask once more without them.
        options = { ...options, json: false };
        [response, text] = await ask();
      }
      if (settled) return;
      if (!response.ok) return fail();
      const answer = JSON.parse(text) as RenderResponse;
      const probe: unknown = answer.probe;
      if (!isProbeResult(probe)) return fail();
      // A probe whose page moved on while it was in flight is stale: discard it, so it never installs its locators or
      // emits a shown for the old render. The newer page's probe (recorded by `needsProbe`) still runs.
      if (id !== probeSeq || key !== currentKey) return settle(false);
      // Compute everything the answer needs before installing any shared state: a malformed
      // answer must leave the previous tokens, locators and index paired as they were.
      const nextTokens = probe.tokens;
      const nextLocated = buildLocators(win, answer.html, nextTokens);
      // The new answer covers every document, so build its index without the previous invalidation.
      const nextIndex = buildIndex(nextLocated, new Set<string>(), nextTokens);
      const shown = groupShown(nextTokens, nextLocated, probe.skipped);
      // The page's next probe starts from the options that gave an answer.
      probeOptions = options;
      optionsPath = path;
      tokens = nextTokens;
      located = nextLocated;
      probeHtml = answer.html;
      renderHashes = undefined;
      byLocator = nextIndex;
      sendShown(path, shown, !probe.capped, draftId);
      // Only a complete successful answer ends the invalidation and its retry.
      invalidatedDocuments.clear();
      retryUsed = false;
      cancelRetry();
      settle(true);
    } catch {
      if (timeoutId !== undefined) win.clearTimeout(timeoutId);
      fail();
    }
  };

  /** The document and field path a click's element maps to, if any. A locator
   *  whose element no longer shows the field's current value is dropped, and
   *  the click falls back to its text. */
  const fieldForElement = (
    element: Element,
  ): { document: string; path: FieldPath } | undefined => {
    if (tokens === undefined) return undefined;
    let node: Element | null = element;
    while (node && node !== doc.body) {
      const candidates = byLocator.get(
        elementKey(node.tagName, indexesOf(node)),
      );
      if (candidates !== undefined) {
        let matched = false;
        // A menu link has a text and an address on one element: the text is what the user sees and clicks. Only the fields
        // of data files are ordered so.
        const late = ({ token, locator }: (typeof candidates)[number]) =>
          Number(
            !!locator.attribute &&
              tokens?.[token]?.document.startsWith('data:'),
          );
        for (const { token, locator } of [...candidates].sort(
          (a, b) => late(a) - late(b),
        )) {
          const entry = tokens[token];
          if (entry === undefined) continue;
          matched = true;
          if (trusted(node, locator, entry))
            return { document: entry.document, path: entry.path };
          dropLocator(token, locator);
        }
        if (matched) return undefined;
      }
      node = node.parentElement;
    }
    return undefined;
  };

  const onClick = (event: Event): void => {
    if (!editClicks) return;
    const target = event.target;
    if (target === null || (target as Node).nodeType !== 1) return;
    const element = target as Element;
    event.preventDefault();
    event.stopPropagation();
    const text = (element.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    const click = {
      type: 'preview:click' as const,
      text,
      tag: element.tagName,
      x: (event as MouseEvent).clientX,
      y: (event as MouseEvent).clientY,
      target: element.closest('img,picture,svg,video')
        ? 'image'
        : text
          ? 'text'
          : 'other',
    } satisfies PageMessage;
    // Of the clicks made while a probe runs, only the last counts.
    dropHeld();
    const resolved = fieldForElement(element);
    if (resolved === undefined) {
      if (scheduled || probing) {
        held = {
          path: currentPath(),
          timer: win.setTimeout(answerHeld, PROBE_TIMEOUT_MS),
          send: () => send({ ...click, ...fieldForElement(element) }),
        };
        return;
      }
    }
    send({ ...click, ...resolved });
  };

  // The crosshair is a constructed sheet among the page's adopted sheets, so it reaches the light DOM and leaves
  // with edit-clicks. Sheets the site adopted itself are kept as they are.
  let pickerSheet: CSSStyleSheet | undefined;
  const setPickerPointer = (on: boolean): void => {
    if (!('adoptedStyleSheets' in doc)) return;
    if (on) {
      if (pickerSheet === undefined) {
        pickerSheet = new win.CSSStyleSheet();
        pickerSheet.replaceSync(PICKER_POINTER_RULE);
      }
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, pickerSheet];
      return;
    }
    const sheet = pickerSheet;
    if (sheet !== undefined && doc.adoptedStyleSheets.includes(sheet)) {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(
        (adopted) => adopted !== sheet,
      );
    }
  };

  const setEditClicks = (on: boolean): void => {
    if (editClicks === on) return;
    if (on) {
      doc.addEventListener('click', onClick, true);
      editClicks = true;
      setPickerPointer(true);
      // Edit is on from the start of every page, before its first render, and that render schedules the page's probe:
      // a probe here too would render the page twice on the server.
      if (currentKey !== undefined) schedule();
    } else {
      doc.removeEventListener('click', onClick, true);
      editClicks = false;
      dropHeld();
      setPickerPointer(false);
    }
  };

  const scrollTo = (
    requestId: number,
    document: string,
    path: FieldPath,
  ): void => {
    let element: Element | undefined;
    if (tokens !== undefined && located !== undefined) {
      for (const [token, entry] of Object.entries(tokens)) {
        if (entry.document !== document || !samePath(entry.path, path))
          continue;
        const field = located.get(token);
        if (field === undefined) continue;
        if (invalidatedDocuments.has(entry.document)) {
          if (
            (entry.kind === 'string' || entry.kind === 'link') &&
            field.text !== undefined
          ) {
            const matches = matchText(doc, field.text);
            if (matches.length === 1) {
              element = matches[0];
              break;
            }
          }
          continue;
        }
        for (const locator of [...field.locators]) {
          const resolved = resolveLocator(doc, locator);
          if (resolved !== undefined && trusted(resolved, locator, entry)) {
            element = resolved;
            break;
          }
          dropLocator(token, locator);
        }
        if (element !== undefined) break;
        if (
          (entry.kind === 'string' || entry.kind === 'link') &&
          field.text !== undefined
        ) {
          const matches = matchText(doc, field.text);
          if (matches.length === 1) {
            element = matches[0];
            break;
          }
        }
      }
    }
    if (element === undefined) {
      send({ type: 'preview:scroll-result', requestId, found: 'no' });
      return;
    }
    const hidden = isHidden(element);
    revealElement(hidden ? visibleAncestor(element) : element, win);
    send({
      type: 'preview:scroll-result',
      requestId,
      found: hidden ? 'hidden' : 'yes',
      via: 'self',
    });
  };

  return {
    handle(data) {
      if (isEditClicksMessage(data)) {
        setEditClicks(data.on);
        return;
      }
      if (isScrollToMessage(data)) {
        scrollTo(data.requestId, data.document, data.path);
        return;
      }
      if (isProbeOptionsMessage(data)) {
        probeOptions = data.options;
        optionsPath = currentPath();
      }
    },
    rendered(path, readDocuments, draft, html) {
      // A site can change its path without a page load, and then no reset comes.
      if (path !== optionsPath) probeOptions = undefined;
      renderHtml = html;
      renderHashes = undefined;
      const previousKey = currentKey;
      const previous = overlay.documents;
      const changed: string[] = [];
      const keys = new Set([
        ...Object.keys(previous),
        ...Object.keys(draft.documents),
      ]);
      for (const key of keys) {
        const before = Object.hasOwn(previous, key) ? previous[key] : undefined;
        const after = Object.hasOwn(draft.documents, key)
          ? draft.documents[key]
          : undefined;
        if (invalidatesDocument(key, before, after)) changed.push(key);
      }
      const nextKey = `${readBundleId() ?? ''}|${path}|${[...readDocuments].sort().join(',')}`;
      if (debug) console.info(`[preview-probe] key ${nextKey}`);
      const nextOverlay = { documents: draft.documents, media: draft.media };
      if (changed.length > 0) {
        invalidateAllDocuments();
        structuralPending = true;
        // An in-flight probe answers for the old structure: discard it.
        if (probing) probeSeq += 1;
        cancelRetry();
        retryUsed = false;
      }
      overlay = nextOverlay;
      currentKey = nextKey;
      currentDraftId = draft.draftId;
      if (previousKey !== nextKey) {
        // A new page: its probe covers every document, so a pending re-probe
        // for the old page is moot.
        cancelStructural();
        cancelRetry();
        retryUsed = false;
        if (probing) {
          needsProbe = true;
          return;
        }
        if (nextKey !== lastProbedKey) schedule();
        return;
      }
      if (nextKey !== lastProbedKey) {
        if (probing) {
          // A probe is in flight: it will answer for the older overlay, so
          // the newest page or structure still owes a probe once it lands.
          if (structuralPending) scheduleStructuralReProbe();
          else if (probingKey !== nextKey) needsProbe = true;
          return;
        }
        schedule();
        return;
      }
      if (structuralPending) scheduleStructuralReProbe();
    },
    reset() {
      doc.removeEventListener('click', onClick, true);
      editClicks = false;
      dropHeld();
      setPickerPointer(false);
      probeOptions = undefined;
      located = undefined;
      tokens = undefined;
      renderHtml = undefined;
      probeHtml = '';
      renderHashes = undefined;
      byLocator = new Map();
      invalidatedDocuments = new Set();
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
