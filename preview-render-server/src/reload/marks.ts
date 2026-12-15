// Reload mode. A page the site marks to reload is never patched: its render is kept for a short time, per preview
// session and path, newest wins. The render answer says whether the frame must load the page again (`reload`) or
// already shows this render (`same`). The frame's GET of the page then gets the kept render, composed with the built
// page (compose.ts), with no-store. The session is the preview cookie's value, hashed, so no token is kept in clear.
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RenderResponse } from 'preview-protocol';
import { COOKIE_NAME } from '../serve/gate.ts';
import { composeReloadPage } from './compose.ts';

/** How long a kept render waits for the frame to load it. A reload follows a draft within about a second. */
export const KEPT_MS = 30_000;
/** The most pages kept at once; the least recently used goes first. */
const MAX_PAGES = 64;

interface ReloadMarksOptions {
  /** The marked paths, as the site config writes them. */
  readonly paths: readonly string[];
  /** The built HTML a path loads from (built.ts). Undefined when the build has no page for it. */
  readonly builtPage: (pathname: string) => string | undefined;
  /** Milliseconds since an epoch. Default: Date.now. */
  readonly now?: () => number;
  /** How long a kept render is served. Default KEPT_MS. */
  readonly keptMs?: number;
}

interface RenderMarkInput {
  /** The request's Cookie header, if any. */
  readonly cookie: string | undefined;
  /** The `path` query of the render request. */
  readonly path: string;
  /** The render request's JSON body: the overlay's `{ documents, media }`. */
  readonly request: string;
  readonly status: number;
  /** The render answer's JSON body. */
  readonly body: Uint8Array;
}

export interface ReloadMarks {
  /** The render answer with its `mode` when the page is marked; any other answer as it is. */
  mark(input: RenderMarkInput): Uint8Array;
  /** Answers a GET of a marked page that has a kept render, and returns true. Otherwise writes nothing and returns false. */
  serve(
    req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    res: ServerResponse,
  ): boolean;
}

interface Entry {
  /** The newest render of the page for this session: its HTML, its overlay (as overlayOf keys it) and when it was kept. */
  kept?: {
    readonly html: string;
    readonly overlay: string;
    readonly at: number;
  };
  /** The overlay of the render the frame loaded last, or undefined while the frame shows the built page. */
  served?: string | undefined;
}

export function createReloadMarks(options: ReloadMarksOptions): ReloadMarks {
  const marked = new Set(options.paths);
  const now = options.now ?? Date.now;
  const keptMs = options.keptMs ?? KEPT_MS;
  const entries = new Map<string, Entry>();

  const remember = (key: string, entry: Entry): void => {
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > MAX_PAGES) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  return {
    mark({ cookie, path, request, status, body }) {
      const target = locate(path);
      if (status !== 200 || target === undefined) return body;
      if (!marked.has(target.pathname)) return body;
      const rendered = parseRender(body);
      if (rendered === undefined) return body;
      const key = keyOf(cookie, target.location);
      const entry = entries.get(key) ?? {};
      const overlay = overlayOf(request);
      // The overlay decides, not the HTML: a render is not the same text twice (a carousel names itself with a random
      // class). Before any reload, an empty overlay means the built page, which is the saved content.
      const same =
        entry.served === undefined
          ? overlay.empty
          : overlay.key === entry.served;
      entry.kept = { html: rendered.html, overlay: overlay.key, at: now() };
      remember(key, entry);
      const answer: RenderResponse = {
        ...rendered,
        mode: same ? 'same' : 'reload',
      };
      return new TextEncoder().encode(JSON.stringify(answer));
    },

    serve(req, res) {
      if (req.method !== 'GET') return false;
      const target = locate(req.url ?? '/');
      if (target === undefined || !marked.has(target.pathname)) return false;
      const key = keyOf(req.headers.cookie, target.location);
      const entry = entries.get(key);
      if (entry?.kept !== undefined && now() - entry.kept.at < keptMs) {
        const built = options.builtPage(target.pathname);
        const page =
          built === undefined
            ? undefined
            : composeReloadPage(built, entry.kept.html);
        if (page !== undefined) {
          entry.served = entry.kept.overlay;
          res.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-length': Buffer.byteLength(page),
          });
          res.end(page);
          return true;
        }
      }
      // Nothing kept: the frame loads the built file, which the request will serve.
      if (entry !== undefined) entry.served = undefined;
      return false;
    },
  };
}

/** The path and the query of a request target, as the key of a page; undefined for a target URL cannot parse. */
function locate(
  target: string,
): { pathname: string; location: string } | undefined {
  try {
    const url = new URL(target, 'http://localhost');
    return { pathname: url.pathname, location: url.pathname + url.search };
  } catch {
    return undefined;
  }
}

/** The key of a page for one preview session: the hash of the preview cookie (of nothing, when there is none). */
function keyOf(cookie: string | undefined, location: string): string {
  const session = createHash('sha256')
    .update(previewCookie(cookie) ?? '')
    .digest('hex');
  return `${session} ${location}`;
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
 *  empty (no documents and no media). A request that is not JSON keys as its text and is not empty. */
function overlayOf(request: string): { key: string; empty: boolean } {
  let value: unknown;
  try {
    value = JSON.parse(request);
  } catch {
    return { key: request, empty: false };
  }
  const { documents, media } = (value ?? {}) as {
    documents?: unknown;
    media?: unknown;
  };
  return {
    key: canonical(value),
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
