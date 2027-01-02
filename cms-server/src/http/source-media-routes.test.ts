import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sourceMediaAnswerSchema } from 'cms-contract';
import { Hono } from 'hono';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import {
  removeWorkingCopies,
  sampleWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { GitError } from '../git/exec.ts';
import { registerSourceMediaRoutes } from './source-media-routes.ts';

const ORIGIN = 'http://cms.localhost:4400';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>';
const hashOf = (bytes: string | Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const urlOf = (file: string, bytes: string | Buffer) =>
  `${ORIGIN}/media/source/${hashOf(bytes)}?path=${encodeURIComponent(file)}`;

let site: string;
let outside: string;

async function put(file: string, bytes: string | Buffer): Promise<void> {
  const path = join(site, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

beforeEach(async () => {
  site = await sampleWorkingCopy();
  // Files the fixture's images.json holds: the list does not read them again.
  await put('src/assets/blog/cover-1.jpg', 'built');
  await put('src/assets/blog/cover-2.jpg', 'built');
  await put('src/assets/partners/atlas.png', 'built');
  outside = await mkdtemp(join(tmpdir(), 'source-media-'));
  await writeFile(join(outside, 'secret.svg'), SVG);
});

afterEach(async () => {
  await rm(outside, { recursive: true, force: true });
  await removeWorkingCopies();
  await removeBundleFolders();
});

function appWith(cap?: number, repo?: ChangesetRepo): Hono {
  const app = new Hono();
  registerSourceMediaRoutes(app, {
    bundles: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
    siteFolder: site,
    cmsOrigin: ORIGIN,
    ...(cap === undefined ? {} : { cap }),
    ...(repo === undefined ? {} : { repo }),
  });
  return app;
}

async function listed(query: Record<string, string>, app = appWith()) {
  const response = await app.request(
    `/api/media/source?${new URLSearchParams(query)}`,
  );
  expect(response.status).toBe(200);
  return sourceMediaAnswerSchema.parse(await response.json());
}

/** A repo whose saves added the files given, or that fails as given. */
function repoWith(added: string[], failure?: Error): ChangesetRepo {
  return {
    warmAt: () => Promise.resolve(),
    changedPaths: async () => {
      if (failure !== undefined) throw failure;
      return added.map((path) => ({ path, status: 'created' as const }));
    },
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    showAtBytes: async () => null,
    overwrittenSince: async () => new Map(),
  };
}

const entryOf = async (file: string) =>
  (await listed({ document: 'authors/ana-torres' })).files.find(
    (item) => item.file === file,
  );

describe('GET /api/media/source', () => {
  it('lists the images under src/ with the path a field of the document writes', async () => {
    await put('src/assets/blog/mark.svg', SVG);
    await put('src/content/authors/own.svg', SVG);
    await put('public/images/never.svg', SVG);
    const body = await listed({ document: 'authors/ana-torres' });
    expect(body.truncated).toBe(false);
    expect(
      body.files.find((item) => item.file === 'src/assets/blog/cover-1.jpg'),
    ).toStrictEqual({
      file: 'src/assets/blog/cover-1.jpg',
      path: '../../assets/blog/cover-1.jpg',
    });
    expect(
      body.files.find((item) => item.file === 'src/content/authors/own.svg'),
    ).toStrictEqual({
      file: 'src/content/authors/own.svg',
      path: './own.svg',
      media: {
        url: urlOf('src/content/authors/own.svg', SVG),
        width: 4,
        height: 3,
        format: 'svg',
      },
    });
    expect(body.files.every((item) => item.file.startsWith('src/'))).toBe(true);
  });

  it('gives an entry, at the size the picture is shown, for a raster file the bundle lacks', async () => {
    const jpeg = await sharp({
      create: { width: 5, height: 2, channels: 3, background: '#000' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    await put('src/assets/uploads/turned.jpeg', jpeg);
    expect(
      (await entryOf('src/assets/uploads/turned.jpeg'))?.media,
    ).toStrictEqual({
      url: urlOf('src/assets/uploads/turned.jpeg', jpeg),
      width: 2,
      height: 5,
      format: 'jpg',
    });
  });

  // The same numbers an upload of these files is answered with; a TIFF cannot be uploaded.
  it.each(['png', 'webp', 'avif', 'tiff'] as const)(
    'gives a turned %s its stored size',
    async (format) => {
      const bytes = await sharp({
        create: { width: 5, height: 2, channels: 3, background: '#000' },
      })
        .withMetadata({ orientation: 6 })
        [format]()
        .toBuffer();
      const file = `src/assets/uploads/turned.${format}`;
      await put(file, bytes);
      expect((await entryOf(file))?.media).toStrictEqual({
        url: urlOf(file, bytes),
        width: 5,
        height: 2,
        format,
      });
    },
  );

  it('keeps the form of the value the field holds', async () => {
    const body = await listed({
      document: 'authors/ana-torres',
      current: '/src/assets/old.png',
    });
    expect(body.files.map((item) => item.path)).toContain(
      '/src/assets/blog/cover-1.jpg',
    );
  });

  it.each([
    ['a broken picture', 'src/assets/broken.png', 'not a picture'],
    ['an SVG with no size', 'src/assets/nosize.svg', '<svg/>'],
    ['a text that only has a picture name', 'src/assets/fake.png', SVG],
    ['a type image() does not take', 'src/assets/site.ico', SVG],
    ['a file that is no picture', 'src/assets/notes.txt', SVG],
    ['a name that an import reads as a query', 'src/assets/a#1.svg', SVG],
  ])('leaves out %s', async (_, file, bytes) => {
    await put(file, bytes);
    expect(await entryOf(file)).toBeUndefined();
  });

  it('does not follow a link out of the site', async () => {
    await symlink(outside, join(site, 'src/assets/linked'), 'junction');
    expect(await entryOf('src/assets/linked/secret.svg')).toBeUndefined();
  });

  it('names the file a new document will have', async () => {
    const body = await listed({ document: 'authors/new-person' });
    // Relative to src/content/authors/new-person.json, the file the save will write.
    expect(
      body.files.find((item) => item.file === 'src/assets/blog/cover-1.jpg')
        ?.path,
    ).toBe('../../assets/blog/cover-1.jpg');
  });

  it('names the file a saved document has, not the one its id would give', async () => {
    await put('src/content/blog/deep/draft.md', '---\nslug: renamed\n---\n');
    const repo = repoWith([
      'src/content/blog/blog-1.md',
      'src/content/blog/deep/draft.md',
    ]);
    const body = await listed(
      { document: 'blog/renamed' },
      appWith(undefined, repo),
    );
    expect(
      body.files.find((item) => item.file === 'src/assets/blog/cover-1.jpg')
        ?.path,
    ).toBe('../../../assets/blog/cover-1.jpg');
  });

  it('does not ask for the changes when the build holds the document', async () => {
    const repo = repoWith([], new GitError('failed', 'no repo'));
    await listed({ document: 'authors/ana-torres' }, appWith(undefined, repo));
  });

  it('says the changes could not be read, for a document the build lacks', async () => {
    const failure = new GitError('failed', 'no repo');
    const response = await appWith(undefined, repoWith([], failure)).request(
      '/api/media/source?document=authors/new-person',
    );
    expect(await response.json()).toEqual({
      error: 'changes-unavailable',
      message: failure.message,
    });
  });

  it('does not report another failure as unreadable changes', async () => {
    const repo = repoWith([], new Error('boom'));
    const response = await appWith(undefined, repo).request(
      '/api/media/source?document=authors/new-person',
    );
    expect(response.status).toBe(500);
  });

  it('lists each file once when there are more than it measures at a time', async () => {
    for (let at = 0; at < 20; at += 1)
      await put(`src/assets/many/${at}.svg`, SVG);
    const body = await listed({ document: 'authors/ana-torres' });
    const files = body.files.map((item) => item.file);
    expect(new Set(files).size).toBe(files.length);
    expect(files.filter((file) => file.includes('/many/'))).toHaveLength(20);
  });

  it('cuts the list at the cap and says so', async () => {
    const body = await listed({ document: 'authors/ana-torres' }, appWith(2));
    expect(body.files).toHaveLength(2);
    expect(body.truncated).toBe(true);
  });

  it.each(['nocollection', 'unknown/entry', 'authors/../../../../x'])(
    'answers 404 for the document %j',
    async (document) => {
      const response = await appWith().request(
        `/api/media/source?${new URLSearchParams({ document })}`,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    },
  );

  it('asks for the document', async () => {
    const response = await appWith().request('/api/media/source');
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'missing-query',
      message: 'Give document.',
    });
  });

  it('refuses a request the browser marks cross-site', async () => {
    const response = await appWith().request(
      '/api/media/source?document=authors/ana-torres',
      { headers: { 'sec-fetch-site': 'cross-site' } },
    );
    expect(response.status).toBe(403);
  });

  it('is part of the app, behind the Host check', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      workingCopy: site,
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
    });
    const url = '/api/media/source?document=authors/ana-torres';
    expect((await app.request(url)).status).toBe(200);
    const other = await app.request(url, {
      headers: { host: 'evil.example' },
    });
    expect(other.status).toBe(421);
  });
});

describe('GET /media/source/:hash', () => {
  const FILE = 'src/assets/mark.svg';
  const get = (hash: string, file: string) =>
    appWith().request(
      `/media/source/${hash}?path=${encodeURIComponent(file)}`,
      // The preview's frame is another origin.
      { headers: { 'sec-fetch-site': 'cross-site' } },
    );

  it('serves the file whose bytes have the hash, running nothing', async () => {
    await put(FILE, SVG);
    const response = await get(hashOf(SVG), FILE);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SVG);
    expect(Object.fromEntries(response.headers)).toEqual({
      'cache-control': 'public, max-age=31536000, immutable',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'content-type': 'image/svg+xml',
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
    });
  });

  it.each([
    ['another hash', 'a'.repeat(64), FILE],
    ['no path', hashOf(SVG), ''],
    ['a path out of src/', hashOf(SVG), 'src/../public/mark.svg'],
    ['a public file', hashOf(SVG), 'public/mark.svg'],
    ['a path out of the site', hashOf(SVG), 'src/../../x/secret.svg'],
    ['a stream of a file', hashOf(SVG), 'src/assets/mark.svg::$DATA'],
    ['a type that is no picture', hashOf(SVG), 'src/assets/mark.txt'],
  ])('answers 404 for %s', async (_, hash, file) => {
    await put(FILE, SVG);
    await put('public/mark.svg', SVG);
    await put('src/assets/mark.txt', SVG);
    expect((await get(hash, file)).status).toBe(404);
  });

  it('serves a .jpeg file as a JPEG', async () => {
    await put('src/assets/photo.jpeg', 'bytes');
    const response = await get(hashOf('bytes'), 'src/assets/photo.jpeg');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  it('says Not Found for a hash of other bytes', async () => {
    await put(FILE, SVG);
    const response = await get(hashOf('other'), FILE);
    expect([response.status, await response.text()]).toStrictEqual([
      404,
      'Not Found',
    ]);
  });

  it('answers 404 through a link out of src/', async () => {
    await symlink(outside, join(site, 'src/assets/linked'), 'junction');
    const response = await get(hashOf(SVG), 'src/assets/linked/secret.svg');
    expect(response.status).toBe(404);
  });
});
