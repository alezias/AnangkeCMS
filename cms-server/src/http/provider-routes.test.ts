import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  type FakeProvider,
  startOidcProvider,
} from '../../test/helpers/oidc-provider.ts';
import { createOidcProvider } from '../auth/oidc.ts';
import { type AuthStore, openAuthStore } from '../auth/store.ts';
import type { OidcSettings } from '../config/oidc.ts';

const MINUTE = 60_000;
const CMS = 'https://cms.example.com';
const CHECKS = '__Host-cms_sign_in';
const SESSION = '__Host-cms_session';
const REFUSED = 'A sign-in with the provider was refused';

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

const startFake = async (): Promise<FakeProvider> => {
  const fake = await startOidcProvider();
  closers.push(() => fake.close());
  fake.person = {
    sub: 'person-1',
    email: 'Olive@Example.org',
    email_verified: true,
  };
  return fake;
};

/** The cookies of an answer, by name, each with its value and its attributes. */
function cookiesOf(answer: Response) {
  return Object.fromEntries(
    answer.headers.getSetCookie().map((text) => {
      const [pair = '', ...attributes] = text.split('; ');
      const at = pair.indexOf('=');
      return [
        pair.slice(0, at),
        { value: pair.slice(at + 1), attributes: attributes.sort() },
      ];
    }),
  );
}
const CLEARED = {
  value: '',
  attributes: ['HttpOnly', 'Max-Age=0', 'Path=/', 'SameSite=Lax', 'Secure'],
};

async function rig(
  settings: Partial<OidcSettings> = {},
  role: 'owner' | 'editor' = 'owner',
) {
  const fake = await startFake();
  const root = await makeTestRoot();
  closers.push(() => removeTestRoot(root));
  const clock = { time: Date.parse('2026-03-01T00:00:00.000Z') };
  const now = () => clock.time;
  const store: AuthStore = await openAuthStore(join(root, 'accounts'), { now });
  closers.push(() => store.close());
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const appOf = (issuer: string, more: Partial<OidcSettings> = {}) =>
    createTestApp({
      ...fakeAppDeps(),
      signIn: {
        store,
        log,
        siteName: 'Example site',
        now,
        provider: createOidcProvider({
          settings: {
            issuer,
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            allowedDomains: [],
            google: false,
            ...settings,
            ...more,
          },
          cmsOrigin: CMS,
        }),
      },
    });
  const app = appOf(fake.issuer);
  const olive = store.createUser({
    email: 'olive@example.org',
    name: 'Olive',
    role,
  });

  /** Goes to the provider and back, up to the address and the cookie that the callback gets. */
  const reach = async (from = app, provider = fake) => {
    const start = await from.request('/sign-in/start');
    expect(start.status).toBe(302);
    const back = await provider.visit(start.headers.get('location') ?? '');
    return {
      path: `${back.pathname}${back.search}`,
      back,
      cookie: `${CHECKS}=${cookiesOf(start)[CHECKS]?.value}`,
    };
  };
  const signIn = async (from = app, provider = fake) => {
    const { path, cookie } = await reach(from, provider);
    return from.request(path, { headers: { cookie } });
  };
  const sessionIn = (answer: Response) =>
    store.sessionUser(cookiesOf(answer)[SESSION]?.value ?? '');
  const reasons = () =>
    log.warn.mock.calls.map(([message, fields]) => {
      expect(message).toBe(REFUSED);
      return fields;
    });
  return {
    fake,
    clock,
    store,
    log,
    app,
    appOf,
    olive,
    reach,
    signIn,
    sessionIn,
    reasons,
  };
}

/** Checks a page that refuses: its text, its way back, and that it signs nobody in and clears the checks. */
async function expectRefusal(
  answer: Response,
  status: number,
  text: string,
  button: string,
) {
  expect(answer.status).toBe(status);
  const page = (await answer.text()).replaceAll('&#39;', "'");
  expect(page).toContain(
    `<main><p>${text}</p><a class="button" href="/sign-in">${button}</a></main>`,
  );
  expect(cookiesOf(answer)).toEqual({ [CHECKS]: CLEARED });
}

