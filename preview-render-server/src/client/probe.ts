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
  matchText,
  resolveLocator,
  samePath,
  visibleAncestor,
} from './locate.ts';

/** How long the bridge waits on idle before a probe, and on a probe's answer. */
const IDLE_TIMEOUT_MS = 2000;
const PROBE_TIMEOUT_MS = 5000;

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
    },
  ): void;
  /** A navigation replaced the page: drop the locators and the click listener. */
  reset(): void;
}

export function startProbe(deps: {
  win: Window & typeof globalThis;
  send: (message: PageMessage) => void;
  currentPath: () => string;
  frame: string;
}): ProbeBridge {
  const { win, send, currentPath, frame } = deps;
  const doc = win.document;

  let editClicks = false;
  let lastProbedKey: string | undefined;
  let currentKey: string | undefined;
  let overlay = {
    documents: {} as Record<string, unknown>,
    media: {} as Record<string, MediaInfo>,
  };
  let tokens: Record<string, ProbeToken> | undefined;
  let located: Map<string, LocatedField> | undefined;
  let byLocator = new Map<string, string>();
  let scheduled = false;
  let probing = false;
  let needsProbe = false;
  let probeSeq = 0;

  const locatorKey = (locator: Locator): string =>
    `${locator.tagName}:${locator.indexes.join('.')}`;

  const rebuildIndex = (): void => {
    byLocator = new Map();
    if (located === undefined) return;
    for (const [token, field] of located) {
      for (const locator of field.locators)
        byLocator.set(locatorKey(locator), token);
    }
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
    documents: Record<string, { body: FieldPath[]; head: FieldPath[] }>,
    complete: boolean,
  ): void => {
    send({ type: 'preview:shown', path, documents, complete });
  };

  /** Groups the located tokens into each document's body and head field paths. */
  const groupShown = (): Record<
    string,
    { body: FieldPath[]; head: FieldPath[] }
  > => {
    const grouped = new Map<string, { body: FieldPath[]; head: FieldPath[] }>();
    if (tokens === undefined || located === undefined) return {};
    for (const [token, { document, path }] of Object.entries(tokens)) {
      const field = located.get(token);
      if (field === undefined) continue;
      const where = field.head
        ? 'head'
        : field.locators.length > 0
          ? 'body'
          : undefined;
      if (where === undefined) continue;
      let entry = grouped.get(document);
      if (entry === undefined) {
        entry = { body: [], head: [] };
        grouped.set(document, entry);
      }
      entry[where].push(path);
    }
    return Object.fromEntries(grouped);
  };

  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    onIdle(() => {
      scheduled = false;
      void runProbe();
    });
  };

  const runProbe = async (): Promise<void> => {
    if (probing) return;
    probing = true;
    const id = ++probeSeq;
    const path = currentPath();
    // The page this probe answers for; a render that lands while the probe is in
    // flight moves `currentKey` on, so the probe must not record that newer page.
    const key = currentKey;
    let settled = false;
    const settle = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      probing = false;
      if (id === probeSeq && ok) lastProbedKey = key;
      if (needsProbe) {
        needsProbe = false;
        schedule();
      }
    };
    const fail = (): void => {
      if (settled) return;
      // A failure of a page that has moved on is moot: the newer page still owes its probe.
      if (id === probeSeq && key === currentKey) sendShown(path, {}, false);
      settle(false);
    };
    const timeoutId = win.setTimeout(fail, PROBE_TIMEOUT_MS);
    try {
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
      const probe = answer.probe;
      if (probe === undefined) return fail();
      // A probe whose page moved on while it was in flight is stale: discard it, so it never installs its locators or
      // emits a shown for the old render. The newer page's probe (recorded by `needsProbe`) still runs.
      if (id !== probeSeq || key !== currentKey) return settle(false);
      tokens = probe.tokens;
      located = buildLocators(win, answer.html, probe.tokens);
      rebuildIndex();
      sendShown(path, groupShown(), !probe.capped);
      settle(true);
    } catch {
      win.clearTimeout(timeoutId);
      fail();
    }
  };

  /** The document and field path a click's element maps to, if any. */
  const fieldForElement = (
    element: Element,
  ): { document: string; path: FieldPath } | undefined => {
    if (tokens === undefined) return undefined;
    let node: Element | null = element;
    while (node && node !== doc.body) {
      const key = locatorKey({
        indexes: indexesOf(node),
        tagName: node.tagName,
      });
      const token = byLocator.get(key);
      if (token !== undefined) {
        const entry = tokens[token];
        if (entry !== undefined)
          return { document: entry.document, path: entry.path };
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
    editClicks = on;
    if (on) {
      doc.addEventListener('click', onClick, true);
      schedule();
    } else {
      doc.removeEventListener('click', onClick, true);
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
        for (const locator of field.locators) {
          const resolved = resolveLocator(doc, locator);
          if (resolved !== undefined) {
            element = resolved;
            break;
          }
        }
        if (element !== undefined) break;
        if (field.text !== undefined) {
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
      overlay = { documents: draft.documents, media: draft.media };
      currentKey = `${path}|${[...readDocuments].sort().join(',')}`;
      if (currentKey === lastProbedKey) return;
      if (probing) {
        // A probe is in flight: it will answer for the older overlay, so the
        // newest page still owes a probe once it lands.
        needsProbe = true;
        return;
      }
      schedule();
    },
    reset() {
      editClicks = false;
      doc.removeEventListener('click', onClick, true);
      located = undefined;
      tokens = undefined;
      byLocator = new Map();
      lastProbedKey = undefined;
      currentKey = undefined;
      needsProbe = false;
      probeSeq += 1;
    },
  };
}
