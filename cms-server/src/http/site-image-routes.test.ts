import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { createApp } from './app.ts';
import { registerSiteImageRoutes } from './site-image-routes.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const ETAG = `"${createHash('sha256').update(SVG).digest('hex')}"`;

describe('GET /api/media/file', () => {
  let base: string;
  let site: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'site-image-routes-'));
    site = join(base, 'site');
    await mkdir(join(site, 'src/content'), { recursive: true });
    await writeFile(join(site, 'src/content/a b+c.svg'), SVG);
    await writeFile(join(base, 'secret.png'), 'secret');
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  const get = (
    query: Record<string, string>,
    headers: Record<string, string> = {},
  ) => {
    const app = new Hono();
    registerSiteImageRoutes(app, site);
    return app.request(`/api/media/file?${new URLSearchParams(query)}`, {
      headers,
    });
  };

  const PICTURE = { from: 'src/content/a.md', path: './a b+c.svg' };

  it('answers the bytes with headers that run nothing and keep nothing unchecked', async () => {
    const response = await get(PICTURE, { 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SVG);
    expect(Object.fromEntries(response.headers)).toEqual({
      'cache-control': 'private, no-cache',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'content-type': 'image/svg+xml',
      'cross-origin-resource-policy': 'same-origin',
      etag: ETAG,
      'x-content-type-options': 'nosniff',
    });
  });

  it('answers 304 with no body while the file has the revision the browser holds', async () => {
    const response = await get(PICTURE, { 'if-none-match': ETAG });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe('');
    expect(response.headers.get('etag')).toBe(ETAG);
  });

  it('sends the new bytes once the file changed under the same name', async () => {
    await writeFile(join(site, 'src/content/a b+c.svg'), '<svg/>');
    const response = await get(PICTURE, { 'if-none-match': ETAG });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<svg/>');
  });

  it.each(['../../../secret.png', '..%2F..%2F..%2Fsecret.png', 'none.png'])(
    'answers 404 for %j',
    async (path) => {
      const response = await get({ from: PICTURE.from, path });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    },
  );

  it('decodes a percent-encoded traversal once and still refuses it', async () => {
    const app = new Hono();
    registerSiteImageRoutes(app, site);
    const response = await app.request(
      '/api/media/file?from=src%2Fcontent%2Fa.md&path=%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.png',
    );
    expect(response.status).toBe(404);
  });

  it.each([{ from: 'src/content/a.md' }, { path: './a.svg' }])(
    'answers 400 for %j',
    async (query) => {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: 'missing-query',
        message: 'Give from and path.',
      });
    },
  );

  it('refuses a request the browser marks cross-site', async () => {
    const response = await get(PICTURE, { 'sec-fetch-site': 'cross-site' });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Forbidden');
  });

  it('is behind the Host check of every route of the app', async () => {
    const app = createApp({ ...fakeAppDeps(), workingCopy: site });
    const url = `/api/media/file?${new URLSearchParams(PICTURE)}`;
    const other = await app.request(url, {
      headers: { host: 'evil.example' },
    });
    expect(other.status).toBe(421);
    const own = await app.request(url, {
      headers: { host: 'localhost:4400' },
    });
    expect(own.status).toBe(200);
  });
});
