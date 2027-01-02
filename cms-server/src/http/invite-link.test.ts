// The invite link from the owner's request to the linked account, over HTTP and with a provider that runs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inviteAnswerSchema, usersAnswerSchema } from 'cms-contract/users';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  startOidcProvider,
} from '../../test/helpers/oidc-provider.ts';
import { createOidcProvider } from '../auth/oidc.ts';
import { openAuthStore, type User } from '../auth/store.ts';

const DAY = 24 * 60 * 60_000;
const CMS = 'http://cms.localhost:4400';
const SESSION = '__Host-cms_session';
const INVITE = '__Host-cms_invite';
const NEEDS_LINK =
  'You need a link to sign in the first time. Ask whoever runs the site for one.';
const JSON_TYPE = { 'content-type': 'application/json' };

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** A browser: it keeps the cookies it is given, and sends them. */
type Jar = Map<string, string>;

async function rig({ oidc = true }: { oidc?: boolean } = {}) {
  const fake = await startOidcProvider();
  closers.push(() => fake.close());
  const root = await makeTestRoot();
  closers.push(() => removeTestRoot(root));
  const clock = { time: Date.parse('2026-03-01T00:00:00.000Z') };
  const now = () => clock.time;
  const store = await openAuthStore(join(root, 'accounts'), { now });
  closers.push(() => store.close());
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = createTestApp({
    ...fakeAppDeps(),
    signIn: {
      store,
      log,
      siteName: 'Example site',
      now,
      provider: oidc
        ? createOidcProvider({
            settings: {
              issuer: fake.issuer,
              clientId: CLIENT_ID,
              clientSecret: CLIENT_SECRET,
              allowedDomains: [],
              // With Google, an address of another domain without `hd` needs a link.
              google: true,
            },
            cmsOrigin: CMS,
          })
        : undefined,
    },
  });
  const olive = store.createUser({
    email: 'olive@example.org',
    name: 'Olive',
    role: 'owner',
  });
  const ana = store.createUser({
    email: 'ana@example.org',
    name: 'Ana',
    role: 'editor',
  });
  const urls: string[] = [];
  const send = async (jar: Jar, path: string, init: RequestInit = {}) => {
    urls.push(path);
    const cookie = [...jar].map((pair) => pair.join('=')).join('; ');
    const answer = await app.request(path, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), cookie },
    });
    for (const text of answer.headers.getSetCookie()) {
      const [pair = ''] = text.split('; ');
      const at = pair.indexOf('=');
      if (text.includes('Max-Age=0')) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return answer;
  };
  const signedIn = (user: User): Jar =>
    new Map([[SESSION, store.createSession(user.id, 'link')]]);
  const ask = (user: User, by: User = olive) =>
    send(signedIn(by), `/api/users/${user.id}/invite`, {
      method: 'POST',
      headers: JSON_TYPE,
    });
  /** The token of a new link for `user`. */
  const invite = async (user: User = ana): Promise<string> => {
    const answer = await ask(user);
    expect(answer.status).toBe(201);
    const { link } = inviteAnswerSchema.parse(await answer.json());
    expect(link).toMatch(/^http:\/\/cms\.localhost:4400\/sign-in#[\w-]{43}$/);
    return link.slice(link.indexOf('#') + 1);
  };
  /** What the page's script does with the token of its address. */
  const open = (jar: Jar, token: string) =>
    send(jar, '/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
  /** Goes to the provider as a person, and returns the address it sends the browser back to. */
  const visit = async (jar: Jar, email: string, sub: string) => {
    fake.person = { sub, email, email_verified: true, name: 'Ana Torres' };
    const start = await send(jar, '/sign-in/start');
    const back = await fake.visit(start.headers.get('location') ?? '');
    return `${back.pathname}${back.search}`;
  };
  const signIn = async (jar: Jar, email = ana.email, sub = 'ana-1') =>
    send(jar, await visit(jar, email, sub));
  const userOf = (jar: Jar) => store.sessionUser(jar.get(SESSION) ?? '');
  return {
    root,
    clock,
    store,
    log,
    olive,
    ana,
    urls,
    send,
    signedIn,
    ask,
    invite,
    open,
    visit,
    signIn,
    userOf,
  };
}

describe('POST /api/users/:id/invite', () => {
  it('answers a link that no cache keeps, and logs who made it for whom', async () => {
    const { ask, ana, olive, log } = await rig();
    const answer = await ask(ana);
    expect(answer.status).toBe(201);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(log.info.mock.calls).toEqual([
      ['An invite link was made', { user: ana.id, by: olive.id }],
    ]);
  });

  it('is for an owner to ask', async () => {
    const { ask, ana, store } = await rig();
    expect((await ask(ana, ana)).status).toBe(403);
    expect(store.issuersOf(ana.id)).toEqual([]);
  });

  it('makes none for a user who has an account of the provider, or is not there', async () => {
    const { ask, ana, invite, open, signIn } = await rig();
    const jar: Jar = new Map();
    await open(jar, await invite());
    await signIn(jar);
    const linked = await ask(ana);
    expect(linked.status).toBe(409);
    expect(await linked.json()).toEqual({
      error: 'account-linked',
      message: 'This user signs in with an account already.',
    });
    const unknown = await ask({ ...ana, id: 'no-one' });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: 'unknown-user' });
  });

  it('makes one for a user whose account is of another provider', async () => {
    const { ask, ana, store } = await rig();
    store.linkIdentity('https://other.example', 's', ana.id);
    expect((await ask(ana)).status).toBe(201);
  });

  it('refuses a request that a form or another site could send', async () => {
    const { send, signedIn, ana, olive } = await rig();
    const path = `/api/users/${ana.id}/invite`;
    const status = async (headers: Record<string, string>) =>
      (await send(signedIn(olive), path, { method: 'POST', headers })).status;
    expect(await status({})).toBe(404);
    expect(await status({ ...JSON_TYPE, origin: 'http://x.example' })).toBe(
      403,
    );
    expect(await status({ ...JSON_TYPE, 'sec-fetch-site': 'cross-site' })).toBe(
      403,
    );
  });

  it('is for exactly the users that the list shows with no account linked', async () => {
    const { store, olive, ana, ask, send, signedIn, open, invite, signIn } =
      await rig();
    store.linkIdentity('https://other.example', 's', olive.id);
    const linked = async () => {
      const answer = await send(signedIn(olive), '/api/users');
      const { users } = usersAnswerSchema.parse(await answer.json());
      return users.map((user) => [user.id, user.linked]);
    };
    expect(await linked()).toEqual([
      [ana.id, false],
      [olive.id, false],
    ]);
    expect((await ask(olive)).status).toBe(201);
    const jar = new Map<string, string>();
    await open(jar, await invite());
    await signIn(jar);
    expect(await linked()).toEqual([
      [ana.id, true],
      [olive.id, false],
    ]);
    expect((await ask(ana)).status).toBe(409);
  });

  it('is not there without a provider, and then no invite link opens', async () => {
    const { ask, ana, store, open } = await rig({ oidc: false });
    expect((await ask(ana)).status).toBe(404);
    const jar: Jar = new Map();
    const answer = await open(jar, store.createInviteLink(ana.id) ?? '');
    expect(answer.status).toBe(410);
    expect(jar.size).toBe(0);
  });
});

