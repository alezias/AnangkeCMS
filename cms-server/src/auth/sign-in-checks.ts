// What ties the answer of a sign-in provider to the browser that asked: `state`, `nonce` and the PKCE verifier. They
// travel in a cookie, so the server keeps nothing for a sign-in that nobody finishes.

/** How long a sign-in with the provider may take. */
export const CHECKS_MS = 10 * 60_000;
// How many used ones are remembered. Past it the oldest is forgotten: the provider takes a code only once anyway.
const MAX_USED = 10_000;

export interface SignInChecks {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
}

export interface ChecksKeeper {
  /** The value of the cookie. */
  seal(checks: SignInChecks): string;
  /** The checks of a cookie, once. Undefined when it is none, is older than 10 minutes or was opened before. */
  open(cookie: string | undefined): SignInChecks | undefined;
}

// 256 random bits each, as base64url.
const COOKIE = /^(\d{1,15})\.([\w-]{43})\.([\w-]{43})\.([\w-]{43})$/;

export function createChecksKeeper(
  now: () => number = Date.now,
  maxUsed: number = MAX_USED,
): ChecksKeeper {
  // In the order they were used.
  const used = new Set<string>();
  return {
    seal: ({ state, nonce, verifier }) =>
      [now() + CHECKS_MS, state, nonce, verifier].join('.'),
    open(cookie) {
      const [, expires, state, nonce, verifier] =
        COOKIE.exec(cookie ?? '') ?? [];
      if (!state || !nonce || !verifier) return undefined;
      // Nobody signs the time: who changes it holds the cookie, and so only makes their own sign-in last longer.
      if (Number(expires) <= now() || used.has(state)) return undefined;
      used.add(state);
      for (const oldest of used) {
        if (used.size <= maxUsed) break;
        used.delete(oldest);
      }
      return { state, nonce, verifier };
    },
  };
}
