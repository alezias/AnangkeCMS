// @ts-nocheck
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { writeResponse } from 'astro/app/node';
import { mintPreviewToken, verifyPreviewToken } from 'preview-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterHandler } from '../own-routes.ts';
import type { RenderPool } from '../pool/pool.ts';
import { createReloadMarks, type ReloadMarks } from '../reload/marks.ts';
import { RENDER_ERROR } from '../render-error.ts';
import { failedPageHtml } from './failed-page.ts';
import { createFrontServer } from './front-server.ts';
import { createGate, type Gate } from './gate.ts';
import { missingPageHtml } from './missing-page.ts';

const CSP = "frame-ancestors 'self' http://cms.localhost:4400";
const OPEN: Gate = { check: () => ({ action: 'allow' }) };
const DENY: Gate = { check: () => ({ action: 'deny' }) };

let clientDir: string;
let server: Server | undefined;

beforeEach(() => {
  clientDir = mkdtempSync(path.join(os.tmpdir(), 'serve-front-'));
  writeFileSync(path.join(clientDir, 'index.html'), '<h1>home</h1>');
});

afterEach(async () => {
  if (server !== undefined) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
  rmSync(clientDir, { recursive: true, force: true });
});

// The adapter's routes stand-in: answers /api and passes everything else on.
const apiHandler: AdapterHandler = (req, res, next) => {
  if (req.url === '/api') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('from handler');
    return;
  }
  next();
};

