// The preview URL of a site path: the path check, the URL on the preview origin with a
// fresh token, and the warm-up that the first call of a session makes. Pure apart from what is injected: the clock, the
// warm-up call and the log.
import { mintPreviewToken } from 'preview-contract';
import type { Logger } from '../log.ts';

/** The query parameter that carries a preview token. The node's gate reads this name (preview-render-server/src/serve/gate.ts). */
const TOKEN_PARAM = 'preview_token';
/** How long a preview token lives, in seconds. */
const TOKEN_TTL_SECONDS = 60;
/** The margin kept between the warm-up's suppression window and the node's idle time: the node ends its session after its idle
 *  time with no call, so the window must end before that. */
const WARM_MARGIN_MS = 60 * 1000;

/** How long after a successful warm-up the next preview URL does not warm again: the node's idle time (the site's
 *  `renderIsolation.idleMinutes`, which the node reads too) less a margin. A warm-up inside the window finds the node's session
 *  still alive, because the session is kept by a call at most that long ago. */
export function suppressionMsOf(idleMs: number): number {
  return Math.max(0, idleMs - WARM_MARGIN_MS);
}

/** The text of the 400 answer for a path that is not a site path. */
export const INVALID_PATH_MESSAGE =
  'The path must start with a single "/" and hold no scheme, host, backslash or control character.';

/** A path that starts with one slash: not `//` and not `/\`. */
const SINGLE_SLASH = /^\/(?![\\/])/;
/** A percent-encoded backslash, in any case. A decoder turns it into a backslash, so it is refused here too. */
const ENCODED_BACKSLASH = /%5c/i;

/**
 * True when a query parameter of the path is `preview_token`, however it is spelled. Each segment after `?` or `&` is read
 * the way the gate reads it (its first name, decoded, through URLSearchParams), so `preview%5Ftoken=x` and a bare
 * `preview_token` count too. The fragment is never sent, so it is cut first: a `#` ends the query.
 */
function carriesTokenParam(path: string): boolean {
  const query = path.split('#')[0] ?? '';
  return query
    .split(/[?&]/)
    .slice(1)
    .some((segment) => {
      const [pair] = [...new URLSearchParams(segment)];
      return pair?.[0] === TOKEN_PARAM;
    });
}

/**
 * True for a site path: one leading slash, then a path with no backslash, no encoded backslash and no control character.
 * This refuses a scheme (`http://`, `javascript:`), a host (`//host`, `/\host`) and a path with no leading slash.
 */
export function isSitePath(path: string): boolean {
  if (!SINGLE_SLASH.test(path)) return false;
  if (path.includes('\\') || ENCODED_BACKSLASH.test(path)) return false;
  // A token the caller put in the path would sit beside ours, and the node's gate needs every token to verify.
  if (carriesTokenParam(path)) return false;
  return ![...path].some((char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });
}

/** What the URL of a path needs: the origin, the path, the site and its token secret, and the time in seconds. */
interface PreviewUrlInput {
  readonly origin: string;
  readonly path: string;
  readonly site: string;
  readonly secret: string;
  /** Unix time in seconds, the token's clock. */
  readonly now: number;
}

/**
 * The URL of `path` on the preview origin, with a fresh token in its query. The token joins the query with `&` when the
 * path has one, else with `?`. A `#fragment` of the path stays last.
 */
export function previewUrlOf(input: PreviewUrlInput): string {
  const { origin, path, site, secret, now } = input;
  const token = mintPreviewToken({
    secret,
    site,
    ttlSeconds: TOKEN_TTL_SECONDS,
    now,
  });
  const hash = path.indexOf('#');
  // A stray `%` (not followed by two hex digits) and a space are encoded, so the URL parses to the path that was asked for.
  const base = (hash === -1 ? path : path.slice(0, hash))
    .replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
    .replaceAll(' ', '%20');
  const fragment = hash === -1 ? '' : path.slice(hash);
  const separator = base.includes('?') ? '&' : '?';
  return `${origin}${base}${separator}${TOKEN_PARAM}=${token}${fragment}`;
}

/** What the warm-up needs: the node's warm-up call, the clock in milliseconds, the node's idle time, and the log. */
interface WarmUpOptions {
  /** Resolves when the node answers the warm-up. Rejects when it does not. */
  readonly warm: () => Promise<void>;
  /** The clock, in milliseconds. */
  readonly now: () => number;
  /** The node's idle time, in milliseconds: the window of a warm-up is derived from it (`suppressionMsOf`). */
  readonly idleMs: number;
  /** Called when a warm-up is due, before it is called: the node's mode is no longer known to hold. */
  readonly due?: (() => void) | undefined;
  readonly log: Logger;
}

/** The warm-up of a session: a call warms the node when it is due, and `expire` makes the next call due. */
export interface WarmUp {
  (): Promise<void>;
  /** Forgets the stamp of the last success, so the next call warms again. Called when the node's session is known to be gone. */
  expire(): void;
}

/**
 * The warm-up of a session: a call calls `warm` when no warm-up succeeded within the suppression window (`suppressionMsOf`
 * the node's idle time), or after `expire`. The stamp of the last success is the only state, and it is set only after a
 * success, so a failed warm-up is tried again on the next call. A failure is logged and does not throw, so the caller still
 * answers.
 */
export function createWarmUp(options: WarmUpOptions): WarmUp {
  const { warm, now, log, due } = options;
  const suppressMs = suppressionMsOf(options.idleMs);
  let warmedAt: number | undefined;
  const warmUp = async (): Promise<void> => {
    if (warmedAt !== undefined && now() - warmedAt < suppressMs) return;
    due?.();
    try {
      await warm();
      warmedAt = now();
    } catch (error) {
      log.warn('the preview warm-up failed', {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  };
  return Object.assign(warmUp, {
    expire(): void {
      warmedAt = undefined;
    },
  });
}