describe('an invite link that is opened', () => {
  it('signs nobody in, and leads to the sign-in page', async () => {
    const { invite, open, userOf, send } = await rig();
    const jar: Jar = new Map();
    const answer = await open(jar, await invite());
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/sign-in');
    expect(answer.headers.getSetCookie()).toEqual([
      expect.stringMatching(
        /^__Host-cms_invite=[\w-]{43}; Max-Age=3600; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
      ),
    ]);
    expect(userOf(jar)).toBeUndefined();
    expect((await send(jar, '/api/site')).status).toBe(401);
    expect(await (await send(jar, '/sign-in')).text()).toContain(
      'href="/sign-in/start"',
    );
  });

  it('links the account with the email, once, and the browser forgets it', async () => {
    const { invite, open, signIn, userOf, ana } = await rig();
    const jar: Jar = new Map();
    expect(await (await signIn(jar)).text()).toContain(NEEDS_LINK);
    const token = await invite();
    await open(jar, token);
    expect((await signIn(jar)).headers.get('location')).toBe('/');
    expect(userOf(jar)).toEqual(ana);
    expect(jar.has(INVITE)).toBe(false);
    expect((await open(new Map(), token)).status).toBe(410);
    // From now on the account is known, in any browser.
    const other: Jar = new Map();
    await signIn(other);
    expect(userOf(other)).toEqual(ana);
  });

  it('gives a user who was added without a name the one of their account', async () => {
    const { send, signedIn, invite, open, signIn, userOf, store, olive } =
      await rig();
    await send(signedIn(olive), '/api/users', {
      method: 'POST',
      headers: JSON_TYPE,
      body: JSON.stringify({ email: 'new@example.org', role: 'editor' }),
    });
    const added = store.userByEmail('new@example.org');
    if (added === undefined) throw new Error('not added');
    expect(added.name).toBe('');
    const jar: Jar = new Map();
    await open(jar, await invite(added));
    await signIn(jar, added.email, 'new-1');
    expect(userOf(jar)).toEqual({ ...added, name: 'Ana Torres' });
  });

  it('is not spent by being opened, by a person twice or by a program that looks at links', async () => {
    const { invite, open, send, signIn, userOf, ana } = await rig();
    const token = await invite();
    const robot: Jar = new Map();
    for (const method of ['GET', 'HEAD'])
      expect((await send(robot, '/sign-in', { method })).status).toBe(200);
    expect(robot.size).toBe(0);
    await open(robot, token);
    await open(new Map(), token);
    const jar: Jar = new Map();
    await open(jar, token);
    await open(jar, token);
    await signIn(jar);
    expect(userOf(jar)).toEqual(ana);
  });

  it('stays good after a try with the wrong account, in the same browser too', async () => {
    const { invite, open, signIn, userOf, ana, store } = await rig();
    const jar: Jar = new Map();
    const token = await invite();
    await open(jar, token);
    for (const email of ['stranger@example.org', 'olive@example.org']) {
      const refused = await signIn(jar, email, `wrong-${email}`);
      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain(NEEDS_LINK);
    }
    expect(userOf(jar)).toBeUndefined();
    expect(store.inviteLinkWorks(token)).toBe(true);
    await signIn(jar);
    expect(userOf(jar)).toEqual(ana);
  });

  it('links once when two answers come at once', async () => {
    const { invite, open, visit, send, store, ana } = await rig();
    const token = await invite();
    const first: Jar = new Map();
    const second: Jar = new Map();
    await open(first, token);
    await open(second, token);
    const ways = [
      [first, await visit(first, ana.email, 'ana-1')],
      [second, await visit(second, ana.email, 'ana-2')],
    ] as const;
    const answers = await Promise.all(
      ways.map(([jar, path]) => send(jar, path)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([302, 403]);
    expect(store.issuersOf(ana.id)).toHaveLength(1);
  });

  it('answers the same for a wrong, a used, a replaced and an old link', async () => {
    const { invite, open, signIn, clock, olive } = await rig();
    const pages: string[] = [];
    const dead = async (token: string) => {
      const jar: Jar = new Map();
      const answer = await open(jar, token);
      expect(answer.status).toBe(410);
      expect(jar.size).toBe(0);
      pages.push(await answer.text());
    };
    await dead('x'.repeat(43));
    const replaced = await invite();
    const used = await invite();
    await dead(replaced);
    const jar: Jar = new Map();
    await open(jar, used);
    await signIn(jar);
    await dead(used);
    const old = await invite(olive);
    clock.time += 7 * DAY;
    await dead(old);
    expect(new Set(pages).size).toBe(1);
  });

  it('counts its 7 days until the account is linked, not until it is opened', async () => {
    const { invite, open, signIn, clock, userOf } = await rig();
    const jar: Jar = new Map();
    const token = await invite();
    clock.time += 7 * DAY - 1;
    expect((await open(jar, token)).status).toBe(303);
    clock.time += 1;
    expect(await (await signIn(jar)).text()).toContain(NEEDS_LINK);
    expect(userOf(jar)).toBeUndefined();
  });

  it('leaves its token in no log line, no address and no file', async () => {
    const { invite, open, signIn, log, urls, root } = await rig();
    const token = await invite();
    const jar: Jar = new Map();
    await open(jar, token);
    await signIn(jar, 'stranger@example.org', 'stranger');
    const file = await readFile(join(root, 'accounts', 'auth.db'));
    expect(file.includes(token)).toBe(false);
    await signIn(jar);
    await open(new Map(), token);
    const lines = [log.info, log.warn, log.error].flatMap(
      ({ mock }) => mock.calls,
    );
    expect(lines.length).toBeGreaterThan(3);
    expect(JSON.stringify(lines)).not.toContain(token);
    expect(urls.join('\n')).not.toContain(token);
  });
});
