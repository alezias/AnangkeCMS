// The click-to-field probe bridge. It schedules a probe render on idle after a
// page changes, builds the locators from the probe's answer, answers the
// editor's scroll-to and edit-clicks messages, and sends preview:click for a
// click while edit-clicks is on. Loaded lazily from bridge.ts, so its locate
// code (locate.ts) stays out of the bridge entry's size budget.
import {
  type FieldPath,
  isEditClicksMessage,
  isScrollToMessage,
  type MediaInfo,
  type PageMessage,
  type ProbeToken,
  type RenderResponse,
} from 'preview-protocol';

import {
  buildLocators,
  isHidden,
  type LocatedField,
  type Locator,
  matchesValue,
  matchText,
  resolveLocator,
  samePath,
  visibleAncestor,
} from './locate.ts';
import { blockSignature, structuralChange } from './structure.ts';

/** How long the bridge waits on idle before a probe, and on a probe's answer. */
const IDLE_TIMEOUT_MS = 2000;
const PROBE_TIMEOUT_MS = 5000;
const PROBE_RETRY_DELAY_MS = 5000;
/** The minimum wait after the last draft before a structural re-probe. */
const RE_PROBE_DELAY_MS = 1000;

export interface ProbeBridge {
  /** A message from the editor that is not a draft: edit-clicks or scroll-to. */
  handle(data: unknown): void;
  /** A render just landed; a probe may be due when the page changed. The draft
   *  is the overlay the probe re-renders with. */
  rendered(
    path: string,
    readDocuments: string[],
    draft: {
      documents: Record<string, unknown>;
      media: Record<string, MediaInfo>;
      draftId?: number;
    },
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

  const elementKey = (tagName: string, indexes: number[]): string =>
    `${tagName}:${indexes.join('.')}`;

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

  const PROBE_KINDS: ReadonlySet<string> = new Set([
    'string',
    'number',
    'link',
    'image',
    'markdown',
  ]);
  const isProbePath = (value: unknown): value is FieldPath =>
    Array.isArray(value) &&
    value.every((part) => typeof part === 'string' || typeof part === 'number');
  const isProbeToken = (value: unknown): value is ProbeToken =>
    isRecord(value) &&
    typeof value.document === 'string' &&
    isProbePath(value.path) &&
    typeof value.kind === 'string' &&
    PROBE_KINDS.has(value.kind);
  const isProbeResult = (
    value: unknown,
  ): value is {
    readonly tokens: Record<string, ProbeToken>;
    readonly capped: boolean;
  } =>
    isRecord(value) &&
    typeof value.capped === 'boolean' &&
    isRecord(value.tokens) &&
    Object.values(value.tokens).every(isProbeToken);

  const isMarkdownDocument = (
    value: unknown,
  ): value is { data: Record<string, unknown>; body: string } =>
    isRecord(value) && isRecord(value.data) && typeof value.body === 'string';

  /** The field's current value in the draft or overlay, not from the DOM. A
   *  document absent from the overlay has no draft value; a present document
   *  whose field or path is missing returns an undefined value, so validation
   *  fails rather than passes by tag only. The token path is a draft-value path. */
  const currentValue = (
    token: ProbeToken,
  ): { found: boolean; value: unknown } => {
    if (!Object.hasOwn(overlay.documents, token.document))
      return { found: false, value: undefined };
    let value: unknown = overlay.documents[token.document];
    for (const part of token.path) {
      if (Array.isArray(value) && typeof part === 'number') {
        if (!Number.isInteger(part) || part < 0 || part >= value.length)
          return { found: true, value: undefined };
        value = value[part];
      } else if (
        isRecord(value) &&
        typeof part === 'string' &&
        Object.hasOwn(value, part)
      ) {
        value = value[part];
      } else {
        return { found: true, value: undefined };
      }
    }
    return { found: true, value };
  };

  /** Whether a resolved element still shows the field's current value. Image
   *  and Markdown fields rely on the locator's tag check alone; a built
   *  document with no draft validates string against its probe text. */
  const validElement = (
    element: Element,
    token: ProbeToken,
    locator?: Locator,
    field?: LocatedField,
  ): boolean => {
    if (token.kind === 'image' || token.kind === 'markdown') return true;
    const current = currentValue(token);
    if (!current.found) {
      if (token.kind === 'string' && field?.text !== undefined)
        return matchesValue(
          element,
          token.kind,
          field.text,
          locator?.attribute,
        );
      return true;
    }
    return matchesValue(element, token.kind, current.value, locator?.attribute);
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

  /** Runs `cb` on idle, with a timeout so a busy tab still probes. A browser
   *  without `requestIdleCallback` probes nothing: the editor's click-to-field
   *  is a progressive enhancement, and the unit tests (happy-dom) have no such
   *  callback, so no probe fires there either. */
  const onIdle = (cb: () => void): void => {
    const requestIdle = (
      win as {
        requestIdleCallback?: (
          cb: () => void,
          options?: { timeout?: number },
        ) => number;
      }
    ).requestIdleCallback;
    if (typeof requestIdle === 'function')
      requestIdle(cb, { timeout: IDLE_TIMEOUT_MS });
  };

  const sendShown = (
    path: string,
    documents: Record<
      string,
      { body: FieldPath[]; head: FieldPath[]; allocated: FieldPath[] }
    >,
    complete: boolean,
    draftId: number | undefined,
  ): void => {
    send({
      type: 'preview:shown',
      path,
      documents,
      complete,
      ...(draftId === undefined ? {} : { draftId }),
    });
  };

  /** Groups each token's field path per document: the allocated paths, and where the page located them (body or
   *  head). An allocated token the page did not locate is still listed, so the editor can tell it from no token. */
  const groupShown = (
    nextTokens: Record<string, ProbeToken> | undefined,
    nextLocated: Map<string, LocatedField> | undefined,
  ): Record<
    string,
    { body: FieldPath[]; head: FieldPath[]; allocated: FieldPath[] }
  > => {
    const grouped = new Map<
      string,
      { body: FieldPath[]; head: FieldPath[]; allocated: FieldPath[] }
    >();
    if (nextTokens === undefined || nextLocated === undefined) return {};
    for (const [token, { document, path }] of Object.entries(nextTokens)) {
      let entry = grouped.get(document);
      if (entry === undefined) {
        entry = { body: [], head: [], allocated: [] };
        grouped.set(document, entry);
      }
      entry.allocated.push(path);
      const field = nextLocated.get(token);
      if (field === undefined) continue;
      const where = field.head
        ? 'head'
        : field.locators.length > 0
          ? 'body'
          : undefined;
      if (where !== undefined) entry[where].push(path);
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

  const schedule = (): void => {
    cancelStructural();
    cancelRetry();
    if (scheduled) return;
    scheduled = true;
    try {
      onIdle(() => {
        scheduled = false;
        void runProbe();
      });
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
    try {
      timeoutId = win.setTimeout(fail, PROBE_TIMEOUT_MS);
      const response = await win.fetch.bind(win)(
        `/__preview/render?path=${encodeURIComponent(path)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          body: JSON.stringify({
            documents: overlay.documents,
            media: overlay.media,
            // The front server skips the reload marks for a probe (the body is
            // authoritative), so its token-bearing HTML is never kept and served.
            probe: true,
          }),
          cache: 'no-store',
          credentials: 'same-origin',
        },
      );
      const text = await response.text();
      win.clearTimeout(timeoutId);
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
      const shown = groupShown(nextTokens, nextLocated);
      tokens = nextTokens;
      located = nextLocated;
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
        for (const { token, locator } of candidates) {
          const entry = tokens[token];
          if (entry === undefined) continue;
          matched = true;
          const field = located?.get(token);
          if (validElement(node, entry, locator, field))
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
    const resolved = fieldForElement(element);
    send({
      type: 'preview:click',
      ...(resolved === undefined
        ? {}
        : { document: resolved.document, path: resolved.path }),
      text,
      tag: element.tagName,
    });
  };

  const setEditClicks = (on: boolean): void => {
    if (editClicks === on) return;
    if (on) {
      doc.addEventListener('click', onClick, true);
      editClicks = true;
      schedule();
    } else {
      doc.removeEventListener('click', onClick, true);
      editClicks = false;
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
          if (
            resolved !== undefined &&
            validElement(resolved, entry, locator, field)
          ) {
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
    (hidden ? visibleAncestor(element) : element).scrollIntoView();
    send({
      type: 'preview:scroll-result',
      requestId,
      found: hidden ? 'hidden' : 'yes',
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
      }
    },
    rendered(path, readDocuments, draft) {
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
      located = undefined;
      tokens = undefined;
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
