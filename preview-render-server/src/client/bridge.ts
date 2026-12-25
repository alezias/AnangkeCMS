// Preview bridge: runs in every page of a preview build (injected by
// src/integration.ts), inactive unless the page is inside an iframe. It's the
// browser half of POST /__preview/render: the editor (any editor) talks to it
// with postMessage (see preview-protocol), it asks its own origin to render the
// page it is on with the editor's overlay, and patches the answer into the
// live page (patch.ts).
//
// Pattern from Tina's bridge (@tinacms/bridge region-refresh.ts, Apache-2.0).
import {
  type DraftMessage,
  isDraftMessage,
  keyPressOf,
  type PageMessage,
  PROTOCOL_VERSION,
  protocolMismatch,
  type RenderResponse,
  shortcutOf,
  type ValidationResponse,
} from 'preview-protocol';
import { createPatcher } from './patch.ts';
import type { ProbeBridge } from './probe.ts';

/**
 * Starts the bridge. It first fetches the editor origins from
 * `GET /__preview/config` (the node's environment), then announces the page
 * with `preview:ready` (the editor answers with a draft, even an empty one,
 * which tells the editor which documents the page reads), then renders each
 * `preview:draft` and skips empty overlays only on the built page. After a
 * ClientRouter navigation it announces the new path.
 *
 * `win` and `fetchImpl` are parameters so tests can pass fakes. Resolves to a
 * function that stops it, or to null when the page isn't in an iframe (the
 * bridge is then inactive, so previews opened directly behave like the site)
 * or when the origins cannot be read: then it stays off, sends nothing and
 * answers nobody.
 * Set `window.__PREVIEW_BRIDGE_DEBUG__` to true before startup to log patches and probe keys.
 */