const NOT_FINISHED = [
  400,
  'Sign-in did not finish. Try again. If it keeps happening, tell whoever runs this server.',
  'Try again',
] as const;
const NEEDS_LINK = [
  403,
  'You need a link to sign in the first time. Ask whoever runs the site for one.',
  'Use another account',
] as const;
const notAdded = (email: string) =>
  [
    403,
    `${email} cannot open this site. Ask the site's owner to add it.`,
    'Use another account',
  ] as const;

describe('GET /sign-in/start', () => {
  it('leads to the provider, with the checks in a cookie of this browser only', async () => {
    const { app, fake } = await rig();
    const answer = await app.request('/sign-in/start');
    expect(answer.status).toBe(302);
    const url = new URL(answer.headers.get('location') ?? '');
    expect(url.origin).toBe(fake.issuer);
    const { [CHECKS]: cookie, ...others } = cookiesOf(answer);
    expect(others).toEqual({});
    expect(cookie?.attributes).toEqual([
      'HttpOnly',
      'Max-Age=600',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    const [, state, nonce, verifier = ''] = cookie?.value.split('.') ?? [];
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('nonce')).toBe(nonce);
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier).digest('base64url'),
    );
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('comes back to the public address, whatever the request says its host is', async () => {
    const { app } = await rig();
    for (const headers of [
      {},
      { host: '127.0.0.1:4400' },
      {
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'http',
        forwarded: 'host=evil.example;proto=http',
      },
    ] as Array<Record<string, string>>) {
      const answer = await app.request('/sign-in/start', { headers });
      const url = new URL(answer.headers.get('location') ?? '');
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://cms.example.com/auth/callback',
      );
    }
  });

  it('says that the provider is down, and a link from the server works meanwhile', async () => {
    const { app, fake, store, olive, signIn, sessionIn, reasons } = await rig();
    fake.state = 'error';
    const down = await app.request('/sign-in/start', {
      headers: { 'accept-language': 'es' },
    });
    expect(down.status).toBe(503);
    expect(down.headers.getSetCookie()).toEqual([]);
    const name = new URL(fake.issuer).host;
    expect(await down.text()).toContain(
      `<p>${name} no responde. Vuelve a intentarlo en unos minutos. Si sigue pasando, avisa a quien administra este servidor.</p><a class="button" href="/sign-in">Volver a intentarlo</a>`,
    );
    expect(reasons()).toEqual([
      {
        reason: 'provider-down',
        code: 'ClientError OAUTH_RESPONSE_IS_NOT_CONFORM',
      },
    ]);
    const token = store.createEmergencyLink(olive.id) ?? '';
    const pressed = await app.request('/sign-in/link', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
    expect(sessionIn(pressed)).toEqual(olive);
    fake.state = 'up';
    expect(sessionIn(await signIn())).toEqual(olive);
  });
});

describe('GET /auth/callback', () => {
  it('signs the user with the email in, links the account, and keeps no token', async () => {
    const { fake, app, store, olive, log, signIn, sessionIn } = await rig();
    const answer = await signIn();
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe('/');
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    const { [CHECKS]: checks, [SESSION]: session } = cookiesOf(answer);
    expect(checks).toEqual(CLEARED);
    expect(session?.attributes).toEqual([
      'HttpOnly',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    expect(sessionIn(answer)).toEqual(olive);
    expect(store.userByIdentity(fake.issuer, 'person-1')).toEqual(olive);
    const home = await app.request('/', {
      headers: { cookie: `${SESSION}=${session?.value}` },
    });
    expect(home.status).toBe(200);

    // The account and not its email is what counts from now on.
    fake.person = { ...fake.person, email: 'new@example.org' };
    expect(sessionIn(await signIn())).toEqual(olive);
    expect(log.info.mock.calls).toEqual([
      [
        'An account of the sign-in provider was linked',
        { user: olive.id, issuer: fake.issuer },
      ],
      ['Signed in', { user: olive.id, method: 'oidc' }],
      ['Signed in', { user: olive.id, method: 'oidc' }],
    ]);
  });

  it('links an account of a second provider to the same user', async () => {
    const { appOf, olive, store, signIn, sessionIn } = await rig();
    await signIn();
    const second = await startFake();
    second.person = { ...second.person, sub: 'person-2' };
    const app = appOf(second.issuer);
    expect(sessionIn(await signIn(app, second))).toEqual(olive);
    expect(store.userByIdentity(second.issuer, 'person-2')).toEqual(olive);
  });

  it('refuses another account of the same provider with the email, and says so in the log', async () => {
    const { fake, store, olive, signIn, reasons } = await rig();
    await signIn();
    fake.person = { ...fake.person, sub: 'person-2' };
    await expectRefusal(await signIn(), ...notAdded('Olive@Example.org'));
    expect(store.userByIdentity(fake.issuer, 'person-2')).toBeUndefined();
    expect(reasons()).toEqual([{ reason: 'other-account', user: olive.id }]);
  });

  it('refuses an email that nobody added, and makes no account', async () => {
    const { fake, store, olive, signIn, reasons } = await rig();
    fake.person = { ...fake.person, email: 'ana@example.org' };
    await expectRefusal(await signIn(), ...notAdded('ana@example.org'));
    expect(store.userByEmail('ana@example.org')).toBeUndefined();
    expect(store.owners()).toEqual([olive]);
    expect(reasons()).toEqual([{ reason: 'unknown-email' }]);
  });

  it('refuses an email that the provider has not checked, whether it is listed or not', async () => {
    const { fake, signIn, reasons } = await rig();
    const name = new URL(fake.issuer).host;
    for (const email of ['olive@example.org', 'ana@example.org']) {
      fake.person = { ...fake.person, email, email_verified: false };
      await expectRefusal(
        await signIn(),
        403,
        `${name} has not confirmed the email of this account. Confirm it there, then try again.`,
        'Use another account',
      );
    }
    const reason = { reason: 'unverified-email' };
    expect(reasons()).toEqual([reason, reason]);
  });

  it('refuses a Google account with an address of the domain that the domain does not run', async () => {
    const { fake, olive, signIn, sessionIn, reasons } = await rig({
      google: true,
      allowedDomains: ['example.org'],
    });
    await expectRefusal(await signIn(), ...notAdded('Olive@Example.org'));
    expect(reasons()).toEqual([{ reason: 'other-domain' }]);
    fake.person = { ...fake.person, hd: 'example.org' };
    expect(sessionIn(await signIn())).toEqual(olive);
  });

  it('takes an answer once, also from a browser that kept the cookie', async () => {
    const { app, olive, reach, sessionIn, reasons } = await rig();
    const { path, cookie } = await reach();
    const first = await app.request(path, { headers: { cookie } });
    expect(sessionIn(first)).toEqual(olive);
    await expectRefusal(
      await app.request(path, { headers: { cookie } }),
      ...NOT_FINISHED,
    );
    expect(reasons()).toEqual([
      { reason: 'not-finished', code: 'NoChecksError' },
    ]);
  });

  it('takes no answer without the cookie, with the one of another browser, or after 10 minutes', async () => {
    const { app, fake, clock, reach } = await rig();
    const mine = await reach();
    const theirs = await reach();
    const asked = fake.requests.length;
    await expectRefusal(await app.request(mine.path), ...NOT_FINISHED);
    await expectRefusal(
      await app.request(mine.path, { headers: { cookie: theirs.cookie } }),
      ...NOT_FINISHED,
    );
    const unprefixed = mine.cookie.replace('__Host-', '');
    await expectRefusal(
      await app.request(mine.path, { headers: { cookie: unprefixed } }),
      ...NOT_FINISHED,
    );
    clock.time += 10 * MINUTE;
    await expectRefusal(
      await app.request(mine.path, { headers: { cookie: mine.cookie } }),
      ...NOT_FINISHED,
    );
    expect(fake.requests).toHaveLength(asked);
  });

  it('refuses a token with another nonce', async () => {
    const { fake, signIn } = await rig();
    fake.forged = { nonce: 'x'.repeat(43) };
    await expectRefusal(await signIn(), ...NOT_FINISHED);
  });

  it('gives a page and clears the cookie when the provider answers with an error', async () => {
    const { fake, signIn, reasons } = await rig();
    fake.refusal = 'access_denied';
    await expectRefusal(await signIn(), ...NOT_FINISHED);
    expect(reasons()).toEqual([
      {
        reason: 'not-finished',
        code: 'AuthorizationResponseError OAUTH_AUTHORIZATION_RESPONSE_ERROR access_denied',
      },
    ]);
  });

  it('says that the provider is down when it goes down on the way back', async () => {
    const { app, fake, reach, reasons } = await rig();
    const { path, cookie } = await reach();
    fake.state = 'error';
    await expectRefusal(
      await app.request(path, { headers: { cookie } }),
      503,
      `${new URL(fake.issuer).host} does not answer. Try again in a few minutes. If it keeps happening, tell whoever runs this server.`,
      'Try again',
    );
    expect(reasons()).toMatchObject([{ reason: 'provider-down' }]);
  });

  it('asks the provider about 10 answers at a time, and links work meanwhile', async () => {
    const { app, fake, store, olive, reach, signIn, sessionIn, reasons } =
      await rig();
    const ways = [];
    for (let time = 0; time < 11; time += 1) ways.push(await reach());
    const last = ways.pop();
    fake.state = 'silent';
    const waiting = ways.map(({ path, cookie }) =>
      app.request(path, { headers: { cookie } }),
    );
    const asked = () => fake.requests.filter((path) => path === '/token');
    await vi.waitFor(() => expect(asked()).toHaveLength(10));
    await expectRefusal(
      await app.request(last?.path ?? '', {
        headers: { cookie: last?.cookie ?? '' },
      }),
      503,
      NOT_FINISHED[1],
      NOT_FINISHED[2],
    );
    expect(asked()).toHaveLength(10);
    expect(reasons()).toEqual([
      { reason: 'not-finished', code: 'TooManyAtOnceError' },
    ]);
    const token = store.createEmergencyLink(olive.id) ?? '';
    const pressed = await app.request('/sign-in/link', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
    expect(sessionIn(pressed)).toEqual(olive);
    fake.dropAll();
    for (const answer of await Promise.all(waiting))
      expect(answer.status).toBe(503);
    fake.state = 'up';
    expect(sessionIn(await signIn())).toEqual(olive);
  });

  it('logs 30 refusals a minute, and gives everyone their page', async () => {
    const { app, clock, log } = await rig();
    for (let time = 0; time < 31; time += 1)
      await expectRefusal(await app.request('/auth/callback'), ...NOT_FINISHED);
    expect(log.warn).toHaveBeenCalledTimes(30);
    clock.time += MINUTE;
    await app.request('/auth/callback');
    expect(log.warn).toHaveBeenCalledTimes(31);
  });
});

describe('the first sign-in with a Google account', () => {
  /** A callback in a browser that may have a session already. */
  const signInWith = async (
    { app, reach }: Awaited<ReturnType<typeof rig>>,
    sessionId?: string,
  ) => {
    const { path, cookie } = await reach();
    const session = sessionId ? `; ${SESSION}=${sessionId}` : '';
    return app.request(path, { headers: { cookie: `${cookie}${session}` } });
  };

  it('links an address of gmail.com or of an organization by itself', async () => {
    const { fake, store, signIn, sessionIn, olive } = await rig({
      google: true,
    });
    const gmail = store.createUser({
      email: 'ana@gmail.com',
      name: 'Ana',
      role: 'editor',
    });
    fake.person = { sub: 'a', email: gmail.email, email_verified: true };
    expect(sessionIn(await signIn())).toEqual(gmail);
    fake.person = {
      sub: 'o',
      email: olive.email,
      email_verified: true,
      hd: 'example.org',
    };
    expect(sessionIn(await signIn())).toEqual(olive);
  });

  it('refuses another address without a session of its user', async () => {
    const all = await rig({ google: true });
    const { fake, store, olive, reasons } = all;
    const ana = store.createUser({
      email: 'ana@example.org',
      name: 'Ana',
      role: 'editor',
    });
    await expectRefusal(await signInWith(all), ...NEEDS_LINK);
    const anas = store.createSession(ana.id, 'link');
    for (const sessionId of [anas, 'made-up'])
      await expectRefusal(await signInWith(all, sessionId), ...NEEDS_LINK);
    // Her session is neither ended nor replaced.
    expect(store.sessionUser(anas)).toEqual(ana);
    const ended = store.createSession(olive.id, 'link');
    store.endSession(ended);
    await expectRefusal(await signInWith(all, ended), ...NEEDS_LINK);
    expect(store.issuersOf(olive.id)).toEqual([]);
    const reason = { reason: 'uncertain-email', user: olive.id };
    expect(reasons()).toEqual([reason, reason, reason, reason]);
    // The same page for an address that is not listed, so it tells nobody which ones are.
    fake.person = { ...fake.person, email: 'nobody@example.org' };
    await expectRefusal(await signInWith(all), ...NEEDS_LINK);
  });

  it('links another address in a browser where its user is signed in, and then knows the account', async () => {
    const all = await rig({ google: true });
    const { fake, store, olive, signIn, sessionIn } = all;
    const earlier = store.createSession(olive.id, 'link');
    const answer = await signInWith(all, earlier);
    expect(sessionIn(answer)).toEqual(olive);
    expect(store.sessionUser(earlier)).toBeUndefined();
    expect(store.userByIdentity(fake.issuer, 'person-1')).toEqual(olive);
    expect(sessionIn(await signIn())).toEqual(olive);
  });
});

describe('an organization with two domains', () => {
  it('links an address of the second at the first sign-in when both are allowed', async () => {
    const { fake, olive, signIn, sessionIn, reasons } = await rig({
      google: true,
      allowedDomains: ['example.com', 'example.org'],
    });
    for (const hd of ['other.example', undefined]) {
      fake.person = { ...fake.person, hd };
      await expectRefusal(await signIn(), ...notAdded('Olive@Example.org'));
    }
    fake.person = { ...fake.person, hd: 'example.com' };
    expect(sessionIn(await signIn())).toEqual(olive);
    expect(sessionIn(await signIn())).toEqual(olive);
    // A linked account is refused as well once its organization is not allowed.
    fake.person = { ...fake.person, hd: 'other.example' };
    await expectRefusal(await signIn(), ...notAdded('Olive@Example.org'));
    const reason = { reason: 'other-domain' };
    expect(reasons()).toEqual([reason, reason, reason]);
  });

  it('links such an address only after a link from the server when no domains are set', async () => {
    const { app, fake, store, olive, reach, signIn, sessionIn, reasons } =
      await rig({ google: true });
    fake.person = { ...fake.person, hd: 'example.com' };
    await expectRefusal(await signIn(), ...NEEDS_LINK);
    const { path, cookie } = await reach();
    const session = store.createSession(olive.id, 'link');
    const linked = await app.request(path, {
      headers: { cookie: `${cookie}; ${SESSION}=${session}` },
    });
    expect(sessionIn(linked)).toEqual(olive);
    expect(sessionIn(await signIn())).toEqual(olive);
    expect(reasons()).toEqual([{ reason: 'uncertain-email', user: olive.id }]);
  });
});

describe('a second Google account with the email', () => {
  it('stays refused, also in a browser where the user is signed in', async () => {
    const { app, fake, store, olive, reach, signIn, reasons } = await rig({
      google: true,
    });
    store.linkIdentity(fake.issuer, 'first', olive.id);
    const session = store.createSession(olive.id, 'link');
    const again = async () => {
      const { path, cookie } = await reach();
      return app.request(path, {
        headers: { cookie: `${cookie}; ${SESSION}=${session}` },
      });
    };
    await expectRefusal(await again(), ...NEEDS_LINK);
    await expectRefusal(await signIn(), ...NEEDS_LINK);
    fake.person = { ...fake.person, hd: 'example.org' };
    await expectRefusal(await again(), ...notAdded('Olive@Example.org'));
    expect(store.userByIdentity(fake.issuer, 'person-1')).toBeUndefined();
    expect(store.sessionUser(session)).toEqual(olive);
    const reason = { reason: 'other-account', user: olive.id };
    expect(reasons()).toEqual([reason, reason, reason]);
  });
});

describe('where a link from the server leads', () => {
  const press = (
    app: ReturnType<typeof createTestApp>,
    path: string,
    fields: Record<string, string>,
  ) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });

  it('is the button until the user has an account of this provider', async () => {
    const { app, fake, store, olive, sessionIn, signIn } = await rig();
    const link = async () => {
      const token = store.createEmergencyLink(olive.id) ?? '';
      const answer = await press(app, '/sign-in/link', { token });
      expect(answer.status).toBe(303);
      expect(sessionIn(answer)).toEqual(olive);
      return answer;
    };
    store.linkIdentity('https://other.example', 'x', olive.id);
    const first = await link();
    expect(first.headers.get('location')).toBe('/sign-in');
    const session = cookiesOf(first)[SESSION]?.value;
    const page = await app.request('/sign-in', {
      headers: { cookie: `${SESSION}=${session}` },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('href="/sign-in/start"');
    await signIn();
    expect(store.issuersOf(olive.id)).toContain(fake.issuer);
    expect((await link()).headers.get('location')).toBe('/');
  });

  it('is the button for the owner that a setup link makes', async () => {
    const { app, store, sessionIn } = await rig({}, 'editor');
    const answer = await press(app, '/setup/owner', {
      token: store.createSetupLink() ?? '',
      name: 'Ana',
      email: 'ana@example.org',
    });
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/sign-in');
    expect(sessionIn(answer)?.email).toBe('ana@example.org');
  });
});

describe('the pages', () => {
  it('show the picture of Google only when the provider is Google, and no page sends a form elsewhere', async () => {
    const google = (await rig({ google: true })).app;
    const other = (await rig()).app;
    const policy =
      "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
    const policyOf = async (app: typeof google, path: string) =>
      (await app.request(path)).headers.get('content-security-policy');
    expect(await policyOf(google, '/sign-in')).toBe(
      `${policy}; img-src 'self'`,
    );
    expect(await policyOf(other, '/sign-in')).toBe(policy);
    expect(await policyOf(google, '/setup')).toBe(policy);
    expect(await policyOf(google, '/auth/callback')).toBe(policy);

    const picture = await google.request('/sign-in/google.png');
    expect(picture.headers.get('content-type')).toBe('image/png');
    expect(picture.headers.get('cache-control')).toBe('private, max-age=86400');
    const bytes = Buffer.from(await picture.arrayBuffer());
    // The file as Google publishes it.
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      'd1ce9c2af0b10a7333abc99bc706f9a6a199e5b65bf3e3009624f076b8638e6a',
    );
    expect((await other.request('/sign-in/google.png')).status).toBe(404);
  });
});

it('writes no code, token, state, email or secret to the log', async () => {
  const { app, fake, log, reach, signIn } = await rig();
  const seen: string[] = [];
  const through = async () => {
    const { path, back, cookie } = await reach();
    seen.push(...(cookie.split('=')[1]?.split('.').slice(1) ?? []));
    seen.push(back.searchParams.get('state') ?? 'none');
    await app.request(path, { headers: { cookie } });
    await app.request(path, { headers: { cookie } });
  };
  await through();
  fake.forged = { nonce: 'x'.repeat(43) };
  await through();
  fake.forged = {};
  fake.person = { ...fake.person, sub: 'person-2' };
  await through();
  fake.person = { ...fake.person, email: 'ana@example.org' };
  await through();
  fake.refusal = 'olive@example.org';
  await signIn();
  const text = JSON.stringify(
    [log.info, log.warn, log.error].map((write) => write.mock.calls),
  );
  expect(text).toContain('other-account');
  expect(fake.secrets.length).toBeGreaterThan(8);
  for (const secret of [
    ...seen,
    ...fake.secrets,
    CLIENT_SECRET,
    'example.org',
    'Example.org',
  ])
    expect(text).not.toContain(secret);
});
