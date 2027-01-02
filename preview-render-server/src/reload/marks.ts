// Reload mode. A page the site marks to reload is never patched: its render is kept for a short time, per preview
// session and path, newest wins. The render answer says whether the frame must load the page again (`reload`) or
// already shows this render (`same`). The frame's GET of the page then gets the kept render, composed with the built
// page (compose.ts), with no-store. A page that the build has no file for, such as the page of an entry saved since,
// starts empty in the frame: its first render asks for one reload in the same way, and after it the page is patched like
// any other, unless the site marks it. The session is the preview cookie's value, hashed, so no token is kept in clear.
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { withoutBase, withoutTrailingSlash } from 'cms-contract';
import type { RenderResponse } from 'preview-protocol';
import { COOKIE_NAME } from '../serve/gate.ts';
import { composeReloadPage, startPage } from './compose.ts';

/** How long a kept render waits for the frame to load it. A reload follows a draft within about a second. */
export const KEPT_MS = 30_000;
/** The most pages kept at once; the least recently used goes first. */
const MAX_PAGES = 64;

interface ReloadMarksOptions {
  /** The marked paths, as the site config writes them: without the site's `base`. */
  readonly paths: readonly string[];
  /** The site's `base`, which the requested paths carry. Default: the root. */
  readonly base?: string | undefined;
  /** The built HTML a path loads from (built.ts). Undefined when the build has no page for it. */
  readonly builtPage: (pathname: string) => string | undefined;
  /** Milliseconds since an epoch. Default: Date.now. */
  readonly now?: () => number;
  /** How long a kept render is served. Default KEPT_MS. */
  readonly keptMs?: number;
}

interface RenderMarkInput {
  /** What `begin` returned for this request: undefined when the page is not marked. */
  readonly ticket: number | undefined;
  /** The request's Cookie header, if any. */
  readonly cookie: string | undefined;
  /** The frame that asked (its X-Preview-Frame header), or '' when it sent none. */
  readonly frame: string;
  /** The `path` query of the render request. */
  readonly path: string;
  /** The render request's JSON body: the overlay's `{ documents, media }`. */
  readonly request: string;
  readonly status: number;
  /** The render answer's JSON body. */
  readonly body: Uint8Array;
}

type MissingInput = Pick<
  RenderMarkInput,
  'ticket' | 'cookie' | 'frame' | 'path'
>;

interface BeginInput {
  readonly cookie: string | undefined;
  readonly frame: string;
  readonly path: string;
}

export interface ReloadMarks {
  /** Takes a ticket for a render request as it is accepted, so that a later completion can tell whether it is the newest of
   *  its frame and page. Undefined for a page that is neither marked nor started empty. */
  begin(input: BeginInput): number | undefined;
  /** The render answer with its `mode` when the page is marked, or when the frame shows an empty start; any other answer
   *  as it is. A completion that is not the newest accepted request of its frame and page is answered `same` and keeps
   *  nothing. */
  mark(input: RenderMarkInput): Uint8Array;
  /** The render answer, instead of a 404, of a frame that shows an empty start: it loads the page again, and `start` then
   *  leaves that load to the missing page. Undefined for any other frame, and for a request that is not the newest. */
  missing(input: MissingInput): Uint8Array | undefined;
  /** Answers a frame's GET of a page that has no file and that no route answers, with an empty start (startPage), and
   *  returns true. Writes nothing and returns false when its route has no built page, or when its render found no page. */
  start(
    req: Pick<IncomingMessage, 'url' | 'headers'>,
    res: ServerResponse,
  ): boolean;
  /** Answers a GET of a page that has a kept render, and returns true. Otherwise writes nothing and returns false. */
  serve(
    req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res: ServerResponse,
  ): boolean;
}

interface Entry {
  /** The newest render of the page for this session and frame: its HTML, its overlay (as overlayOf keys it) and when it was kept. */
  kept?:
    | {
        readonly html: string;
        readonly overlay: string;
        readonly at: number;
      }
    | undefined;
  /** The overlay of the render the frame loaded last, or undefined while the frame shows the built page or an empty
   *  start. */
  served?: string | undefined;
  /** The ticket of the newest accepted render request for this session, frame and page. */
  latest?: number;
  /** On the entry of no frame: the session was given an empty start of the page. */
  started?: boolean;
  /** The newest render found no page, and the frame's next load shows that. */
  missing?: boolean;
}

