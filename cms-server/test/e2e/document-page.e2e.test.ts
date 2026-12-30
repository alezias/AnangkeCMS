// End-to-end: GET /api/documents/page over the real preview node, on a site under a base with no settings of its own. The
// node builds its address book, the route gives the page of each document, and a new bundle does not empty the answers.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { DocumentPageBody } from 'cms-contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';
import { directoryBundleSource } from '../../src/bundle/source.ts';
import { createBundleStore } from '../../src/bundle/store.ts';
import type { Logger } from '../../src/log.ts';
import {
  type AddressBooks,
  createAddressBooks,
} from '../../src/preview/address-book.ts';
import { childEnvironment } from '../../src/preview/child-env.ts';
import { createPreviewClient } from '../../src/preview/client.ts';
import { createStatus } from '../../src/preview/status.ts';
import {
  createSupervisor,
  type Supervisor,
} from '../../src/preview/supervisor.ts';
import { createTestApp, fakeAppDeps } from '../helpers/app-deps.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(CMS_DIR, '..');
const RENDERER_DIR = path.join(REPO_DIR, 'preview-render-server');
const SITE_CONFIG = 'test/fixtures/shown-pages-site/site.config.ts';
const SITE_DIR = path.join(RENDERER_DIR, path.dirname(SITE_CONFIG));

/** A port that is free right now on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

const secrets = {
  previewTokenSecret: randomBytes(32).toString('hex'),
  previewInternalSecret: randomBytes(32).toString('hex'),
};
const lines: string[] = [];
const keep = (message: string, fields?: object): void => {
  lines.push(`${message} ${JSON.stringify(fields)}`);
};
const log: Logger = { info: keep, warn: keep, error: keep };

let workDir: string;
let supervisor: Supervisor;
let books: AddressBooks;
let warm: () => Promise<void>;

const bundleOf = (bundleId: string) => ({
  bundleId,
  dir: path.join(workDir, bundleId),
});

beforeAll(async () => {
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'document-page-'));
  const env = childEnvironment(process.env, 'build');
  const first = bundleOf('club-1');
  await buildThroughCache({
    cacheRoot: path.join(CMS_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(REPO_DIR, SITE_CONFIG, '', '', ''),
    target: first.dir,
    build: (dir) => {
      const build = spawnSync(
        process.execPath,
        [
          'src/build.ts',
          SITE_CONFIG,
          '--out',
          dir,
          '--bundle-id',
          first.bundleId,
        ],
        { cwd: RENDERER_DIR, env, encoding: 'utf8', timeout: 240_000 },
      );
      if (build.status !== 0)
        throw new Error(
          `The build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
    },
  });
  // The next bundle, as after a publish.
  const second = bundleOf('club-2');
  fs.cpSync(first.dir, second.dir, { recursive: true });
  const file = path.join(second.dir, 'manifest', 'bundle.json');
  const identity: object = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(
    file,
    JSON.stringify({ ...identity, bundleId: second.bundleId }),
  );

  const port = await freePort();
  supervisor = createSupervisor({
    port,
    site: 'club',
    editorOrigin: 'https://cms.example',
    secrets,
    siteConfig: path.join(RENDERER_DIR, SITE_CONFIG),
    siteFolder: SITE_DIR,
    readyTimeoutMs: 60_000,
    log,
  });
  const client = createPreviewClient({
    port,
    secret: secrets.previewInternalSecret,
    nodeState: () => supervisor.status().state,
    status: createStatus({
      builder: 'off',
      node: () => supervisor.status(),
      renderMode: () => 'fresh',
      renderSpares: () => null,
      changedPaths: async () => [],
      overwrittenSince: async () => new Map(),
    }),
  });
  warm = () => client.warm();
  books = createAddressBooks({
    ask: () => client.addresses(),
    node: () => supervisor.status(),
  });
}, 300_000);

afterAll(async () => {
  await supervisor?.stop();
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** The answer of the route for `key`, with `bundleId` as the bundle the CMS reads. */
async function pageOf(
  key: string,
  bundleId = 'club-1',
  manifest = path.join(bundleOf(bundleId).dir, 'manifest'),
): Promise<DocumentPageBody> {
  const app = createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(directoryBundleSource(manifest)),
    workingCopy: SITE_DIR,
    addressBooks: books,
    collections: { events: { permalink: '/live/{id}' } },
  });
  const response = await app.request(
    `/api/documents/page?key=${encodeURIComponent(key)}`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as DocumentPageBody;
}

