import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { type AuthStore, openAuthStore } from '../auth/store.ts';
import type { AppDeps } from './app.ts';
import { ROUTE_ROLES } from './roles.ts';
import { OPEN_ROUTES } from './session.ts';

const HOUR = 60 * 60_000;
const SIGNED_OUT = { error: 'signed-out', message: 'You are signed out.' };
const FORBIDDEN = {
  error: 'forbidden',
  message: 'Your role does not allow this.',
};
const CMS = 'http://cms.localhost:4400';

/** A provider that no request here reaches. */
const PROVIDER = {
  name: 'Google',
  google: true,
  isIssuer: () => false,
  begin: () => Promise.reject(new Error('not asked')),
  finish: () => Promise.reject(new Error('not asked')),
};

const roots: string[] = [];
const stores: AuthStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

async function rig(extra: Partial<AppDeps> = {}) {
  const root = await makeTestRoot();
  roots.push(root);
  const clock = { time: Date.parse('2026-03-01T00:00:00.000Z') };
  const store = await openAuthStore(join(root, 'accounts'), {
    now: () => clock.time,
  });
  stores.push(store);
  const user = store.createUser({
    email: 'olive@example.org',
    name: 'Olive',
    role: 'owner',
  });
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const touch = vi.fn();
  const app = createTestApp({
    ...fakeAppDeps(),
    health: { ready: () => true },
    activity: { touch },
    ...extra,
    signIn: { store, log, siteName: 'Test site' },
  });
  const session = () => store.createSession(user.id, 'link');
  return { root, clock, store, user, log, touch, app, session };
}

const cookie = (sessionId: string) => ({
  cookie: `__Host-cms_session=${sessionId}`,
});

/** Every field of the app's deps, so a route group that is added does not compile here until it is given. */
type EveryDep = {
  [Name in keyof Required<AppDeps>]: NonNullable<AppDeps[Name]>;
};

/** An app with every route. No closed handler runs, so what the routes read is not there. */
function everyRoute(signIn: EveryDep['signIn']) {
  const none = {} as never;
  const deps: EveryDep = {
    ...fakeAppDeps(),
    signIn,
    publicFolder: 'images',
    requests: none,
    requestLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    health: { ready: () => true },
    site: none,
    diagnostics: none,
    bundle: { current: async () => null },
    workingCopy: 'unused-working-copy',
    repo: none,
    save: none,
    status: none,
    addressBooks: none,
    shownAt: none,
    collections: none,
    overlay: { mediaFolder: 'src/assets' },
    previewUrl: { cmsOrigin: CMS } as never,
    publish: none,
    activity: { touch: vi.fn() },
  };
  const app = createTestApp(deps);
  const routes = [
    ...new Set(
      app.routes
        .filter(({ method }) => method !== 'ALL')
        .map(({ method, path }) => `${method} ${path}`),
    ),
  ].map((name) => {
    const [method = '', path = ''] = name.split(' ');
    return { name, method, url: path.replace(/:\w+|\*/g, 'x') };
  });
  return { app, routes };
}