async function start(
  overrides: {
    handler?: AdapterHandler;
    gate?: Gate;
    pool?: RenderPool;
    reload?: ReloadMarks;
    base?: string;
    editorOrigins?: readonly string[];
    routes?: Parameters<typeof createFrontServer>[0]['routes'];
  } = {},
): Promise<string> {
  const started = createFrontServer({
    clientDir,
    handler: overrides.handler ?? apiHandler,
    csp: CSP,
    gate: overrides.gate ?? OPEN,
    ...(overrides.pool ? { pool: overrides.pool } : {}),
    ...(overrides.reload ? { reload: overrides.reload } : {}),
    base: overrides.base,
    ...(overrides.editorOrigins
      ? { editorOrigins: overrides.editorOrigins }
      : {}),
    ...(overrides.routes ? { routes: overrides.routes } : {}),
  });
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  const address: AddressInfo = started.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

describe('createFrontServer with reload pages', () => {
  const BUILT =
    '<html><head><title>Built</title></head><body><p>built</p></body></html>';
  const TOKEN = '__Host-preview=token-a';

  /** Writes the built page of /landing/home-v2 into the client folder, and keeps a render of it for TOKEN. */
  function marksWithDraft(): ReloadMarks {
    mkdirSync(path.join(clientDir, 'landing', 'home-v2'), { recursive: true });
    writeFileSync(
      path.join(clientDir, 'landing', 'home-v2', 'index.html'),
      BUILT,
    );
    const reload = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: (pathname) =>
        pathname === '/landing/home-v2' ? BUILT : undefined,
    });
    const ticket = reload.begin({
      cookie: TOKEN,
      frame: '',
      path: '/landing/home-v2',
    });
    reload.mark({
      ticket,
      cookie: TOKEN,
      frame: '',
      path: '/landing/home-v2',
      request: '{"documents":{"landing/home-v2":{}},"media":{}}',
      status: 200,
      body: new TextEncoder().encode(
        JSON.stringify({
          html: '<body><p>draft</p></body>',
          head: { meta: [] },
          documents: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
        }),
      ),
    });
    return reload;
  }

  it('answers the GET of a marked page with its kept render, with no-store, before the built file', async () => {
    const base = await start({ reload: marksWithDraft() });
    const response = await fetch(`${base}/landing/home-v2`, {
      headers: { cookie: TOKEN },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe(
      'text/html; charset=utf-8',
    );
    expect(await response.text()).toBe(
      '<html><head><title>Built</title></head><body><p>draft</p></body></html>',
    );
  });

  it('serves the built file of a marked page for a request with no kept render', async () => {
    const base = await start({ reload: marksWithDraft() });
    const response = await fetch(`${base}/landing/home-v2`, {
      headers: { cookie: '__Host-preview=token-b' },
    });
    expect(await response.text()).toBe(BUILT);
  });

  it('refuses the GET of a marked page without the cookie, as the gate does', async () => {
    const gate = createGate({
      kind: 'gated',
      site: 'sample-site',
      tokenSecret: 'x'.repeat(32),
      internalSecret: 'y'.repeat(32),
    });
    const base = await start({ reload: marksWithDraft(), gate });
    const response = await fetch(`${base}/landing/home-v2`);
    expect(response.status).toBe(401);
  });
});

describe('createFrontServer', () => {
  it('sends the CSP header on static, handler and not-found responses alike', async () => {
    const base = await start();
    for (const target of ['/index.html', '/api', '/nothing-here']) {
      const response = await fetch(base + target);
      expect(response.headers.get('content-security-policy')).toBe(CSP);
    }
  });

  it('serves a static file before the adapter handler, which is not called', async () => {
    const handler = vi.fn<AdapterHandler>();
    const base = await start({ handler });
    const response = await fetch(`${base}/index.html`);
    expect(await response.text()).toBe('<h1>home</h1>');
    expect(handler).not.toHaveBeenCalled();
  });

  it('serves the built files of a site with a base under it, and only whole segments of it', async () => {
    const base = await start({ base: '/docs/' });
    for (const target of ['/docs', '/docs/', '/docs/index.html?a=1', '/']) {
      const response = await fetch(base + target);
      expect(await response.text()).toBe('<h1>home</h1>');
    }
    const outside = await fetch(`${base}/docsindex.html`);
    expect(outside.status).toBe(404);
  });

  it('passes other requests to the adapter handler', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const base = await start({ handler });
    const response = await fetch(`${base}/api`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('from handler');
    expect(handler).toHaveBeenCalledOnce();
  });

  it('answers a page load that fails with an empty 500 with a page that says why', async () => {
    // As Astro answers a page that throws, with the error the middleware noted.
    const base = await start({
      handler: (_req, res, _next, locals) => {
        locals[RENDER_ERROR] = new Error('boom\n    at page');
        res.writeHead(500);
        res.end();
      },
    });
    const page = await fetch(`${base}/broken`, {
      headers: { accept: 'text/html' },
    });
    expect(page.status).toBe(500);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await page.text()).toBe(failedPageHtml([], 'boom'));
    const data = await fetch(`${base}/broken`);
    expect([data.status, await data.text()]).toStrictEqual([500, '']);
    const posted = await fetch(`${base}/broken`, {
      method: 'POST',
      headers: { accept: 'text/html' },
    });
    expect([posted.status, await posted.text()]).toStrictEqual([500, '']);
  });

  it('says no error when none was noted', async () => {
    const base = await start({
      handler: (_req, res) => {
        res.writeHead(500);
        res.end();
      },
    });
    const page = await fetch(`${base}/broken`, {
      headers: { accept: 'text/html' },
    });
    expect(await page.text()).toBe(failedPageHtml([], ''));
  });

  it('ends a page that breaks off while it streams with the page that says why', async () => {
    // As Astro streams a page whose component throws: the text, then the error from its own destroy.
    const base = await start({
      handler: (req, res, next) => {
        if (req.url !== '/broken') return next();
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('<p>part'));
          },
          async pull() {
            await new Promise((done) => setTimeout(done, 5));
            throw new Error('the component failed');
          },
        });
        void writeResponse(
          new Response(body, {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
          res,
        );
      },
    });
    const page = await fetch(`${base}/broken`, {
      headers: { accept: 'text/html' },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toBe(
      `<p>partInternal server error${failedPageHtml([], 'the component failed')}`,
    );
  });

  it('answers a plain 404 when the handler calls next', async () => {
    const base = await start();
    const response = await fetch(`${base}/nothing-here`);
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(await response.text()).toBe('Not Found');
  });

  it('answers a navigation to no route with the 404 page, not kept, and other methods with the text', async () => {
    const base = await start();
    const headers = { accept: 'text/html,*/*' };
    const page = await fetch(`${base}/nothing-here`, { headers });
    expect(page.status).toBe(404);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).toBe(missingPageHtml([]));
    const posted = await fetch(`${base}/nothing-here`, {
      method: 'POST',
      headers,
    });
    expect(await posted.text()).toBe('Not Found');
  });

  it('starts a page with no file empty in a frame alone, once no route answers', async () => {
    const built =
      '<html><head><script src="/_astro/page.a1.js"></script></head><body><p>built</p></body></html>';
    const reload = createReloadMarks({ paths: [], builtPage: () => built });
    const base = await start({ reload });
    const get = (address: string, dest: string, accept = 'text/html') =>
      fetch(`${base}${address}`, {
        headers: { accept, 'sec-fetch-dest': dest },
      });
    const framed = await get('/walks/forest', 'iframe');
    expect(framed.status).toBe(200);
    expect(await framed.text()).toBe(built.replace('<p>built</p>', ''));

    const tab = await get('/walks/forest', 'document');
    expect(tab.status).toBe(404);
    expect(await tab.text()).toBe(missingPageHtml([]));
    const data = await get('/walks/forest', 'iframe', '*/*');
    expect(data.status).toBe(404);
    expect(await data.text()).toBe('Not Found');
    expect(await (await get('/api', 'iframe')).text()).toBe('from handler');
  });

  it('gives a frame the 404 page when there is nothing to start the page from', async () => {
    const reload = createReloadMarks({ paths: [], builtPage: () => undefined });
    for (const marks of [{ reload }, {}]) {
      const base = await start(marks);
      const page = await fetch(`${base}/walks/forest`, {
        headers: { accept: 'text/html', 'sec-fetch-dest': 'iframe' },
      });
      expect(page.status).toBe(404);
      expect(await page.text()).toBe(missingPageHtml([]));
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    server = undefined;
  });

  it('answers 401 with no-store and calls nothing else when the gate denies', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const base = await start({ handler, gate: DENY });
    const response = await fetch(`${base}/index.html`);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('Unauthorized');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(response.headers.get('content-security-policy')).toBe(CSP);
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers the gate redirect with 303, Location, Set-Cookie and no-store, and calls nothing else', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const base = await start({
      handler,
      gate: {
        check: () => ({
          action: 'redirect',
          location: '/index.html?x=1',
          setCookie: '__Host-preview=v; Path=/',
        }),
      },
    });
    const response = await fetch(`${base}/index.html`, { redirect: 'manual' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/index.html?x=1');
    expect(response.headers.get('set-cookie')).toBe('__Host-preview=v; Path=/');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toBe(CSP);
    expect(await response.text()).toBe('');
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers 500 and logs the error when the handler throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const base = await start({
      handler: () => {
        throw new Error('boom');
      },
    });
    const response = await fetch(`${base}/api`);
    expect({
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: await response.text(),
    }).toEqual({
      status: 500,
      contentType: 'text/plain; charset=utf-8',
      body: 'Internal Server Error',
    });
    expect(log).toHaveBeenCalledWith(new Error('boom'));
  });

  it('ends a response the handler already started, without a second status line', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const base = await start({
      handler: (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('partial');
        throw new Error('late');
      },
    });
    const response = await fetch(`${base}/api`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('partial');
    expect(log).toHaveBeenCalledWith(new Error('late'));
  });

  it('keeps the status of a response the handler started before it calls next', async () => {
    const base = await start({
      handler: (_req, res, next) => {
        res.writeHead(202, { 'content-type': 'text/plain' });
        res.write('started;');
        next();
      },
    });
    const response = await fetch(`${base}/api`);
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('started;Not Found');
  });
});