const PAGES = {
  // The fixed page of an index entry, by its name, with no settings.
  'home/-index': '/',
  // A page of a route that passes only params, not one of the sampled ones.
  'notes/note-2': '/notes/note-2',
  // A text on the home page, and a data file whose text is in a closed container there.
  'quotes/first': '/',
  'data:src/data/club.json': '/',
  'partners/lifeboat': '/partners',
  // The marker render of its page fails.
  'people/ada': '/crew',
  // The author of a note that is not sampled: a page reads the entry and draws another one.
  'people/bo': '/notes/note-2',
  // The permalink is of a route rendered on demand, which no book lists.
  'events/regatta': '/live/regatta',
};
/** Those whose page is their own, not one that shows them or that belongs to a document that names them. */
const OWN = new Set(['home/-index', 'notes/note-2', 'events/regatta']);
const NO_PAGE = [
  // Hidden: its page reads it and does not draw it.
  'partners/quiet',
  // Nothing uses it.
  'spare/oar',
  // Only in the head.
  'data:src/data/look.json',
];

describe('GET /api/documents/page with the real preview node', () => {
  it('does not say that there is no page before the node has looked', async () => {
    expect(await supervisor.start(bundleOf('club-1'))).toStrictEqual({
      ok: true,
    });
    expect(await pageOf('spare/oar')).toStrictEqual({ state: 'pending' });
  }, 90_000);

  it('gives the page of each document, without the base, once the book is there', async () => {
    // A call starts the editing session the book is built in.
    await warm();
    await vi.waitFor(
      async () => expect((await books.read()).now?.book.searched).toBe(true),
      { timeout: 120_000, interval: 1000 },
    );
    for (const [key, page] of Object.entries(PAGES))
      expect([key, await pageOf(key)]).toStrictEqual([
        key,
        { state: 'page', path: page, ...(OWN.has(key) && { own: true }) },
      ]);
    // The site has a route rendered on demand, whose pages the book does not list. Without it, no page is none.
    const listedOnly = path.join(workDir, 'listed-only');
    fs.cpSync(path.join(bundleOf('club-1').dir, 'manifest'), listedOnly, {
      recursive: true,
    });
    const file = path.join(listedOnly, 'routes.json');
    const routes: { pattern: string }[] = JSON.parse(
      fs.readFileSync(file, 'utf8'),
    );
    fs.writeFileSync(
      file,
      JSON.stringify(routes.filter(({ pattern }) => pattern !== '/live/[id]')),
    );
    for (const key of NO_PAGE)
      expect([
        key,
        await pageOf(key),
        await pageOf(key, 'club-1', listedOnly),
      ]).toStrictEqual([key, { state: 'unknown' }, { state: 'none' }]);
  }, 180_000);

  it('keeps the pages when the node starts on a new bundle, and does not say that there is none', async () => {
    expect(await supervisor.swap(bundleOf('club-2'))).toStrictEqual({
      ok: true,
    });
    expect((await books.read()).now).toMatchObject({
      bundleId: 'club-2',
      book: { state: 'building' },
    });
    for (const [key, page] of Object.entries(PAGES))
      expect([key, await pageOf(key, 'club-2')]).toStrictEqual([
        key,
        { state: 'page', path: page, ...(OWN.has(key) && { own: true }) },
      ]);
    for (const key of NO_PAGE)
      expect([key, await pageOf(key, 'club-2')]).toStrictEqual([
        key,
        { state: 'pending' },
      ]);
  }, 90_000);

  it('logs neither secret', () => {
    for (const secret of Object.values(secrets))
      expect(lines.filter((line) => line.includes(secret))).toStrictEqual([]);
  });
});
