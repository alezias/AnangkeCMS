import { createHash } from 'node:crypto';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import type { BundleStore } from '../bundle/store.ts';
import { baseOf, registerPublicFileRoutes } from './public-file-routes.ts';

afterEach(removeWorkingCopies);

const STAGED = 'staged picture';
const ID = createHash('sha256').update(STAGED).digest('hex');
const HASHED = `new-${ID.slice(0, 8)}.png`;
const PREVIEW = 'http://preview.localhost:4401';

async function site(
  files: Record<string, string> = {},
  base?: string,
): Promise<{ app: Hono; folder: string }> {
  const folder = await tempWorkingCopy({
    [`staging/${ID}.png`]: STAGED,
    ...files,
  });
  const app = new Hono();
  registerPublicFileRoutes(app, {
    siteFolder: folder,
    stagingDir: join(folder, 'staging'),
    base: async () => base,
    previewOrigin: PREVIEW,
  });
  return { app, folder };
}

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'cross-origin-resource-policy': 'cross-origin',
  'access-control-allow-origin': PREVIEW,
  'cache-control': 'no-store',
};

describe('GET /media/public/*', () => {
  it.each([
    ['a.png', 'image/png'],
    ['a.jpg', 'image/jpeg'],
    ['a.JPEG', 'image/jpeg'],
    ['a.gif', 'image/gif'],
    ['a.webp', 'image/webp'],
    ['a.avif', 'image/avif'],
    ['a.svg', 'image/svg+xml'],
    ['a.ico', 'image/x-icon'],
  ])(
    'answers %s of the working copy as %s, running no script',
    async (name, type) => {
      const { app } = await site({ [`public/images/${name}`]: 'bytes' });

      const response = await app.request(`/media/public/images/${name}`);

      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toEqual({
        ...HEADERS,
        'content-type': type,
      });
      expect(await response.text()).toBe('bytes');
    },
  );

  it('reads an encoded name, and leaves the query out', async () => {
    const { app } = await site({ 'public/my pics/a b.png': 'bytes' });

    const response = await app.request('/media/public/my%20pics/a%20b.png?v=1');

    expect(await response.text()).toBe('bytes');
  });

  it('answers an upload that is not saved yet from its staged bytes', async () => {
    const { app } = await site();

    const response = await app.request(`/media/public/images/${HASHED}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe(STAGED);
  });

  it('answers the file of the working copy before the staged one', async () => {
    const { app } = await site({ [`public/images/${HASHED}`]: 'in the site' });

    const response = await app.request(`/media/public/images/${HASHED}`);

    expect(await response.text()).toBe('in the site');
  });

  it('removes the base of the site, and reads the path as written when that gives no file', async () => {
    const { app } = await site(
      { 'public/a.png': 'at the root', 'public/docs/b.png': 'in docs' },
      '/docs',
    );

    expect(await (await app.request('/media/public/docs/a.png')).text()).toBe(
      'at the root',
    );
    expect(await (await app.request('/media/public/a.png')).text()).toBe(
      'at the root',
    );
    expect(await (await app.request('/media/public/docs/b.png')).text()).toBe(
      'in docs',
    );
    expect(
      await (await app.request(`/media/public/docs/${HASHED}`)).text(),
    ).toBe(STAGED);
  });

  it.each([
    ['/media/public/images/gone.png'],
    ['/media/public/images/gone-00000000.png'],
    ['/media/public/images/a.txt'],
    ['/media/public/images'],
    ['/media/public/images%2f..%2f..%2fsecret.png'],
    ['/media/public/images%5C..%5Ca.png'],
    ['/media/public/folder.png'],
  ])('answers 404 for %s', async (path) => {
    const { app } = await site({
      'public/images/a.txt': 'text',
      'public/folder.png/x.png': 'x',
      'secret.png': 'secret',
    });

    const response = await app.request(path);

    expect(response.status).toBe(404);
    expect(response.headers.get('access-control-allow-origin')).toBe(PREVIEW);
    expect(await response.text()).toBe('Not Found');
  });

  it('answers 404 for a file that a link leads to', async () => {
    const { app, folder } = await site({
      'public/a.png': 'a',
      'src/secret.png': 'secret',
    });
    await symlink(join(folder, 'src'), join(folder, 'public/src'), 'junction');

    expect((await app.request('/media/public/src/secret.png')).status).toBe(
      404,
    );
  });
});

describe('baseOf', () => {
  it('reads the base of the current build', async () => {
    const bundles = {
      current: async () => ({ identity: { base: '/docs' } }),
    } as unknown as BundleStore;
    expect(await baseOf(bundles)()).toBe('/docs');
  });

  it.each([
    ['there is no bundle store', undefined],
    ['there is no build', { current: async () => null }],
    [
      'the bundle does not read',
      { current: async () => Promise.reject(new Error('broken')) },
    ],
  ])('has none when %s', async (_case, bundles) => {
    expect(await baseOf(bundles as BundleStore | undefined)()).toBeUndefined();
  });
});