describe('the routes of a server with a sign-in', () => {
  // A route joins this list only on purpose: whoever can reach the server can call it.
  it('has these open routes and no others', () => {
    expect([...OPEN_ROUTES].sort()).toEqual([
      'GET /auth/callback',
      'GET /healthz',
      'GET /readyz',
      'GET /setup',
      'GET /sign-in',
      'GET /sign-in/google.png',
      'GET /sign-in/link.js',
      'GET /sign-in/page.css',
      'GET /sign-in/start',
      'POST /setup',
      'POST /setup/owner',
      'POST /sign-in',
      'POST /sign-in/link',
    ]);
  });

  it('closes every other registered route without a live session', async () => {
    const { store, log, clock, session } = await rig();
    const { app, routes } = everyRoute({
      store,
      log,
      siteName: 'Test site',
      provider: PROVIDER,
    });
    const names = routes.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining([...OPEN_ROUTES]));
    expect(names).toEqual(
      expect.arrayContaining([
        'GET /',
        'POST /api/media',
        'GET /media/staging/:file',
        'GET /media/public/*',
        'PUT /api/changes',
        'POST /api/publish',
        'GET /api/diagnostics',
        'POST /sign-out',
      ]),
    );
    const expired = session();
    clock.time += 8 * HOUR;
    for (const headers of [{}, cookie(expired), cookie('made-up')])
      for (const { name, method, url } of routes) {
        if (OPEN_ROUTES.includes(name)) continue;
        const answer = await app.request(url, { method, headers });
        if (['GET /', 'GET /editor', 'GET /editor/'].includes(name)) {
          expect([name, answer.status]).toEqual([name, 302]);
          expect(answer.headers.get('location')).toBe('/sign-in');
        } else {
          expect([name, answer.status]).toEqual([name, 401]);
          expect(await answer.json()).toEqual(SIGNED_OUT);
        }
        expect(answer.headers.get('cache-control')).toBe('no-store');
      }
  });

  // Anyone may not call a route until it is in the table, so this names the route that was forgotten.
  it('has a role for every closed route, and for nothing else', async () => {
    const { store, log } = await rig();
    const { app, routes } = everyRoute({
      store,
      log,
      siteName: 'Test site',
      provider: PROVIDER,
    });
    const closed = routes
      .map(({ name }) => name)
      .filter((name) => !OPEN_ROUTES.includes(name));
    expect([...ROUTE_ROLES.keys()].sort()).toEqual(closed.sort());
    // The role check takes a handler for all methods as a middleware: these are all there are.
    expect(
      new Set(
        app.routes
          .filter(({ method }) => method === 'ALL')
          .map(({ path }) => path),
      ),
    ).toEqual(
      new Set([
        '/*',
        '/api/*',
        '/',
        '/editor',
        '/editor/*',
        '/sign-in',
        '/sign-in/*',
        '/setup',
        '/setup/*',
        '/auth/*',
      ]),
    );
  });

  it.each([
    [
      'editor',
      [
        'DELETE /api/users/:id',
        'GET /api/users',
        'PATCH /api/users/:id',
        'POST /api/users',
        'POST /api/users/:id/invite',
      ],
    ],
    ['owner', []],
  ] as const)(
    'refuses an %s these routes and no others',
    async (role, refused) => {
      const { store, log } = await rig();
      const { app, routes } = everyRoute({
        store,
        log,
        siteName: 'Test site',
        provider: PROVIDER,
      });
      // A handler that was reached finds none of what it reads.
      app.onError((_error, c) => c.text('reached', 500));
      const user = store.createUser({
        email: 'walker@example.org',
        name: 'Walker',
        role,
      });
      const session = store.createSession(user.id, 'link');
      const found: string[] = [];
      for (const { name, method, url } of routes) {
        if (OPEN_ROUTES.includes(name)) continue;
        const answer = await app.request(url, {
          method,
          headers: {
            // The address that GET /api/preview-url answers on.
            host: new URL(CMS).host,
            // One of the routes ends the session it is called with.
            ...cookie(
              name === 'POST /sign-out'
                ? store.createSession(user.id, 'link')
                : session,
            ),
          },
        });
        expect([name, answer.status]).not.toEqual([name, 401]);
        if (answer.status !== 403) continue;
        expect(await answer.json()).toEqual(FORBIDDEN);
        found.push(name);
      }
      expect(found.sort()).toEqual(refused);
    },
  );

  it.each([
    ['PUT', '/api/changes', 'application/json'],
    ['POST', '/api/changes/undo', 'application/json'],
    ['POST', '/api/changes/settle', 'application/json'],
    ['POST', '/api/documents/page-address', 'application/json'],
    ['POST', '/api/publish', 'application/json'],
    ['POST', '/api/media', 'image/png'],
  ])(
    'refuses %s %s of a user who was removed while the body came in',
    async (method, url, type) => {
      const { store, log } = await rig();
      const { app } = everyRoute({ store, log, siteName: 'Test site' });
      app.onError((_error, c) => c.text('reached', 500));
      const answerWhen = async (remove: boolean) => {
        const user = store.createUser({
          email: `${remove}@example.org`,
          name: 'Ed',
          role: 'editor',
        });
        let finish: () => void = () => {};
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            finish = () => {
              controller.enqueue(new TextEncoder().encode('{}'));
              controller.close();
            };
          },
        });
        const answer = app.request(url, {
          method,
          headers: {
            'content-type': type,
            ...cookie(store.createSession(user.id, 'link')),
          },
          body,
          duplex: 'half',
        } as RequestInit);
        // The route is waiting for the body by now.
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (remove) store.removeUser(user.id);
        finish();
        return answer;
      };
      const refused = await answerWhen(true);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual(SIGNED_OUT);
      // The same request of a user who stayed gets to the route's own work.
      expect((await answerWhen(false)).status).not.toBe(401);
    },
  );

  it('refuses another Origin on every route that changes something, with a session or without', async () => {
    const { store, log, session } = await rig();
    const { app, routes } = everyRoute({
      store,
      log,
      siteName: 'Test site',
      provider: PROVIDER,
    });
    const unsafe = routes.filter(({ method }) => method !== 'GET');
    expect(unsafe.length).toBeGreaterThan(8);
    for (const origin of ['http://preview.localhost:4401', 'null'])
      for (const headers of [{ origin }, { origin, ...cookie(session()) }])
        for (const { name, method, url } of unsafe) {
          const answer = await app.request(url, { method, headers });
          expect([name, answer.status]).toEqual([name, 403]);
        }
  });
});