export async function startBridge(
  win: Window &
    typeof globalThis & { __PREVIEW_BRIDGE_DEBUG__?: boolean } = window,
  fetchImpl: typeof fetch = win.fetch.bind(win),
  debug = win.__PREVIEW_BRIDGE_DEBUG__ === true,
): Promise<(() => void) | null> {
  if (win.parent === win) return null;

  const doc = win.document;
  // Until the origins are read, only the page's own origin is allowed.
  const allowed = new Set([win.location.origin]);
  let configured = false;
  const patcher = createPatcher(win);
  let hasPatched = false;
  let pageBody = doc.body;
  // The origin of the editor that last spoke to us; answers go there.
  let editorOrigin = win.location.origin;
  let requestCount = 0;
  let bundleId = '';
  const frame = frameId(win);

  const currentPath = () =>
    pathWithoutPreviewToken(win.location.pathname + win.location.search);
  // The frame's own URL carries no preview parameter: a reload of this frame adds its id back (see onDraft). Only a URL
  // that carries one is rewritten; the router state and the fragment stay.
  const stripped = currentPath();
  if (stripped !== win.location.pathname + win.location.search) {
    win.history.replaceState(
      win.history.state,
      '',
      stripped + win.location.hash,
    );
  }
  const send = (
    message: PageMessage,
    targets: Iterable<string> = [editorOrigin],
  ) => {
    for (const target of targets) win.parent.postMessage(message, target);
  };
  // The click-to-field probe: loaded as a separate chunk on the first probe, so
  // its locate code stays out of this entry's size budget.
  let probePromise: Promise<ProbeBridge> | undefined;
  const withProbe = (use: (probe: ProbeBridge) => void) => {
    probePromise ??= import('./probe.ts').then((module) =>
      module.startProbe({
        win,
        send,
        currentPath,
        frame,
        bundleId: () => bundleId,
        // Imported here and not in the probe chunk: a chunk with an import of its own makes the site's bundler add
        // preload links to the page's <head>.
        loadOutline: () => import('./outline.ts'),
      }),
    );
    void probePromise.then(use);
  };
  // To every allowed origin: the editor's is not known until it speaks, and a
  // message only arrives where the target origin matches the parent's.
  const announce = () =>
    send(
      {
        type: 'preview:ready',
        path: currentPath(),
        protocol: PROTOCOL_VERSION,
      },
      allowed,
    );

  /** The id of the draft an answer answers, for the answer. Absent for a draft without one. */
  const draftIdOf = (message: DraftMessage): { draftId?: number } =>
    message.draftId === undefined ? {} : { draftId: message.draftId };

  async function onDraft(message: DraftMessage) {
    const path = currentPath();
    const mismatch = protocolMismatch(message);
    if (mismatch) {
      requestCount++; // an answer in flight is stale now
      // The bridge answered, and refused the draft: a failure of the bridge, not a request that reached nothing.
      send({
        type: 'preview:error',
        path,
        status: 500,
        message: mismatch,
        ...draftIdOf(message),
      });
      return;
    }
    // Newest draft wins, per page: a slow answer to an older one is dropped.
    const id = ++requestCount;
    // Set once the answer's body is read. Before that, no answer came; after it, a failure (a parse, a patch) is the
    // bridge's own, and the editor shows it at once rather than waiting for a node that did answer.
    let answered = false;
    try {
      const response = await fetchImpl(
        `/__preview/render?path=${encodeURIComponent(path)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          body: JSON.stringify({
            documents: message.documents,
            media: message.media,
          }),
          cache: 'no-store',
          credentials: 'same-origin',
        },
      );
      const text = await response.text();
      answered = true;
      if (id !== requestCount) return;
      if (!response.ok) {
        // Failures keep the last good page and go to the editor.
        send({
          ...failure(path, response.status, text),
          ...draftIdOf(message),
        });
        withProbe((probe) => probe.drop(message.draftId));
        return;
      }
      const rendered = JSON.parse(text) as RenderResponse;
      if (rendered.mode !== undefined) {
        // A page that reloads is never patched. A changed render loads the page again after a pause. A newer draft
        // (or a navigation, or stop) moves requestCount on, so this reload does nothing once it is out of date.
        if (rendered.mode === 'reload') {
          withProbe((probe) => probe.drop(message.draftId));
          win.setTimeout(() => {
            if (id !== requestCount) return;
            const url = currentPath();
            win.history.replaceState(
              win.history.state,
              '',
              `${url}${url.includes('?') ? '&' : '?'}__frame=${frame}${win.location.hash}`,
            );
            win.location.reload();
          }, 600);
        }
      } else if (
        hasPatched ||
        Object.keys(message.documents).length ||
        Object.keys(message.media).length
      ) {
        // A patch may change the DOM even if it throws partway through.
        hasPatched = true;
        const summary = patcher.patch(rendered.html);
        if (debug)
          console.info('[preview-bridge] patched', path, {
            changed: summary.changed,
            sent: Object.keys(message.documents),
            read: rendered.documents.length,
            limits: rendered.limits,
            renderMs: rendered.renderMs,
          });
      }
      // Everything of the answer but the page's markup, its head, its mode, the probe's tokens and a draft id of its own.
      // The type, the path and the draft id of the message come last, so no field of the answer can replace them, and a
      // draft without an id sends none.
      const {
        html: _html,
        head: _head,
        mode: _mode,
        probe: _probe,
        draftId: _draftId,
        ...answer
      } = rendered as RenderResponse & { readonly draftId?: unknown };
      send({
        ...answer,
        type: 'preview:rendered',
        path,
        ...draftIdOf(message),
      });
      withProbe((probe) =>
        probe.rendered(path, rendered.documents, message, rendered.html),
      );
    } catch (error) {
      if (id !== requestCount) return;
      console.error('[preview-bridge] draft failed', path, error);
      send({
        type: 'preview:error',
        path,
        status: answered ? 500 : 0,
        message: String(error),
        ...draftIdOf(message),
      });
      withProbe((probe) => probe.drop(message.draftId));
    }
  }

  // One message from the editor: only from the parent window, from an
  // allowed origin, and well-formed.
  const onMessage = (event: MessageEvent) => {
    if (event.source !== win.parent || !allowed.has(event.origin)) return;
    editorOrigin = event.origin;
    if (isDraftMessage(event.data)) {
      void onDraft(event.data);
      return;
    }
    withProbe((probe) => probe.handle(event.data));
  };

  // The path the editor was last told about.
  let announcedPath = currentPath();
  // The navigations that happened while the origins were read: each one still
  // owes the editor a `ready`, sent once the origins are known.
  let readiesOwed = 0;
  // A ClientRouter navigation replaced the document: tell the editor where we are.
  const onNavigated = () => {
    const path = currentPath();
    // A changed path or replaced body starts a new built page. A repeat
    // `ready` for the same body (the second one of a first load) keeps
    // the in-flight answer and the patch state.
    if (path !== announcedPath || doc.body !== pageBody) {
      requestCount++;
      hasPatched = false;
    }
    pageBody = doc.body;
    announcedPath = path;
    patcher.reset();
    withProbe((probe) => probe.reset());
    if (configured) announce();
    else readiesOwed++;
  };

  // Keys typed in the page never reach the editor's window. Only its shortcuts are taken from the page, and only for a
  // real key press, never for an event a site script made.
  const onKeyDown = (event: KeyboardEvent) => {
    const press = keyPressOf(event);
    if (!event.isTrusted || !shortcutOf(press)) return;
    event.preventDefault();
    send({ type: 'preview:key', ...press });
  };

  // Listen before the origins are read, so a navigation during that read (the
  // first load's astro:page-load) is not missed.
  win.addEventListener('message', onMessage);
  doc.addEventListener('astro:page-load', onNavigated);
  const stop = () => {
    requestCount++; // a reload still pending is out of date
    win.removeEventListener('message', onMessage);
    doc.removeEventListener('astro:page-load', onNavigated);
    win.removeEventListener('keydown', onKeyDown, true);
  };
  const config = await import('./config.ts').then((module) =>
    module.fetchConfig(fetchImpl),
  );
  if (config === null) {
    stop();
    return null;
  }
  bundleId = config.bundleId ?? '';
  for (const origin of config.editorOrigins) allowed.add(origin);
  configured = true;
  // In the capture phase, so a page that stops the event cannot keep it from the editor.
  win.addEventListener('keydown', onKeyDown, true);
  // One `ready` for the start, and one for each navigation before this point.
  for (let owed = 0; owed <= readiesOwed; owed++) announce();
  return stop;
}

/**
 * The path with its `preview_token` and `__frame` parameters removed: the token
 * that the node exchanges for a cookie must never reach a postMessage, and the
 * frame id is for the node only. The other parameters keep their order and their
 * encoding, and a site's own `token` parameter stays. A path without those comes
 * back unchanged, empty `?` and empty parts included.
 */
export function pathWithoutPreviewToken(path: string): string {
  const cut = path.indexOf('?');
  if (cut < 0) return path;
  const parts = path.slice(cut + 1).split('&');
  if (!parts.some((part) => PREVIEW_PARAMS.includes(queryName(part)))) {
    return path;
  }
  const kept = parts.filter(
    (part) => part !== '' && !PREVIEW_PARAMS.includes(queryName(part)),
  );
  return path.slice(0, cut) + (kept.length > 0 ? `?${kept.join('&')}` : '');
}

const PREVIEW_PARAMS = ['preview_token', '__frame'];

/** The shape of a frame id: 128 random bits, in hex. */
const FRAME_ID = /^[0-9a-f]{32}$/;

/** The prefix of a window name that this bridge owns; the frame id follows it. */
const NAME_PREFIX = 'avc-frame:';

/**
 * The id of this frame. It lives in the window's name, which belongs to this
 * frame's browsing context: two frames of one tab have their own, and the name
 * stays through the frame's reloads. A reload also names the id in its URL,
 * which holds it where the name is not kept. The site may use the name too: a
 * name it set is left alone, and then the id comes from the URL or is new for
 * each start. sessionStorage is not used, since the frames of one origin in a
 * tab share it.
 */
function frameId(win: Window): string {
  const owned = win.name === '' || win.name.startsWith(NAME_PREFIX);
  const named = new URLSearchParams(win.location.search).get('__frame');
  const kept = [owned ? win.name.slice(NAME_PREFIX.length) : null, named].find(
    (value) => FRAME_ID.test(String(value)),
  );
  const id =
    kept ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  if (owned) win.name = NAME_PREFIX + id;
  return id;
}

/** The decoded name of one `name=value` pair, or the raw text if it is malformed. */
function queryName(pair: string): string {
  const eq = pair.indexOf('=');
  const raw = eq < 0 ? pair : pair.slice(0, eq);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** An error answer of the render route as the editor gets it. A 422 is the route's own answer: its message and errors. */
function failure(path: string, status: number, body: string): PageMessage {
  return {
    type: 'preview:error',
    path,
    status,
    ...(status === 422
      ? (JSON.parse(body) as ValidationResponse)
      : { message: body.slice(0, 500) }),
  };
}
