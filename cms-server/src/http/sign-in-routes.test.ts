import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { type AuthStore, openAuthStore } from '../auth/store.ts';

const MINUTE = 60_000;
const roots: string[] = [];
const stores: AuthStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

async function rig() {
  const root = await makeTestRoot();
  roots.push(root);
  const clock = { time: Date.parse('2026-03-01T00:00:00.000Z') };
  const now = () => clock.time;
  const store = await openAuthStore(join(root, 'accounts'), { now });
  stores.push(store);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = createTestApp({
    ...fakeAppDeps(),
    signIn: { store, log, siteName: 'Tea & <Cake>', now },
  });
  const post = (
    path: string,
    fields: Record<string, string>,
    headers: Record<string, string> = {},
  ) =>
    app.request(path, {
      method: 'POST',
      headers: {
        origin: 'http://cms.localhost:4400',
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams(fields).toString(),
    });
  const setupToken = (): string => {
    const token = store.createSetupLink();
    if (token === undefined) throw new Error('no link');
    return token;
  };
  const emergency = (name = 'Olive') => {
    const owner = store.createUser({
      email: `${name.length}@example.org`,
      name,
      role: 'owner',
    });
    const token = store.createEmergencyLink(owner.id);
    if (token === undefined) throw new Error('no link');
    return { owner, token };
  };
  return { clock, store, log, app, post, setupToken, emergency };
}

const OWNER = { name: ' Olive ', email: 'Olive@Example.org' };

/** The session id that an answer sets, and the attributes of its cookie. */
function cookieOf(answer: Response) {
  const [pair = '', ...attributes] = (
    answer.headers.get('set-cookie') ?? ''
  ).split('; ');
  const [name, value = ''] = pair.split('=');
  return { name, value, attributes: attributes.sort() };
}

describe('the pages', () => {
  it.each(['/sign-in', '/setup'])(
    'GET %s runs one script, sends its form here only, and is kept by no cache',
    async (path) => {
      const { app } = await rig();
      const answer = await app.request(path);
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toMatch(/^text\/html/);
      expect(answer.headers.get('cache-control')).toBe('no-store');
      // With `no-referrer` the browser would send the form with no origin, and it would be refused.
      expect(answer.headers.get('referrer-policy')).toBe('same-origin');
      expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
      expect(answer.headers.get('content-security-policy')).toBe(
        "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      );
      const page = await answer.text();
      expect(page.match(/<script[^>]*>/gi)).toEqual([
        '<script src="/sign-in/link.js" defer>',
      ]);
      expect(page).toContain(`method="post" action="${path}"`);
      expect(page).toContain('Tea &amp; &lt;Cake&gt;');
    },
  );

  it('serves the script and the stylesheet', async () => {
    const { app } = await rig();
    const script = await app.request('/sign-in/link.js');
    expect(script.headers.get('content-type')).toBe(
      'text/javascript; charset=utf-8',
    );
    expect(await script.text()).toContain('/^[\\w-]{43}$/');
    const style = await app.request('/sign-in/page.css');
    expect(style.headers.get('content-type')).toBe('text/css; charset=utf-8');
  });

  it("speaks the browser's language", async () => {
    const { app } = await rig();
    const spanish = await app.request('/sign-in', {
      headers: { 'accept-language': 'es-MX,es;q=0.9,en;q=0.8' },
    });
    const page = await spanish.text();
    expect(page).toContain('<html lang="es">');
    expect(page).toContain('<h1>Ingresar</h1>');
    expect(await (await app.request('/sign-in')).text()).toContain(
      '<h1>Sign in</h1>',
    );
  });
});

describe('the setup link', () => {
  it('shows the form as often as it is opened, then makes the owner once and signs them in', async () => {
    const { app, store, log, post, setupToken } = await rig();
    const token = setupToken();
    for (let time = 0; time < 2; time += 1) {
      const form = await post('/setup', { token });
      expect(form.status).toBe(200);
      expect(await form.text()).toContain(`name="token" value="${token}"`);
    }
    const made = await post('/setup/owner', { token, ...OWNER });
    expect(made.status).toBe(303);
    expect(made.headers.get('location')).toBe('/');
    const [owner] = store.owners();
    expect(owner).toEqual({
      id: owner?.id,
      name: 'Olive',
      email: 'olive@example.org',
      role: 'owner',
    });
    const { name, value, attributes } = cookieOf(made);
    expect(name).toBe('__Host-cms_session');
    expect(attributes).toEqual([
      'HttpOnly',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    expect(store.sessionUser(value)).toEqual(owner);
    expect(log.info.mock.calls).toEqual([
      ["The owner's account was created", { user: owner?.id }],
      ['Signed in', { user: owner?.id, method: 'link' }],
    ]);

    const again = await post('/setup/owner', { token, ...OWNER });
    expect(again.status).toBe(410);
    expect(again.headers.get('set-cookie')).toBeNull();
    expect(store.owners()).toHaveLength(1);
    const home = await app.request('/', {
      headers: { cookie: `${name}=${value}` },
    });
    expect(home.status).toBe(200);
  });

  it.each([
    ['no name', { name: '  ', email: 'a@example.org' }],
    ['a name that is too long', { name: 'x'.repeat(101), email: 'a@b.co' }],
    ['no email', { name: 'A', email: '' }],
    ['an email that is none', { name: 'A', email: '"><script>' }],
  ])('asks again after %s, and stays good', async (_name, fields) => {
    const { store, post, setupToken } = await rig();
    const token = setupToken();
    const answer = await post('/setup/owner', { token, ...fields });
    expect(answer.status).toBe(400);
    const page = await answer.text();
    expect(page).toContain(`name="token" value="${token}"`);
    expect(page).not.toContain('<script');
    expect(store.owners()).toEqual([]);
    expect(store.setupLinkWorks(token)).toBe(true);
  });

  it('stays good when the account is refused', async () => {
    const { store, post, setupToken } = await rig();
    store.createUser({ email: OWNER.email, name: 'Ed', role: 'editor' });
    const token = setupToken();
    const quiet = vi.spyOn(console, 'error').mockReturnValue(undefined);
    const failed = await post('/setup/owner', { token, ...OWNER });
    quiet.mockRestore();
    expect(failed.status).toBe(500);
    const made = await post('/setup/owner', {
      token,
      name: 'Olive',
      email: 'other@example.org',
    });
    expect(made.status).toBe(303);
  });
});

describe('the emergency link', () => {
  it('names an owner without a name by their email', async () => {
    const { post, emergency } = await rig();
    const { owner, token } = emergency('');
    expect(await (await post('/sign-in', { token })).text()).toContain(
      `<h1>Sign in as ${owner.email}</h1>`,
    );
  });

  it('names the owner, and signs them in at the press, once', async () => {
    const { store, log, post, emergency } = await rig();
    const { owner, token } = emergency('Ana <b>');
    for (let time = 0; time < 2; time += 1) {
      const page = await post('/sign-in', { token });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<h1>Sign in as Ana &lt;b&gt;</h1>');
    }
    const pressed = await post('/sign-in/link', { token });
    expect(pressed.status).toBe(303);
    expect(pressed.headers.get('location')).toBe('/');
    expect(store.sessionUser(cookieOf(pressed).value)).toEqual(owner);
    expect(log.info.mock.calls).toEqual([
      ['Signed in', { user: owner.id, method: 'link' }],
    ]);
    expect((await post('/sign-in/link', { token })).status).toBe(410);
  });

  it('gives a new session id, and ends the session the browser had', async () => {
    const { store, post, emergency } = await rig();
    const { owner, token } = emergency();
    const earlier = store.createSession(owner.id, 'link');
    const answer = await post(
      '/sign-in/link',
      { token },
      { cookie: `__Host-cms_session=${earlier}` },
    );
    expect(cookieOf(answer).value).not.toBe(earlier);
    expect(store.sessionUser(earlier)).toBeUndefined();
  });
});

describe('a link that does not work', () => {
  it('gets one answer on every route, whether it is wrong, used, old or of the other kind', async () => {
    const { clock, post, emergency, setupToken } = await rig();
    const setup = setupToken();
    const { token } = emergency();
    await post('/sign-in/link', { token });
    const old = emergency('Second').token;
    clock.time += 15 * MINUTE;
    const answers = [
      await post('/sign-in', { token }),
      await post('/sign-in', { token: old }),
      await post('/sign-in', { token: setup }),
      await post('/sign-in', {}),
      await post('/sign-in/link', { token: old }),
      await post('/setup', { token: 'made-up' }),
      await post('/setup/owner', { token: 'made-up', ...OWNER }),
      await post('/setup/owner', { token: 'made-up', name: '', email: '' }),
    ];
    const bodies = await Promise.all(answers.map((answer) => answer.text()));
    expect(new Set(answers.map(({ status }) => status))).toEqual(
      new Set([410]),
    );
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain(
      '<h1>This link no longer works</h1><p>Ask whoever runs this server for a new one.</p>',
    );
  });

  it('is answered and logged 30 times a minute, and a good link works all the while', async () => {
    const { clock, log, post, emergency } = await rig();
    const { token } = emergency();
    const wrong = async () =>
      (await post('/sign-in', { token: 'made-up' })).status;
    for (let time = 0; time < 30; time += 1) expect(await wrong()).toBe(410);
    expect(await wrong()).toBe(429);
    expect(log.warn.mock.calls).toEqual(
      Array(30).fill([
        'A sign-in link was refused: it is wrong, used or too old',
      ]),
    );
    expect((await post('/sign-in', { token })).status).toBe(200);
    expect((await post('/sign-in/link', { token })).status).toBe(303);
    clock.time += MINUTE;
    expect(await wrong()).toBe(410);
  });
});

describe('the forms', () => {
  it('take a small form only', async () => {
    const { app, post, emergency } = await rig();
    const { token } = emergency();
    for (const path of [
      '/setup',
      '/setup/owner',
      '/sign-in',
      '/sign-in/link',
    ]) {
      const large = await post(path, { token, more: 'x'.repeat(4096) });
      expect(large.status).toBe(413);
      const json = await app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      expect(json.status).toBe(404);
    }
    expect((await post('/sign-in/link', { token })).status).toBe(303);
  });
});

describe('POST /sign-out', () => {
  it('ends the session on the server and in the browser', async () => {
    const { store, log, post, emergency } = await rig();
    const { owner } = emergency();
    const session = store.createSession(owner.id, 'link');
    const other = store.createSession(owner.id, 'link');
    const cookie = `__Host-cms_session=${session}`;
    const answer = await post('/sign-out', {}, { cookie });
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/sign-in');
    expect(cookieOf(answer)).toEqual({
      name: '__Host-cms_session',
      value: '',
      attributes: ['HttpOnly', 'Max-Age=0', 'Path=/', 'SameSite=Lax', 'Secure'],
    });
    expect(store.sessionUser(session)).toBeUndefined();
    expect(store.sessionUser(other)).toEqual(owner);
    expect(log.info.mock.calls).toEqual([['Signed out', { user: owner.id }]]);
    expect((await post('/sign-out', {}, { cookie })).status).toBe(401);
  });
});

it('writes no token, session id or email to the log', async () => {
  const { store, log, post, setupToken } = await rig();
  const setup = setupToken();
  const made = await post('/setup/owner', { token: setup, ...OWNER });
  const session = cookieOf(made).value;
  const [owner] = store.owners();
  const token = store.createEmergencyLink(owner?.id ?? '') ?? 'none';
  await post('/sign-in/link', { token });
  await post('/sign-in/link', { token });
  await post('/sign-out', {}, { cookie: `__Host-cms_session=${session}` });
  const text = JSON.stringify(
    [log.info, log.warn, log.error].map((write) => write.mock.calls),
  );
  expect(text).toContain('Signed in');
  for (const secret of [setup, session, token, 'olive', 'Olive'])
    expect(text).not.toContain(secret);
});
