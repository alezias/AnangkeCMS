// The routes of signing in and out: GET /sign-in and GET /setup are the pages that a link from the server opens, and
// their forms come back here. They are registered only when the server has a sign-in.
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { emailOf } from '../auth/email.ts';
import type { OidcProvider } from '../auth/oidc.ts';
import { createRefusalLimit } from '../auth/refusal-limit.ts';
import { languageOf, WORDS } from '../auth/words.ts';
import { BodyTooLargeError, readBody } from './body.ts';
import { rejectUnlessContentType } from './guard.ts';
import { keepInvite, registerProviderRoutes } from './provider-routes.ts';
import { endSession, type SessionDeps, startSession } from './session.ts';
import {
  deadLinkPage,
  emergencyPage,
  LINK_SCRIPT,
  ownerFormPage,
  PAGE_STYLE,
  type PageContext,
  setupPage,
  signInPage,
  tooManyPage,
} from './sign-in-pages.ts';

export interface SignInRouteDeps extends SessionDeps {
  /** The site's name, shown above the title. */
  readonly siteName: string;
  /** The sign-in provider. Without it a link from the server is the only way in. */
  readonly provider?: OidcProvider | undefined;
  /** The time in milliseconds. */
  readonly now?: (() => number) | undefined;
}

const FORM_CONTENT_TYPE = /^application\/x-www-form-urlencoded\s*(;|$)/i;
const MAX_FORM_BYTES = 4096;
const NameSchema = z.string().trim().min(1).max(100);

const CONTENT_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // Not `no-referrer`: with it a browser sends the forms with `Origin: null`, and the Origin check refuses them.
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': CONTENT_POLICY,
  // A page can hold the token of a link.
  'Cache-Control': 'no-store',
};

/** The fields of a posted form, or the answer that refuses it. */
async function formOf(c: Context): Promise<URLSearchParams | Response> {
  const refused = rejectUnlessContentType(c.req.raw, FORM_CONTENT_TYPE);
  if (refused !== null) return refused;
  try {
    const bytes = await readBody(c.req.raw, MAX_FORM_BYTES);
    return new URLSearchParams(Buffer.from(bytes).toString('utf8'));
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      return new Response('Content Too Large', { status: 413 });
    throw error;
  }
}

/** Registers the sign-in pages, their forms and POST /sign-out on `app`. */
export function registerSignInRoutes(app: Hono, deps: SignInRouteDeps): void {
  const { store, log, siteName, provider, now } = deps;
  const refusals = createRefusalLimit(now);

  const contextOf = (c: Context): PageContext => {
    const language = languageOf(c.req.header('accept-language'));
    return { siteName, language, words: WORDS[language] };
  };
  // Where a link leads once it has signed a user in. Without an account of the provider they go to its button first, so
  // the next press links theirs while this session says who they are.
  const afterLink = (userId: string): string =>
    provider === undefined || store.issuersOf(userId).some(provider.isIssuer)
      ? '/'
      : '/sign-in';
  const refuseLink = (c: Context) => {
    if (!refusals.allow()) return c.html(tooManyPage(contextOf(c)), 429);
    log.warn('A sign-in link was refused: it is wrong, used or too old');
    return c.html(deadLinkPage(contextOf(c), provider !== undefined), 410);
  };

  for (const path of [
    '/sign-in',
    '/sign-in/*',
    '/setup',
    '/setup/*',
    '/auth/*',
  ])
    app.use(path, async (c, next) => {
      await next();
      for (const [name, value] of Object.entries(HEADERS))
        if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    });

  app.get('/sign-in', (c) => {
    // The one picture of these pages.
    if (provider?.google)
      c.header('Content-Security-Policy', `${CONTENT_POLICY}; img-src 'self'`);
    return c.html(signInPage(contextOf(c), provider));
  });
  app.get('/setup', (c) =>
    c.html(setupPage(contextOf(c), provider !== undefined)),
  );
  app.get('/sign-in/link.js', (c) =>
    c.body(LINK_SCRIPT, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
    }),
  );
  app.get('/sign-in/page.css', (c) =>
    c.body(PAGE_STYLE, 200, { 'Content-Type': 'text/css; charset=utf-8' }),
  );

  // The two landing pages send the token here. Neither uses the link up.
  app.post('/setup', async (c) => {
    const form = await formOf(c);
    if (form instanceof Response) return form;
    const token = form.get('token') ?? '';
    if (!store.setupLinkWorks(token)) return refuseLink(c);
    return c.html(
      ownerFormPage(contextOf(c), token, { name: '', email: '' }, provider),
    );
  });
  app.post('/sign-in', async (c) => {
    const form = await formOf(c);
    if (form instanceof Response) return form;
    const token = form.get('token') ?? '';
    const owner = store.emergencyLinkOwner(token);
    if (owner === undefined) {
      // An invite link leads to the provider's button, and waits in the browser until an account is linked.
      if (provider === undefined || !store.inviteLinkWorks(token))
        return refuseLink(c);
      keepInvite(c, token);
      return c.redirect('/sign-in', 303);
    }
    return c.html(
      emergencyPage(contextOf(c), token, owner.name || owner.email),
    );
  });

  app.post('/setup/owner', async (c) => {
    const form = await formOf(c);
    if (form instanceof Response) return form;
    const token = form.get('token') ?? '';
    const typed = {
      name: form.get('name') ?? '',
      email: form.get('email') ?? '',
    };
    const name = NameSchema.safeParse(typed.name).data;
    const email = emailOf(typed.email);
    if (name === undefined || email === undefined) {
      if (!store.setupLinkWorks(token)) return refuseLink(c);
      return c.html(ownerFormPage(contextOf(c), token, typed, provider), 400);
    }
    const owner = store.createFirstOwner(token, { name, email });
    if (owner === undefined) return refuseLink(c);
    log.info("The owner's account was created", { user: owner.id });
    startSession(c, deps, owner.id, 'link');
    return c.redirect(afterLink(owner.id), 303);
  });
  app.post('/sign-in/link', async (c) => {
    const form = await formOf(c);
    if (form instanceof Response) return form;
    const owner = store.useEmergencyLink(form.get('token') ?? '');
    if (owner === undefined) return refuseLink(c);
    startSession(c, deps, owner.id, 'link');
    return c.redirect(afterLink(owner.id), 303);
  });

  if (provider !== undefined)
    registerProviderRoutes(app, { ...deps, provider, contextOf });

  app.post('/sign-out', (c) => {
    endSession(c, deps);
    return c.redirect('/sign-in', 303);
  });
}