// The real gate (createGate with a fixed clock) over HTTP. redirect: 'manual' keeps the
// 303 visible instead of following it.
describe('the real gate over HTTP', () => {
  const NOW = 1_800_000_000;
  const SITE = 'sample-site';
  const TOKEN_SECRET = 'token-secret-for-the-front-server-tests';
  const INTERNAL_SECRET = 'internal-secret-for-the-front-server-tests';
  const TOKEN_TTL = 60;
  const COOKIE_TTL = 43200;
  const COOKIE_FLAGS =
    'HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=43200';

  function gated(): Gate {
    return createGate(
      {
        kind: 'gated',
        site: SITE,
        tokenSecret: TOKEN_SECRET,
        internalSecret: INTERNAL_SECRET,
      },
      { now: () => NOW },
    );
  }

  function tokenFor(
    overrides: { site?: string; now?: number; ttlSeconds?: number } = {},
  ): string {
    return mintPreviewToken({
      secret: TOKEN_SECRET,
      site: SITE,
      ttlSeconds: TOKEN_TTL,
      now: NOW,
      ...overrides,
    });
  }

  // The cookie the gate sets at NOW: the same token minted with the cookie lifetime.
  function cookieFor(): string {
    return `__Host-preview=${mintPreviewToken({ secret: TOKEN_SECRET, site: SITE, ttlSeconds: COOKIE_TTL, now: NOW })}`;
  }

  it('exchanges the token in the URL for the cookie and redirects without it', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?x=1&preview_token=${tokenFor()}&y=%20z`,
      { redirect: 'manual' },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/index.html?x=1&y=%20z');
    expect(response.headers.get('set-cookie')).toBe(
      `${cookieFor()}; ${COOKIE_FLAGS}`,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toBe(CSP);
  });

  it('gives a bare path when the token was the only parameter', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?preview_token=${tokenFor()}`,
      { redirect: 'manual' },
    );
    expect(response.headers.get('location')).toBe('/index.html');
  });

  it('drops every preview_token and keeps the other parameters in order', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?preview_token=${tokenFor()}&x=1&preview_token=${tokenFor({ ttlSeconds: 61 })}`,
      { redirect: 'manual' },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/index.html?x=1');
  });

  it('answers a HEAD exchange with the same redirect', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?preview_token=${tokenFor()}`,
      { method: 'HEAD', redirect: 'manual' },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/index.html');
  });

  it('builds the Location from the path only: a protocol-relative target gives no host', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}//evil.example/index.html?preview_token=${tokenFor()}`,
      { redirect: 'manual' },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/index.html');
  });

  it('serves the page with the cookie and no token in the URL', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(`${base}/index.html`, {
      headers: { cookie: cookieFor() },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<h1>home</h1>');
  });

  it('answers 401 with no-store when there is neither a cookie nor a bearer', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(`${base}/index.html`);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toBe('Unauthorized');
  });

  it.each([
    ['an expired', () => tokenFor({ now: NOW - 120 })],
    ['a token for another site', () => tokenFor({ site: 'other-site' })],
    [
      'a token signed with another secret',
      () =>
        mintPreviewToken({
          secret: 'another-secret-for-the-front-server-tests',
          site: SITE,
          ttlSeconds: TOKEN_TTL,
          now: NOW,
        }),
    ],
    [
      'an altered',
      () => {
        const token = tokenFor();
        return `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
      },
    ],
    ['an empty', () => ''],
  ])(
    'refuses %s token with 401, sets no cookie, and does not fall back to a valid cookie',
    async (_label, makeToken) => {
      const base = await start({ gate: gated() });
      const response = await fetch(
        `${base}/index.html?preview_token=${makeToken()}`,
        { headers: { cookie: cookieFor() }, redirect: 'manual' },
      );
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it('does not treat a token in a POST as an exchange', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?preview_token=${tokenFor()}`,
      { method: 'POST', redirect: 'manual' },
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('lets the internal bearer through on every path, with no cookie', async () => {
    const base = await start({ gate: gated() });
    const headers = { authorization: `Bearer ${INTERNAL_SECRET}` };
    const api = await fetch(`${base}/api`, { headers });
    expect(api.status).toBe(200);
    expect(await api.text()).toBe('from handler');
    const page = await fetch(`${base}/index.html`, { headers });
    expect(await page.text()).toBe('<h1>home</h1>');
  });

  it.each([
    ['the token secret', `Bearer ${TOKEN_SECRET}`],
    ['a longer version of the internal secret', `Bearer ${INTERNAL_SECRET}x`],
    ['a bearer with no value', 'Bearer '],
  ])('refuses %s as a bearer, with 401', async (_label, authorization) => {
    const base = await start({ gate: gated() });
    const response = await fetch(`${base}/index.html`, {
      headers: { authorization },
    });
    expect(response.status).toBe(401);
  });

  it('verifies the cookie it sets as a token for this site, valid for the cookie lifetime', async () => {
    const base = await start({ gate: gated() });
    const response = await fetch(
      `${base}/index.html?preview_token=${tokenFor()}`,
      { redirect: 'manual' },
    );
    const value = (response.headers.get('set-cookie') ?? '').split(';')[0];
    expect(
      verifyPreviewToken((value ?? '').slice('__Host-preview='.length), {
        secret: TOKEN_SECRET,
        site: SITE,
        now: NOW,
      }),
    ).toEqual({ ok: true, exp: NOW + COOKIE_TTL });
  });
});

describe('createFrontServer with a render pool', () => {
  const answer = {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode('{"from":"pool"}'),
    mode: 'fresh',
  };
  const poolOf = (): RenderPool & {
    render: ReturnType<typeof vi.fn>;
    warm: ReturnType<typeof vi.fn>;
  } => ({
    render: vi.fn(async () => answer),
    warm: vi.fn(async () => undefined),
    mode: () => ({ configured: 'fresh', effective: 'fresh', spares: 2 }),
    close: async () => undefined,
  });

  it('renders in the pool, and the adapter handler is not called', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const pool = poolOf();
    const base = await start({ handler, pool });
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(await response.text()).toBe('{"from":"pool"}');
    expect(response.headers.get('x-avc-render-mode')).toBe('fresh');
    expect(response.headers.get('content-security-policy')).toBe(CSP);
    expect(pool.render).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers the editor’s warm call 204 under fresh without calling the adapter, so its own renderer is not warmed', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const pool = poolOf();
    const base = await start({ handler, pool });
    const response = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(response.status).toBe(204);
    expect(pool.warm).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it('still passes the routes the pool does not own to the adapter handler', async () => {
    const handler = vi.fn<AdapterHandler>(apiHandler);
    const pool = poolOf();
    const base = await start({ handler, pool });
    const response = await fetch(`${base}/api`);
    expect(await response.text()).toBe('from handler');
    expect(response.headers.has('x-avc-render-mode')).toBe(false);
    expect(handler).toHaveBeenCalledOnce();
    expect(pool.render).not.toHaveBeenCalled();
  });

  it('sends the gate’s answer before the pool: a denied render never reaches the pool', async () => {
    const pool = poolOf();
    const base = await start({ pool, gate: DENY });
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(401);
    expect(response.headers.has('x-avc-render-mode')).toBe(false);
    expect(pool.render).not.toHaveBeenCalled();
    expect(pool.warm).not.toHaveBeenCalled();
  });

  it('serves a static file before the pool, which is not asked', async () => {
    const pool = poolOf();
    const base = await start({ pool });
    const response = await fetch(`${base}/index.html`);
    expect(await response.text()).toBe('<h1>home</h1>');
    expect(pool.render).not.toHaveBeenCalled();
  });
});

describe('createFrontServer with an image the build lacks', () => {
  const CMS = 'http://cms.localhost:4400';
  const origins = { editorOrigins: [CMS, 'http://other.localhost'] };
  const ask = (url: string, headers: Record<string, string> = {}) =>
    fetch(url, { redirect: 'manual', headers });
  // A catch-all page: it answers every path it is given.
  const catchAll: AdapterHandler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('a page');
  };

  it('redirects to the first editor origin before the pages are asked', async () => {
    const origin = await start({ ...origins, handler: catchAll });

    const response = await ask(`${origin}/images/new.png`, {
      accept: 'image/*',
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      `${CMS}/media/public/images/new.png`,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toBe(CSP);
  });

  it('serves a file the build holds', async () => {
    writeFileSync(path.join(clientDir, 'logo.png'), 'built');
    const origin = await start(origins);

    const response = await ask(`${origin}/logo.png`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('built');
  });

  it('leaves a navigation and an endpoint of the site to the handler', async () => {
    const origin = await start({
      ...origins,
      handler: catchAll,
      routes: [
        {
          pattern: '/og/[slug].png',
          component: 'src/pages/og/[slug].png.ts',
          type: 'endpoint',
          dynamic: true,
          params: ['slug'],
          restParams: [],
          hasStaticPaths: false,
        },
      ],
    });

    const tab = await ask(`${origin}/photos/a.png`, { accept: 'text/html' });
    const made = await ask(`${origin}/og/hello.png`);

    expect(await tab.text()).toBe('a page');
    expect(await made.text()).toBe('a page');
  });

  it('redirects a navigation that no route takes, in place of the 404', async () => {
    const origin = await start(origins);

    const response = await ask(`${origin}/images/new.png`, {
      accept: 'text/html',
    });

    expect(response.status).toBe(302);
  });

  it('ends an answer the handler began before it called next', async () => {
    const origin = await start({
      ...origins,
      handler: (_req, res, next) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        next();
      },
    });

    const response = await ask(`${origin}/images/new.png`, {
      accept: 'text/html',
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Not Found');
  });

  it('answers 404 without an editor origin', async () => {
    const origin = await start();

    expect((await ask(`${origin}/images/new.png`)).status).toBe(404);
  });

  it('asks no redirect for a request the gate refuses', async () => {
    const origin = await start({ ...origins, gate: DENY });

    expect((await ask(`${origin}/images/new.png`)).status).toBe(401);
  });
});
