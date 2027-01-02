// End-to-end: a reference to a document that the build does not hold yet, saved through the real preview node. The node
// knows only the built site and the documents of the call, so the save also tells it what the working copy has beyond
// that build.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { revisionOf } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';
import { directoryBundleSource } from '../../src/bundle/source.ts';
import { createBundleStore } from '../../src/bundle/store.ts';
import { childEnvironment } from '../../src/preview/child-env.ts';
import { createPreviewClient } from '../../src/preview/client.ts';
import { createStatus } from '../../src/preview/status.ts';
import {
  createSupervisor,
  type Supervisor,
} from '../../src/preview/supervisor.ts';
import type { SaveChange } from '../../src/save/body.ts';
import { createDeleteGuard } from '../../src/save/delete-guard.ts';
import { saveChanges } from '../../src/save/pipeline.ts';
import { validateInBatches } from '../../src/sync/publish.ts';
import { git, makeTestRoot, removeTestRoot } from '../helpers/git.ts';
import { type SaveRepo, saveRepoIn, silentLog } from '../helpers/repo.ts';
import { AUTHOR, MEDIA } from '../helpers/save-context.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(CMS_DIR, '..');
const RENDERER_DIR = path.join(REPO_DIR, 'preview-render-server');
const SITE_CONFIG = 'test/fixtures/shown-pages-site/site.config.ts';
const SITE_DIR = path.join(RENDERER_DIR, path.dirname(SITE_CONFIG));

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

/** The fixture's source files, by their path in the site. */
function siteSources(): Record<string, string> {
  const files = fs.readdirSync(path.join(SITE_DIR, 'src'), {
    recursive: true,
    withFileTypes: true,
  });
  return Object.fromEntries(
    files
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [
          path.relative(SITE_DIR, file).replaceAll('\\', '/'),
          fs.readFileSync(file, 'utf8'),
        ];
      }),
  );
}

let root: string;
let workDir: string;
let work: SaveRepo;
let supervisor: Supervisor;
let client: ReturnType<typeof createPreviewClient>;

beforeAll(async () => {
  root = await makeTestRoot();
  work = await saveRepoIn(root, siteSources());
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'saved-references-'));
  const dir = path.join(workDir, 'club-1');
  await buildThroughCache({
    cacheRoot: path.join(CMS_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(REPO_DIR, SITE_CONFIG, '', '', ''),
    target: dir,
    build: (out) => {
      const build = spawnSync(
        process.execPath,
        ['src/build.ts', SITE_CONFIG, '--out', out, '--bundle-id', 'club-1'],
        {
          cwd: RENDERER_DIR,
          env: childEnvironment(process.env, 'build'),
          encoding: 'utf8',
          timeout: 240_000,
        },
      );
      if (build.status !== 0)
        throw new Error(
          `The build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
    },
  });
  const manifest = path.join(dir, 'manifest', 'bundle.json');
  const identity: object = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const siteCommit = (
    await git(work.state.repoDir, ['rev-parse', 'cms/work'])
  ).trim();
  fs.writeFileSync(manifest, JSON.stringify({ ...identity, siteCommit }));
  const secrets = {
    previewTokenSecret: randomBytes(32).toString('hex'),
    previewInternalSecret: randomBytes(32).toString('hex'),
  };
  const port = await freePort();
  supervisor = createSupervisor({
    port,
    site: 'club',
    editorOrigin: 'https://cms.example',
    secrets,
    siteConfig: path.join(RENDERER_DIR, SITE_CONFIG),
    siteFolder: SITE_DIR,
    readyTimeoutMs: 60_000,
    log: silentLog(),
  });
  client = createPreviewClient({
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
  expect(await supervisor.start({ bundleId: 'club-1', dir })).toStrictEqual({
    ok: true,
  });
}, 300_000);

afterAll(async () => {
  await supervisor?.stop();
  fs.rmSync(workDir, { recursive: true, force: true });
  await removeTestRoot(root);
});

const guard = createDeleteGuard();

function save(...changes: SaveChange[]) {
  return saveChanges(
    {
      changes,
      author: AUTHOR,
      bundles: createBundleStore(
        directoryBundleSource(path.join(workDir, 'club-1', 'manifest')),
      ),
      siteFolder: work.state.siteFolder,
      config: work.config,
      preview: client,
      media: {
        ...MEDIA,
        mediaFile: path.join(root, 'media.json'),
        stagingDir: path.join(root, 'staging'),
      },
      log: silentLog(),
      guard,
      gate: { saveStop: () => undefined, clearFailed() {} },
    },
    work.repo,
  );
}

const person: SaveChange = {
  document: 'people/cleo',
  baseRevision: null,
  deleted: false,
  data: { data: { name: 'Cleo' }, body: '' },
};
const noteBy = (by: string, id: string): SaveChange => ({
  document: `notes/${id}`,
  baseRevision: null,
  deleted: false,
  data: { data: { title: 'A note', by }, body: '' },
});
/** The 422 for a note that names nobody. */
const missing = (id: string, target: string) => ({
  status: 422,
  body: {
    error: 'invalid',
    errors: [
      {
        key: `notes/${id}`,
        path: ['by'],
        message: `${target} does not exist`,
        code: 'reference-missing',
        target,
      },
    ],
  },
});

describe('a save that names a document the build does not hold', () => {
  it('takes a saved one, and refuses it again once it is deleted', async () => {
    expect(await save(person)).toMatchObject({ status: 200 });
    expect(await save(noteBy('cleo', 'late'))).toMatchObject({ status: 200 });

    // Published, with the new build not in use yet: nothing is left saved, and the bundle still lacks the person.
    await git(work.state.repoDir, ['push', 'origin', 'cms/work:main']);
    await git(work.state.repoDir, ['fetch', 'origin']);
    expect(await save(noteBy('cleo', 'after'))).toMatchObject({ status: 200 });

    // A name that nobody has is still refused.
    expect(await save(noteBy('nobody', 'early'))).toStrictEqual(
      missing('early', 'people/nobody'),
    );

    // A built document whose delete is saved: nobody may name it. The one note that does goes in the same save.
    const deletion = (document: string): SaveChange => ({
      document,
      baseRevision: revisionOf(
        fs.readFileSync(
          path.join(work.state.siteFolder, `src/content/${document}.md`),
        ),
      ),
      deleted: true,
    });
    expect(
      await save(deletion('people/bo'), deletion('notes/note-2')),
    ).toMatchObject({ status: 200 });
    expect(await save(noteBy('bo', 'gone'))).toStrictEqual(
      missing('gone', 'people/bo'),
    );
  }, 120_000);

  it('takes a reference across two calls of the check, whichever comes first', async () => {
    const documents: [string, unknown][] = [
      ['notes/pair', { data: { title: 'A note', by: 'pair' }, body: '' }],
      ['people/pair', { data: { name: 'Pair' }, body: '' }],
    ];
    const unbuilt = { added: ['notes/pair', 'people/pair'], removed: [] };
    for (const order of [documents, [...documents].reverse()])
      expect(
        await validateInBatches(client, order, {}, 1, unbuilt),
      ).toStrictEqual([]);
    expect(await validateInBatches(client, documents, {}, 1)).toMatchObject([
      { key: 'notes/pair', missing: 'people/pair' },
    ]);
  });
});