export function createReloadMarks(options: ReloadMarksOptions): ReloadMarks {
  // One trailing slash does not tell two pages apart, in a marked path or in an asked one.
  const marked = new Set(options.paths.map(withoutTrailingSlash));
  const now = options.now ?? Date.now;
  const keptMs = options.keptMs ?? KEPT_MS;
  const entries = new Map<string, Entry>();
  let sequence = 0;
  const isMarked = (pathname: string): boolean =>
    marked.has(withoutTrailingSlash(withoutBase(options.base, pathname)));

  const remember = (key: string, entry: Entry): void => {
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > MAX_PAGES) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  /** Forgets the overlay that each frame of the session shows of the page at this location. */
  const forgetServed = (cookie: string | undefined, location: string): void => {
    const session = sessionOf(cookie);
    for (const [key, entry] of entries) {
      if (key.startsWith(`${session} `) && key.endsWith(` ${location}`)) {
        entry.served = undefined;
      }
    }
  };

  /** Whether this frame of the session may show an empty start of the page at this location, or may have shown one. */
  const wasStarted = (
    cookie: string | undefined,
    frame: string,
    location: string,
  ): boolean =>
    frame !== '' && entries.get(keyOf(cookie, '', location))?.started === true;

  /** Whether the renders and the loads of this page are followed for this frame: the page is marked, or started empty. */
  const isFollowed = (
    cookie: string | undefined,
    frame: string,
    { pathname, location }: { pathname: string; location: string },
  ): boolean => isMarked(pathname) || wasStarted(cookie, frame, location);

  return {
    begin({ cookie, frame, path }) {
      const target = locate(path);
      if (target === undefined || !isFollowed(cookie, frameOf(frame), target))
        return undefined;
      const key = keyOf(cookie, frameOf(frame), target.location);
      const entry = entries.get(key) ?? {};
      sequence += 1;
      entry.latest = sequence;
      remember(key, entry);
      return sequence;
    },

    mark({ ticket, cookie, frame, path, request, status, body }) {
      const target = locate(path);
      if (ticket === undefined || status !== 200 || target === undefined) {
        return body;
      }
      const rendered = parseRender(body);
      if (rendered === undefined) return body;
      const key = keyOf(cookie, frameOf(frame), target.location);
      const entry = entries.get(key);
      const empty =
        entry?.served === undefined &&
        wasStarted(cookie, frameOf(frame), target.location);
      // The frame has loaded the page with its scripts since: from here on it is patched.
      if (!empty && !isMarked(target.pathname)) return body;
      // A page with no built page to compose cannot be reloaded: the frame would show the saved page again. Such a
      // render is answered without a mode, so the frame patches it, as it does for a page that is not marked.
      const built = options.builtPage(target.pathname);
      if (
        built === undefined ||
        composeReloadPage(built, rendered.html) === undefined
      ) {
        return body;
      }
      // A render that is not the newest accepted request of its frame and page keeps nothing: the frame shows what it has.
      if (entry === undefined || entry.latest !== ticket) {
        return answerOf(rendered, 'same');
      }
      const overlay = overlayOf(request);
      // The overlay decides, not the HTML: a render is not the same text twice (a carousel names itself with a random
      // class). Before any reload, an empty overlay means the built page, which is the saved content; an empty start
      // shows no content at all.
      const same =
        !empty &&
        (entry.served === undefined
          ? overlay.empty
          : overlay.key === entry.served);
      entry.kept = { html: rendered.html, overlay: overlay.key, at: now() };
      entry.missing = false;
      remember(key, entry);
      return answerOf(rendered, same ? 'same' : 'reload');
    },

    missing({ ticket, cookie, frame, path }) {
      const target = locate(path);
      if (ticket === undefined || target === undefined) return undefined;
      const entry = entries.get(keyOf(cookie, frameOf(frame), target.location));
      if (
        entry?.latest !== ticket ||
        entry.served !== undefined ||
        !wasStarted(cookie, frameOf(frame), target.location)
      ) {
        return undefined;
      }
      entry.missing = true;
      entry.kept = undefined;
      return answerOf(NO_PAGE, 'reload');
    },

    start(req, res) {
      const target = locate(req.url ?? '/');
      if (target === undefined) return false;
      const { cookie } = req.headers;
      const own = entries.get(keyOf(cookie, target.frame, target.location));
      if (own?.missing === true) {
        own.missing = false;
        return false;
      }
      const built = options.builtPage(target.pathname);
      const page = built === undefined ? undefined : startPage(built);
      if (page === undefined) return false;
      // The load does not say which frame of the session it is for, so each of them is taken to show the empty start.
      if (target.frame === '') forgetServed(cookie, target.location);
      const key = keyOf(cookie, '', target.location);
      remember(key, { ...entries.get(key), started: true });
      writePage(res, page);
      return true;
    },

    serve(req, res) {
      if (req.method !== 'GET') return false;
      const target = locate(req.url ?? '/');
      if (
        target === undefined ||
        !isFollowed(req.headers.cookie, target.frame, target)
      )
        return false;
      // A GET without a frame id is a page load, not a reload: the page it loads is the built one, so what the
      // session's frames show of it is forgotten, and the next render of the same draft asks for a reload.
      if (target.frame === '') {
        forgetServed(req.headers.cookie, target.location);
      }
      const key = keyOf(req.headers.cookie, target.frame, target.location);
      const entry = entries.get(key);
      if (entry?.kept !== undefined && now() - entry.kept.at < keptMs) {
        const built = options.builtPage(target.pathname);
        const page =
          built === undefined
            ? undefined
            : composeReloadPage(built, entry.kept.html);
        if (page !== undefined) {
          entry.served = entry.kept.overlay;
          writePage(res, page);
          return true;
        }
      }
      // Nothing kept: the frame loads the built file, which the request will serve.
      if (entry !== undefined) entry.served = undefined;
      return false;
    },
  };
}

