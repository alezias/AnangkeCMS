import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { publicMediaAnswerSchema } from 'cms-contract';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { FormValue } from '../references/public-form.ts';
import { registerPublicMediaRoutes } from './public-media-routes.ts';

let site: string;
let app: Hono;
beforeEach(async () => {
  site = await makeTestRoot();
  app = new Hono();
  registerPublicMediaRoutes(app, site, async () => undefined);
});
afterEach(async () => {
  await removeTestRoot(site);
});

async function put(relative: string): Promise<void> {
  const path = join(site, relative);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, 'abc');
}

describe('GET /api/media/public', () => {
  it('answers the listing, in the shape of its contract schema', async () => {
    await put('public/images/a b.png');
    const response = await app.request('/api/media/public');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(publicMediaAnswerSchema.parse(body)).toStrictEqual({
      files: [{ path: '/images/a%20b.png', size: 3 }],
      truncated: false,
    });
  });

  it('answers an empty listing for a site with no public folder', async () => {
    const response = await app.request('/api/media/public');
    expect(await response.json()).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it('narrows the listing to the folder of the query', async () => {
    await put('public/images/a.png');
    await put('public/other/b.png');
    const response = await app.request('/api/media/public?folder=images');
    expect(await response.json()).toStrictEqual({
      files: [{ path: '/images/a.png', size: 3 }],
      truncated: false,
    });
  });

  it.each(['..', '../src', '%2Fetc', 'a%5C..%5C..%5Cx'])(
    'refuses the folder %j with invalid-path',
    async (folder) => {
      await put('src/secret.png');
      const response = await app.request(`/api/media/public?folder=${folder}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: 'invalid-path',
        message: 'The folder is not inside the public folder',
      });
    },
  );
});

describe('GET /api/media/public under a base', () => {
  it.each([
    ['', '/a.png'],
    ['?current=%2Fimages%2Fx.png', '/a.png'],
    ['?current=%2Fdocs%2Fimages%2Fx.png', '/docs/a.png'],
  ])(
    'answers the paths in the form of the current value (%j)',
    async (query, expected) => {
      await put('public/a.png');
      const based = new Hono();
      registerPublicMediaRoutes(based, site, async () => '/docs');

      const response = await based.request(`/api/media/public${query}`);

      expect(await response.json()).toStrictEqual({
        files: [{ path: expected, size: 3 }],
        truncated: false,
      });
    },
  );
});

describe('GET /api/media/public with a form of its own', () => {
  it('lists the paths in the form of the value it is given for the current one', async () => {
    await put('public/a.png');
    const formValue = vi.fn<FormValue>(async () => '/docs');
    const based = new Hono();
    registerPublicMediaRoutes(based, site, async () => '/docs', formValue);

    const response = await based.request('/api/media/public');

    expect(await response.json()).toStrictEqual({
      files: [{ path: '/docs/a.png', size: 3 }],
      truncated: false,
    });
    expect(formValue).toHaveBeenCalledExactlyOnceWith(undefined, '/docs');
  });
});