describe('requireSession', () => {
  it('lets a live session through, and answers as before', async () => {
    const { app, session } = await rig();
    const headers = cookie(session());
    const page = await app.request('/', { headers });
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-cache');
    expect((await app.request('/nope', { headers })).status).toBe(404);
  });

  it('keeps an answer that says nothing about caching out of shared caches', async () => {
    const { app, session } = await rig();
    const headers = cookie(session());
    const answer = await app.request('/api/nope', { headers });
    expect(answer.status).toBe(404);
    expect(answer.headers.get('cache-control')).toBe('private');
  });

  it('closes an address that no route has', async () => {
    const { app } = await rig();
    expect((await app.request('/nope')).status).toBe(401);
  });

  it.each([
    '/healthz/',
    '/HEALTHZ',
    '/sign-in/other',
    '/sign-in/start/',
    '/auth',
    '/auth/callback/x',
    '/setup/',
    '/healthz%2f..%2fapi',
  ])('keeps %s closed', async (path) => {
    const { app } = await rig();
    expect((await app.request(path)).status).toBe(401);
  });

  it('answers a HEAD request as its GET, and no other method of an open route', async () => {
    const { app } = await rig();
    expect((await app.request('/healthz', { method: 'HEAD' })).status).toBe(
      200,
    );
    expect((await app.request('/', { method: 'HEAD' })).status).toBe(302);
    expect((await app.request('/', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/healthz', { method: 'DELETE' })).status).toBe(
      401,
    );
  });

  it('takes no session from a cookie without the prefix', async () => {
    const { app, session } = await rig();
    const headers = { cookie: `cms_session=${session()}` };
    expect((await app.request('/', { headers })).status).toBe(302);
  });

  it('counts a refused request as no activity', async () => {
    const { app, touch, session } = await rig();
    await app.request('/api/x');
    expect(touch).not.toHaveBeenCalled();
    await app.request('/api/x', { headers: cookie(session()) });
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['/api/status', 302],
    ['/api/schema', 200],
  ])(
    'ends 8 hours after the last use, asked every hour: %s',
    async (path, status) => {
      const { app, clock, session } = await rig();
      const headers = cookie(session());
      for (let hour = 0; hour < 8; hour += 1) {
        await app.request(path, { headers });
        clock.time += HOUR;
      }
      expect((await app.request('/', { headers })).status).toBe(status);
    },
  );

  it('ends at once for a user who was removed', async () => {
    const { app, store, user, session } = await rig();
    const headers = cookie(session());
    store.createUser({ email: 'b@example.org', name: 'B', role: 'owner' });
    store.removeUser(user.id);
    expect((await app.request('/api/x', { headers })).status).toBe(401);
  });

  it('shows a picture that is not published yet only with a session, and lets no shared cache keep it', async () => {
    const root = await makeTestRoot();
    roots.push(root);
    const name = `${'a'.repeat(64)}.png`;
    await mkdir(join(root, 'site', 'public', 'images'), { recursive: true });
    await writeFile(join(root, 'site', 'public', 'images', 'a.png'), 'picture');
    await mkdir(join(root, 'staging'));
    await writeFile(join(root, 'staging', name), 'picture');
    const { app, session } = await rig({
      workingCopy: join(root, 'site'),
      media: {
        stagingDir: join(root, 'staging'),
        mediaFile: join(root, 'media.json'),
        cmsOrigin: CMS,
      },
    });
    const headers = cookie(session());
    for (const [path, caching] of [
      [`/media/staging/${name}`, 'private, max-age=31536000, immutable'],
      ['/media/public/images/a.png', 'no-store'],
    ] as const) {
      expect((await app.request(path)).status).toBe(401);
      const shown = await app.request(path, { headers });
      expect(shown.status).toBe(200);
      expect(shown.headers.get('cache-control')).toBe(caching);
    }
  });
});

describe('a server with links only', () => {
  it('has no route of a sign-in provider', async () => {
    const { app } = await rig();
    for (const path of [
      '/sign-in/start',
      '/sign-in/google.png',
      '/auth/callback',
    ])
      expect((await app.request(path)).status).toBe(404);
  });
});

describe('a server without a sign-in', () => {
  it('asks for no session and has no sign-in routes', async () => {
    const app = createTestApp(fakeAppDeps());
    expect((await app.request('/')).status).toBe(200);
    for (const route of OPEN_ROUTES.filter((name) =>
      /sign|setup|auth/.test(name),
    )) {
      const [method = '', path = ''] = route.split(' ');
      expect((await app.request(path, { method })).status).toBe(404);
    }
    for (const [path, method] of [
      ['/sign-out', 'POST'],
      ['/api/users', 'GET'],
      ['/api/users', 'POST'],
      ['/api/users/x', 'PATCH'],
      ['/api/users/x', 'DELETE'],
    ] as const)
      expect((await app.request(path, { method })).status).toBe(404);
  });
});