/** What a frame with an empty start is answered when its render finds no page: nothing to show before the reload. */
const NO_PAGE: RenderResponse = {
  html: '',
  head: { meta: [] },
  documents: [],
  collections: [],
  limits: [],
  placeholders: [],
  renderMs: 0,
};

function writePage(res: ServerResponse, page: string): void {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(page),
  });
  res.end(page);
}

/** The query parameter a reloading frame carries on its page's URL: its own id (see client/bridge.ts). */
const FRAME_PARAM = '__frame';

/** The path and the query of a request target, without the frame parameter, and the frame it names (validated); undefined
 *  for a target URL cannot parse. */
function locate(
  target: string,
): { pathname: string; location: string; frame: string } | undefined {
  try {
    const url = new URL(target, 'http://localhost');
    const frame = frameOf(url.searchParams.get(FRAME_PARAM));
    url.searchParams.delete(FRAME_PARAM);
    return {
      pathname: url.pathname,
      location: url.pathname + url.search,
      frame,
    };
  } catch {
    return undefined;
  }
}

/** A frame id as the bridge makes it: a short run of letters, digits, `-` and `_`. Anything else is no id: ''. */
function frameOf(value: string | null | undefined): string {
  return value !== null && value !== undefined && /^[\w-]{1,64}$/.test(value)
    ? value
    : '';
}

/** The key of a page for one preview session and one frame: the hash of the preview cookie (of nothing, when there is
 *  none), the frame id ('' for none), and the path with its query. */
function keyOf(
  cookie: string | undefined,
  frame: string,
  location: string,
): string {
  return `${sessionOf(cookie)} ${frame} ${location}`;
}

/** The session of a request: the hash of its preview cookie's value, of nothing when there is none. */
function sessionOf(cookie: string | undefined): string {
  return createHash('sha256')
    .update(previewCookie(cookie) ?? '')
    .digest('hex');
}

/** The render answer with its mode. */
function answerOf(
  rendered: RenderResponse,
  mode: 'reload' | 'same',
): Uint8Array {
  const answer: RenderResponse = { ...rendered, mode };
  return new TextEncoder().encode(JSON.stringify(answer));
}

function previewCookie(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq !== -1 && pair.slice(0, eq).trim() === COOKIE_NAME) {
      return pair.slice(eq + 1).trim();
    }
  }
  return undefined;
}

/** The render answer, when its body is JSON with an `html` string. */
function parseRender(body: Uint8Array): RenderResponse | undefined {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  if (typeof (value as { html?: unknown }).html !== 'string') return undefined;
  return value as RenderResponse;
}

/** The overlay of a render request, as a key that is the same for the same overlay in any key order, and whether it is
 *  empty (no documents and no media). The key holds what the render reads of a draft and nothing else: the request also
 *  carries what differs at every send, such as the editor's count of its drafts. A request that is not JSON keys as its
 *  text and is not empty. */
function overlayOf(request: string): { key: string; empty: boolean } {
  let value: unknown;
  try {
    value = JSON.parse(request);
  } catch {
    return { key: request, empty: false };
  }
  const { documents, media, files } = (value ?? {}) as {
    documents?: unknown;
    media?: unknown;
    files?: unknown;
  };
  return {
    key: canonical({ documents, media, files }),
    empty: isEmptyObject(documents) && isEmptyObject(media),
  };
}

/** JSON text with every object's keys sorted, so equal values give equal text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .map(
        (name) =>
          `${JSON.stringify(name)}:${canonical((value as Record<string, unknown>)[name])}`,
      );
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function isEmptyObject(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 0
  );
}
