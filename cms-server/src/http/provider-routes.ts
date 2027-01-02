// Signing in with a provider: GET /sign-in/start leads to it, and GET /auth/callback is where it sends the browser
// back. They are registered only when the server has a provider.
import { readFile } from 'node:fs/promises';
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  failureCode,
  type OidcProvider,
  ProviderDownError,
} from '../auth/oidc.ts';
import { createRefusalLimit } from '../auth/refusal-limit.ts';
import { CHECKS_MS, createChecksKeeper } from '../auth/sign-in-checks.ts';
import { type SessionDeps, sessionUserOf, startSession } from './session.ts';
import { type PageContext, refusalPage } from './sign-in-pages.ts';

interface ProviderRouteDeps extends SessionDeps {
  readonly provider: OidcProvider;
  /** The time in milliseconds. */
  readonly now?: (() => number) | undefined;
  readonly contextOf: (c: Context) => PageContext;
}

/** Google's own file, unchanged (THIRD_PARTY_NOTICES.md). */
const GOOGLE_G = new URL('./google-g.png', import.meta.url);

/** The browser did not start this sign-in, or did more than 10 minutes ago, or has finished it. */
class NoChecksError extends Error {
  override name = 'NoChecksError';
}

/** So many others are being checked that this answer is not. */
class TooManyAtOnceError extends Error {
  override name = 'TooManyAtOnceError';
}
// Anyone can come back with an invented code, and each one is a request to the provider in the name of this server.
const MAX_AT_ONCE = 10;

const COOKIE = 'cms_sign_in';
// The token of an invite link that was opened in this browser. It signs nobody in.
const INVITE_COOKIE = 'cms_invite';
// Long enough to try another account, or to make one.
const INVITE_COOKIE_SECONDS = 60 * 60;
// `Lax`, since the provider's redirect comes from another site.
const COOKIE_OPTIONS = {
  prefix: 'host',
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
} as const;

/** Keeps the token of an invite link in the browser, for when the provider sends it back. */
export function keepInvite(c: Context, token: string): void {
  setCookie(c, INVITE_COOKIE, token, {
    ...COOKIE_OPTIONS,
    maxAge: INVITE_COOKIE_SECONDS,
  });
}

export function registerProviderRoutes(
  app: Hono,
  deps: ProviderRouteDeps,
): void {
  const { store, log, provider, now, contextOf } = deps;
  const checksKeeper = createChecksKeeper(now);
  // For the log only: everyone gets their page, and nobody can fill the log with refused sign-ins.
  const logged = createRefusalLimit(now);
  const warn = (reason: string, fields: Record<string, string> = {}): void => {
    if (logged.allow())
      log.warn('A sign-in with the provider was refused', {
        reason,
        ...fields,
      });
  };

  const notAdded = (c: Context, email: string) => {
    const context = contextOf(c);
    const { words } = context;
    return c.html(
      refusalPage(context, words.notAdded(email), words.useAnother),
      403,
    );
  };
  const needsLink = (c: Context) => {
    const context = contextOf(c);
    const { words } = context;
    return c.html(
      refusalPage(context, words.needsFirstLink, words.useAnother),
      403,
    );
  };
  const failed = (c: Context, error: unknown) => {
    const context = contextOf(c);
    const { words } = context;
    const down = error instanceof ProviderDownError;
    warn(down ? 'provider-down' : 'not-finished', { code: failureCode(error) });
    return c.html(
      refusalPage(
        context,
        down ? words.providerDown(provider.name) : words.notFinished,
        words.tryAgain,
      ),
      down || error instanceof TooManyAtOnceError ? 503 : 400,
    );
  };

  app.get('/sign-in/start', async (c) => {
    try {
      const { url, checks } = await provider.begin();
      setCookie(c, COOKIE, checksKeeper.seal(checks), {
        ...COOKIE_OPTIONS,
        maxAge: CHECKS_MS / 1000,
      });
      return c.redirect(url.href);
    } catch (error) {
      return failed(c, error);
    }
  });

  let atOnce = 0;
  const finish: OidcProvider['finish'] = async (query, checks) => {
    if (atOnce >= MAX_AT_ONCE) throw new TooManyAtOnceError();
    atOnce += 1;
    try {
      return await provider.finish(query, checks);
    } finally {
      atOnce -= 1;
    }
  };

  app.get('/auth/callback', async (c) => {
    // First, so it is gone whatever the answer is.
    const cookie = getCookie(c, COOKIE, 'host');
    deleteCookie(c, COOKIE, COOKIE_OPTIONS);
    // The address holds the code, so nothing that the page loads is told it.
    c.header('Referrer-Policy', 'no-referrer');
    try {
      const checks = checksKeeper.open(cookie);
      if (checks === undefined) throw new NoChecksError();
      const answer = await finish(new URL(c.req.url).searchParams, checks);
      if (answer.kind === 'unverified-email') {
        warn(answer.kind);
        const context = contextOf(c);
        const { words } = context;
        return c.html(
          refusalPage(
            context,
            words.unverified(provider.name),
            words.useAnother,
          ),
          403,
        );
      }
      if (answer.kind === 'other-domain') {
        warn(answer.kind);
        return notAdded(c, answer.email);
      }
      const { account } = answer;
      const inviteToken = getCookie(c, INVITE_COOKIE, 'host');
      const found = store.signInWithProvider(account, {
        signedInAs: sessionUserOf(c, deps)?.id,
        inviteToken,
      });
      if (found.kind !== 'known' && found.kind !== 'linked') {
        warn(
          found.kind,
          found.kind === 'unknown-email' ? {} : { user: found.user.id },
        );
        // The page depends on the account alone, so it does not say whether the email is listed.
        return account.emailIsCertain
          ? notAdded(c, account.email)
          : needsLink(c);
      }
      if (found.kind === 'linked')
        log.info('An account of the sign-in provider was linked', {
          user: found.user.id,
          issuer: account.issuer,
        });
      if (inviteToken !== undefined)
        deleteCookie(c, INVITE_COOKIE, COOKIE_OPTIONS);
      startSession(c, deps, found.user.id, 'oidc');
      return c.redirect('/');
    } catch (error) {
      return failed(c, error);
    }
  });

  if (provider.google)
    app.get('/sign-in/google.png', async (c) =>
      c.body(await readFile(GOOGLE_G), 200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=86400',
      }),
    );
}
