import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { changesAnswerSchema } from 'cms-contract';
import { Hono } from 'hono';
import { revisionOf } from 'preview-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { git, makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { pngWithHeader } from '../../test/helpers/png.ts';
import { saveRepoIn } from '../../test/helpers/repo.ts';
import { fakeTx, previewSays } from '../../test/helpers/save-context.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import { GitError } from '../git/exec.ts';
import { LockTimeoutError } from '../git/mutex.ts';
import type { Repo } from '../git/ops.ts';
import { createStatus } from '../preview/status.ts';
import { createReferenceIndex } from '../references/reference-index.ts';
import type { DeleteGuard, PreviewClient } from '../save/context.ts';
import { createDeleteGuard } from '../save/delete-guard.ts';
import { createPublishGate, type PublishGate } from '../sync/publish-gate.ts';
import { MAX_BODY_BYTES, registerChangeRoutes } from './changes-routes.ts';

// Each save and read here runs real git calls, so one test takes a few seconds under load.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const BLOG_1 = 'src/content/blog/blog-1.md';
const OLD = '---\ntitle: Old\n---\nold\n';
const NEW = '---\ntitle: New\n---\nnew\n';
const ANA = 'src/content/authors/ana-torres.json';
const CONFIG = 'src/config/config.json';

const folders: string[] = [];

afterEach(async () => {
  await removeBundleFolders();
  await Promise.all(folders.splice(0).map((folder) => removeTestRoot(folder)));
});

// A repo in which only blog-1 changed, from OLD (at the merge base) to NEW (in the working copy). GET reads only these.
const repo: Repo = {
  warmAt: () => Promise.resolve(),
  changedPaths: async () => [{ path: BLOG_1, status: 'modified' }],
  committedFiles: async () => new Set<string>(),
  mergeBase: async () => 'base',
  revParse: () => Promise.reject(new Error('revParse is not used here')),
  showAtBytes: async (_ref, path) =>
    path === BLOG_1 ? Buffer.from(OLD) : null,
  askedSince: async () => new Map(),
  overwrittenSince: async () => new Map(),
  fetchOrigin: () => Promise.reject(new Error('fetchOrigin is not used here')),
  changesetReader: () =>
    Promise.reject(new Error('changesetReader is not used here')),
  locked: () => Promise.reject(new Error('GET takes no lock')),
  showAt: () => Promise.reject(new Error('GET reads no text')),
};

// The app with only the changes route, over the bundle folder and a working copy. `reads` is the repo it reads.
async function get(
  bundle: string,
  siteFolder: string,
  reads: Repo = repo,
): Promise<Response> {
  const app = new Hono();
  registerChangeRoutes(app, {
    bundles: createBundleStore(directoryBundleSource(bundle)),
    repo: reads,
    siteFolder,
    media: fakeAppDeps().media,
  });
  return app.request('/api/changes');
}

async function workingCopy(): Promise<string> {
  const folder = await makeTestRoot();
  folders.push(folder);
  await mkdir(dirname(join(folder, BLOG_1)), { recursive: true });
  await writeFile(join(folder, BLOG_1), NEW);
  return folder;
}

describe('GET /api/changes', () => {
  it('answers 200 with each changed document, its base revision, its revision now and its saved value', async () => {
    const res = await get(FIXTURE_BUNDLE, await workingCopy());
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(changesAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toStrictEqual({
      documents: [
        {
          key: 'blog/blog-1',
          status: 'modified',
          baseRevision: revisionOf(OLD),
          revision: revisionOf(NEW),
          value: { data: { title: 'New' }, body: 'new\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('takes the revision from the read of the value, not from a file read after it, when a save lands in between', async () => {
    const folder = await workingCopy();
    const LATER = '---\ntitle: Later\n---\nlater\n';
    // The changeset has read the files when the repo is asked for the open fields of a marked document, which comes
    // before the revisions are made.
    const landing: Repo = {
      ...repo,
      overwrittenSince: async () => new Map([['blog/blog-1', 'upstream-sha']]),
      askedSince: async () => {
        await writeFile(join(folder, BLOG_1), LATER);
        return new Map();
      },
    };
    const res = await get(FIXTURE_BUNDLE, folder, landing);
    expect(await res.json()).toStrictEqual({
      documents: [
        {
          key: 'blog/blog-1',
          status: 'modified',
          baseRevision: revisionOf(OLD),
          revision: revisionOf(NEW),
          value: { data: { title: 'New' }, body: 'new\n' },
          overwritten: 'upstream-sha',
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('answers 503 when no bundle is in place', async () => {
    const dir = await bundleFolder({ 'bundle.json': null });
    const res = await get(dir, await workingCopy());
    expect(res.status).toBe(503);
    expect(await res.json()).toStrictEqual({ error: 'no-bundle' });
  });

  it('answers 500 when bundle.json does not parse, and names the file', async () => {
    const dir = await bundleFolder({ 'bundle.json': '{' });
    const res = await get(dir, await workingCopy());
    expect(res.status).toBe(500);
    expect(await res.json()).toStrictEqual({
      error: 'bundle-invalid',
      message: 'bundle.json: is not valid JSON',
    });
  });

  it('answers 500 changes-unavailable, not a bare 500, when git cannot list the changes', async () => {
    const failing: Repo = {
      ...repo,
      changedPaths: () =>
        Promise.reject(
          new GitError('failed', 'git diff --name-status failed (exit 128)', {
            exitCode: 128,
          }),
        ),
    };
    const res = await get(FIXTURE_BUNDLE, await workingCopy(), failing);
    expect(res.status).toBe(500);
    expect(await res.json()).toStrictEqual({
      error: 'changes-unavailable',
      message: 'git diff --name-status failed (exit 128)',
    });
  });

  it('answers 500 as an unhandled error, not changes-unavailable, when the changes fail for another reason', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const failing: Repo = {
        ...repo,
        changedPaths: () => Promise.reject(new Error('boom')),
      };
      const res = await get(FIXTURE_BUNDLE, await workingCopy(), failing);
      expect(res.status).toBe(500);
      expect(await res.text()).toBe('Internal Server Error');
    } finally {
      consoleError.mockRestore();
    }
  });
});

// The app over a real clone of the bundle fixture's source, with `preview` as the preview node. Each test calls it.
async function saveApp(
  preview: PreviewClient,
  bundle?: string,
  guard?: DeleteGuard,
  onRebuild?: () => void,
  gate: Pick<PublishGate, 'saveStop' | 'clearFailed'> = {
    saveStop: () => undefined,
    clearFailed: () => undefined,
  },
  onCommit?: () => void,
): Promise<{
  app: Hono;
  root: string;
  siteFolder: string;
  repoDir: string;
}> {
  const root = await makeTestRoot();
  folders.push(root);
  const { repo: saves, state, config } = await saveRepoIn(root);
  const app = createTestApp({
    ...fakeAppDeps(),
    media: {
      stagingDir: join(root, 'staging'),
      mediaFile: join(root, 'media.json'),
      cmsOrigin: 'http://cms.localhost:4400',
    },
    bundle: createBundleStore(
      directoryBundleSource(bundle ?? (await bundleFolder())),
    ),
    workingCopy: state.siteFolder,
    repo: saves,
    save: { config, preview, guard, onRebuild, gate, onCommit },
  });
  return { app, root, siteFolder: state.siteFolder, repoDir: state.repoDir };
}

// A PUT of `body` (a string, sent as it is) with the JSON content type unless `headers` says otherwise.
async function put(
  app: Hono,
  body: string,
  headers: Record<string, string> = { 'content-type': 'application/json' },
): Promise<Response> {
  return app.request('/api/changes', { method: 'PUT', headers, body });
}

// A save body of one update of the author Ana, over `before` (her file as it is now).
function anaUpdate(before: string, name: string): string {
  return JSON.stringify({
    changes: [
      {
        document: 'authors/ana-torres',
        baseRevision: revisionOf(before),
        data: { ...JSON.parse(before), name },
      },
    ],
  });
}

// The delete guard on PUT: the sample's posts blog-1 and blog-3 name the author Ana.
describe('PUT /api/changes: the delete guard', () => {
  const ANA_KEY = 'authors/ana-torres';
  const BLOG_3 = 'src/content/blog/blog-3.md';

  // A deletion of Ana at her revision in the working copy now.
  async function deleteAna(siteFolder: string): Promise<string> {
    const ana = await readFile(join(siteFolder, ANA), 'utf8');
    return JSON.stringify({
      changes: [
        { document: ANA_KEY, baseRevision: revisionOf(ana), deleted: true },
      ],
    });
  }

  it('answers 409 referenced-by with the posts that name the author, and writes nothing', async () => {
    const { app, siteFolder, repoDir } = await saveApp(previewSays());
    const res = await put(app, await deleteAna(siteFolder));
    expect(res.status).toBe(409);
    expect(await res.json()).toStrictEqual({
      error: 'referenced-by',
      document: ANA_KEY,
      referrers: ['blog/blog-1', 'blog/blog-3'],
    });
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
  });

  it('answers 200 when the same save clears the author from both posts', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const ana = await readFile(join(siteFolder, ANA), 'utf8');
    const posts = await Promise.all(
      [
        { document: 'blog/blog-1', path: BLOG_1 },
        { document: 'blog/blog-3', path: BLOG_3 },
      ].map(async ({ document, path }) => ({
        document,
        baseRevision: revisionOf(await readFile(join(siteFolder, path))),
        deleted: false,
        data: { data: { title: 'Ana is gone' }, body: 'Body\n' },
      })),
    );
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          { document: ANA_KEY, baseRevision: revisionOf(ana), deleted: true },
          ...posts,
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()).revisions).sort()).toStrictEqual([
      'blog/blog-1',
      'blog/blog-3',
    ]);
  });

  it('answers 200 when the same save deletes the author and both posts', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const ana = await readFile(join(siteFolder, ANA), 'utf8');
    const blog1 = await readFile(join(siteFolder, BLOG_1));
    const blog3 = await readFile(join(siteFolder, BLOG_3));
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          { document: ANA_KEY, baseRevision: revisionOf(ana), deleted: true },
          {
            document: 'blog/blog-1',
            baseRevision: revisionOf(blog1),
            deleted: true,
          },
          {
            document: 'blog/blog-3',
            baseRevision: revisionOf(blog3),
            deleted: true,
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
  });

  it('builds no index for a save without a deletion, and uses the app guard for a deletion', async () => {
    const makeIndex = vi.fn(createReferenceIndex);
    const guard = createDeleteGuard({ makeIndex });
    const { app, siteFolder } = await saveApp(previewSays(), undefined, guard);
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    expect((await put(app, anaUpdate(before, 'Ana T.'))).status).toBe(200);
    expect(makeIndex).not.toHaveBeenCalled();
    const res = await put(app, await deleteAna(siteFolder));
    expect(res.status).toBe(409);
    expect(makeIndex).toHaveBeenCalledTimes(1);
  });
});

describe('PUT /api/changes', () => {
  it('saves an update, commits it with one line per document, and answers the new revision', async () => {
    const { app, siteFolder, repoDir } = await saveApp(previewSays());
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(app, anaUpdate(before, 'Ana T.'));
    const after = await readFile(join(siteFolder, ANA), 'utf8');
    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({
      revisions: { 'authors/ana-torres': revisionOf(after) },
      warnings: [],
      rebuild: false,
    });
    expect((await git(repoDir, ['log', '-1', '--format=%B'])).trim()).toBe(
      'CMS save: 1 document(s)\n\nmodified authors/ana-torres',
    );
  });

  it('commits the save as the actor of the request, and the clone identity stays the committer', async () => {
    const root = await makeTestRoot();
    folders.push(root);
    const { repo: saves, state, config } = await saveRepoIn(root);
    const app = createTestApp({
      ...fakeAppDeps(),
      actor: { name: 'Ada Lovelace', email: 'ada@example.test' },
      media: {
        stagingDir: join(root, 'staging'),
        mediaFile: join(root, 'media.json'),
        cmsOrigin: 'http://cms.localhost:4400',
      },
      bundle: createBundleStore(directoryBundleSource(await bundleFolder())),
      workingCopy: state.siteFolder,
      repo: saves,
      save: {
        config,
        preview: previewSays(),
        gate: { saveStop: () => undefined, clearFailed: () => undefined },
      },
    });
    const before = await readFile(join(state.siteFolder, ANA), 'utf8');
    expect((await put(app, anaUpdate(before, 'Ana T.'))).status).toBe(200);
    expect(
      (
        await git(state.repoDir, ['log', '-1', '--format=%an <%ae>|%cn <%ce>'])
      ).trim(),
    ).toBe('Ada Lovelace <ada@example.test>|AnangkeCMS <cms@localhost>');
  });

  it('calls onCommit once for a committed save, and not for a refused one', async () => {
    const onCommit = vi.fn();
    const { app, siteFolder } = await saveApp(
      previewSays(),
      undefined,
      undefined,
      undefined,
      undefined,
      onCommit,
    );
    expect((await put(app, 'not json')).status).toBe(400);
    expect(onCommit).not.toHaveBeenCalled();
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    expect((await put(app, anaUpdate(before, 'Ana T.'))).status).toBe(200);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  // A save under the lock that a crashed git left, then the same save without it. `bodyOf` makes the body from the
  // author's file, and may stage an image under `root` first.
  async function saveUnderLock(
    bodyOf: (before: string, root: string) => Promise<string>,
  ): Promise<{ siteFolder: string; repoDir: string }> {
    const { app, root, siteFolder, repoDir } = await saveApp(previewSays());
    const body = await bodyOf(
      await readFile(join(siteFolder, ANA), 'utf8'),
      root,
    );
    const head = await git(repoDir, ['rev-parse', 'HEAD']);
    const changed = () =>
      git(repoDir, ['status', '--porcelain', '--untracked-files=all']);
    const lock = join(repoDir, '.git', 'index.lock');
    await writeFile(lock, '');

    const refused = await put(app, body);
    expect(refused.status).toBe(500);
    expect(await refused.json()).toStrictEqual({
      error: 'save-failed',
      message: expect.stringContaining('Nothing was saved: '),
    });
    expect(await changed()).toBe('');
    expect(await git(repoDir, ['rev-parse', 'HEAD'])).toBe(head);

    await rm(lock);
    expect((await put(app, body)).status).toBe(200);
    expect(await changed()).toBe('');
    expect(await git(repoDir, ['rev-parse', 'HEAD'])).not.toBe(head);
    return { siteFolder, repoDir };
  }

  it('writes nothing while the git index is locked, and saves once the lock is gone', async () => {
    const { siteFolder } = await saveUnderLock(async (before) =>
      anaUpdate(before, 'Ana T.'),
    );
    expect(await readFile(join(siteFolder, ANA), 'utf8')).toContain('Ana T.');
  });

  it('copies no staged image while the git index is locked', async () => {
    const bytes = 'staged image';
    const id = createHash('sha256').update(bytes).digest('hex');
    const { repoDir } = await saveUnderLock(async (before, root) => {
      await mkdir(join(root, 'staging'), { recursive: true });
      await writeFile(join(root, 'staging', `${id}.png`), bytes);
      await writeFile(
        join(root, 'media.json'),
        JSON.stringify({ [id]: { width: 2, height: 3, format: 'png' } }),
      );
      return JSON.stringify({
        changes: [
          {
            document: 'authors/ana-torres',
            baseRevision: revisionOf(before),
            data: {
              ...JSON.parse(before),
              avatar: `http://cms.localhost:4400/media/staging/${id}.png`,
            },
          },
        ],
      });
    });
    expect(
      await git(repoDir, ['show', '--name-only', '--format=', 'HEAD']),
    ).toContain(`${id.slice(0, 16)}.png`);
  });

  it('takes an upload for a public image from its address to the commit', async () => {
    const { app, siteFolder, repoDir } = await saveApp(previewSays());
    const uploaded = await app.request(
      '/api/media?for=public&name=Portrait.png',
      {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: new Uint8Array(pngWithHeader(2, 3)),
      },
    );
    const { id, path } = (await uploaded.json()) as {
      id: string;
      path: string;
    };
    expect(path).toBe(`/images/portrait-${id.slice(0, 8)}.png`);
    const address = () => app.request(`/media/public${path}`);
    const staged = Buffer.from(await (await address()).arrayBuffer());

    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'authors/ana-torres',
            baseRevision: revisionOf(before),
            data: { ...JSON.parse(before), portrait: path },
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as { warnings: unknown[] }).warnings).toEqual(
      [],
    );
    expect(JSON.parse(await readFile(join(siteFolder, ANA), 'utf8'))).toEqual({
      ...JSON.parse(before),
      portrait: path,
    });
    expect(await readFile(join(siteFolder, 'public', path))).toEqual(staged);
    expect(
      await git(repoDir, ['show', '--name-only', '--format=', 'HEAD']),
    ).toContain(`site/public${path}`);
    expect(Buffer.from(await (await address()).arrayBuffer())).toEqual(staged);
  });

  it('saves two documents in one commit', async () => {
    const { app, siteFolder, repoDir } = await saveApp(previewSays());
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          JSON.parse(anaUpdate(before, 'Ana T.')).changes[0],
          {
            document: 'authors/lee',
            baseRevision: null,
            data: { name: 'Lee' },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()).revisions)).toStrictEqual([
      'authors/ana-torres',
      'authors/lee',
    ]);
    expect((await git(repoDir, ['log', '-1', '--format=%B'])).trim()).toBe(
      'CMS save: 2 document(s)\n\nmodified authors/ana-torres\ncreated authors/lee',
    );
  });

  it('creates a document that GET then answers, and updates it in a second save', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const created = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'authors/lee',
            baseRevision: null,
            data: { name: 'Lee' },
          },
        ],
      }),
    );
    const rev1 = (await created.json()).revisions['authors/lee'];
    expect(rev1).toBe(
      revisionOf(
        await readFile(join(siteFolder, 'src/content/authors/lee.json')),
      ),
    );
    const read = await app.request('/api/documents?key=authors/lee');
    expect(await read.json()).toMatchObject({
      key: 'authors/lee',
      revision: rev1,
      value: { name: 'Lee' },
      editable: true,
      buildTime: false,
    });

    const updated = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'authors/lee',
            baseRevision: rev1,
            data: { name: 'Lee Park' },
          },
        ],
      }),
    );
    expect(updated.status).toBe(200);
    const reread = await app.request('/api/documents?key=authors/lee');
    expect(await reread.json()).toMatchObject({ value: { name: 'Lee Park' } });
  }, 20_000);

  it('saves one entry of a shared file, and leaves the other entries as they are', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const other = async () =>
      (
        await (
          await app.request('/api/documents?key=testimonials/t-kofi')
        ).json()
      ).value;
    const otherBefore = await other();
    const fileBefore = await readFile(
      join(siteFolder, 'src/content/testimonials.json'),
      'utf8',
    );
    const read = await (
      await app.request('/api/documents?key=testimonials/t-ana')
    ).json();
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'testimonials/t-ana',
            baseRevision: read.revision,
            data: { ...read.value, name: 'Priya N.' },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const reread = await (
      await app.request('/api/documents?key=testimonials/t-ana')
    ).json();
    expect(reread.value).toMatchObject({ name: 'Priya N.' });
    expect(await other()).toStrictEqual(otherBefore);
    // Only the name of the saved entry changes in the file; the codec keeps the rest byte for byte.
    expect(
      await readFile(join(siteFolder, 'src/content/testimonials.json'), 'utf8'),
    ).toBe(fileBefore.replace('"name": "Priya Nair"', '"name": "Priya N."'));
  });

  it('answers 409 with the revision and value now, and writes nothing', async () => {
    const { app, siteFolder, repoDir } = await saveApp(previewSays());
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'authors/ana-torres',
            baseRevision: 'stale',
            data: { name: 'Ana T.' },
          },
        ],
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toStrictEqual({
      error: 'conflict',
      documents: [
        {
          key: 'authors/ana-torres',
          revision: revisionOf(before),
          value: JSON.parse(before),
        },
      ],
    });
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
  });

  it('answers 422 with the field paths the preview reports, and writes nothing', async () => {
    const { app, siteFolder, repoDir } = await saveApp(
      previewSays([
        {
          key: 'authors/ana-torres',
          path: ['name'],
          message: 'Required',
          kind: 'invalid',
        },
      ]),
    );
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(app, anaUpdate(before, ''));
    expect(res.status).toBe(422);
    expect(await res.json()).toStrictEqual({
      error: 'invalid',
      errors: [
        { key: 'authors/ana-torres', path: ['name'], message: 'Required' },
      ],
    });
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
  });

  it('saves when the only error is a refinement that threw', async () => {
    const { app, siteFolder } = await saveApp(
      previewSays([
        {
          key: 'authors/ana-torres',
          path: ['name'],
          message: 'boom',
          kind: 'refinement-threw',
        },
      ]),
    );
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(app, anaUpdate(before, 'Ana T.'));
    expect(res.status).toBe(200);
  });

  it('answers 503 preview-unavailable when the preview node does not answer, and writes nothing', async () => {
    const { app, siteFolder, repoDir } = await saveApp({
      validate: () => Promise.reject(new Error('timed out')),
    });
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(app, anaUpdate(before, 'Ana T.'));
    expect(res.status).toBe(503);
    expect(await res.json()).toStrictEqual({
      error: 'preview-unavailable',
      message:
        'The preview node did not answer, so nothing was saved. Try again once it is ready.',
    });
    expect(await readFile(join(siteFolder, ANA), 'utf8')).toBe(before);
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
  });

  it('answers the rebuild flag when a build-time field changed', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const before = await readFile(join(siteFolder, CONFIG), 'utf8');
    const current = JSON.parse(before);
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'data:src/config/config.json',
            baseRevision: revisionOf(before),
            data: {
              ...current,
              site: { ...current.site, base_url: 'https://elsewhere.example' },
            },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).rebuild).toBe(true);
  });

  it('calls onRebuild once after a 200 save that asks for a rebuild', async () => {
    const asked: string[] = [];
    const { app, siteFolder } = await saveApp(
      previewSays(),
      undefined,
      undefined,
      () => asked.push('rebuild'),
    );
    const before = await readFile(join(siteFolder, CONFIG), 'utf8');
    const current = JSON.parse(before);
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'data:src/config/config.json',
            baseRevision: revisionOf(before),
            data: {
              ...current,
              site: { ...current.site, base_url: 'https://elsewhere.example' },
            },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(asked).toStrictEqual(['rebuild']);
  });

  it('does not call onRebuild for a save that changes no build-time field', async () => {
    const asked: string[] = [];
    const { app, siteFolder } = await saveApp(
      previewSays(),
      undefined,
      undefined,
      () => asked.push('rebuild'),
    );
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const res = await put(app, anaUpdate(before, 'Ana T.'));
    expect(res.status).toBe(200);
    expect((await res.json()).rebuild).toBe(false);
    expect(asked).toStrictEqual([]);
  });

  it('does not call onRebuild for a save that answers 400', async () => {
    const asked: string[] = [];
    const { app } = await saveApp(previewSays(), undefined, undefined, () =>
      asked.push('rebuild'),
    );
    expect((await put(app, '{')).status).toBe(400);
    expect(asked).toStrictEqual([]);
  });

  it('answers 400 invalid-body for a body that is not JSON', async () => {
    const { app } = await saveApp(previewSays());
    const res = await put(app, '{');
    expect(res.status).toBe(400);
    expect(await res.json()).toStrictEqual({
      error: 'invalid-body',
      message: 'The body is not valid JSON',
    });
  });

  it('answers 404 for a body that is not JSON by its content type', async () => {
    const { app } = await saveApp(previewSays());
    const res = await put(app, '{}', { 'content-type': 'text/plain' });
    expect(res.status).toBe(404);
  });

  it('refuses a cross-site request with 403', async () => {
    const { app } = await saveApp(previewSays());
    const res = await put(app, '{}', {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
    });
    expect(res.status).toBe(403);
  });

  it('answers 413 for a body over the cap', async () => {
    const { app } = await saveApp(previewSays());
    const res = await put(app, 'x'.repeat(MAX_BODY_BYTES + 1));
    expect(res.status).toBe(413);
    expect(await res.json()).toStrictEqual({
      error: 'body-too-large',
      message: `The body is larger than ${MAX_BODY_BYTES} bytes`,
    });
  });

  it('answers 500 for a body that fails while it is read, not 413', async () => {
    const { app } = await saveApp(previewSays());
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('connection reset'));
      },
    });
    const res = await app.request('/api/changes', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: broken,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(500);
  });

  it('answers 503 busy when the repo lock stays busy, and writes nothing', async () => {
    const siteFolder = await workingCopy();
    const busy: Repo = {
      ...repo,
      locked: () => Promise.reject(new LockTimeoutError('publish', 30_000)),
    };
    const app = new Hono();
    registerChangeRoutes(app, {
      bundles: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      repo: busy,
      siteFolder,
      media: fakeAppDeps().media,
      save: {
        config: {
          collections: {},
          media: { folder: 'src/assets/uploads', publicFolder: 'images' },
        },
        preview: previewSays(),
        gate: { saveStop: () => undefined, clearFailed: () => undefined },
      },
    });
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'blog/blog-1',
            baseRevision: revisionOf(OLD),
            data: { data: { title: 'Other' }, body: 'other\n' },
          },
        ],
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toStrictEqual({
      error: 'busy',
      message:
        'The site is busy with another operation (publish). Try again in a moment.',
    });
    expect(await readFile(join(siteFolder, BLOG_1), 'utf8')).toBe(NEW);
  });

  it('answers 500 changes-unavailable when git cannot read the changes before the save, and writes nothing', async () => {
    const siteFolder = await workingCopy();
    const failing: Repo = {
      ...repo,
      locked: (_holder, work) => work(fakeTx()),
      committedFiles: async () => new Set<string>(),
      mergeBase: () =>
        Promise.reject(
          new GitError('failed', 'git merge-base failed (exit 128)', {
            exitCode: 128,
          }),
        ),
      // The save takes its changeset reader under the lock, so the failing read is the reader's.
      changesetReader: async () => failing,
    };
    const app = new Hono();
    registerChangeRoutes(app, {
      bundles: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      repo: failing,
      siteFolder,
      media: fakeAppDeps().media,
      save: {
        config: {
          collections: {},
          media: { folder: 'src/assets/uploads', publicFolder: 'images' },
        },
        preview: previewSays(),
        gate: { saveStop: () => undefined, clearFailed: () => undefined },
      },
    });
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'blog/blog-1',
            baseRevision: revisionOf(OLD),
            data: { data: { title: 'Other' }, body: 'other\n' },
          },
        ],
      }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toStrictEqual({
      error: 'changes-unavailable',
      message: 'git merge-base failed (exit 128)',
    });
    expect(await readFile(join(siteFolder, BLOG_1), 'utf8')).toBe(NEW);
  });

  it('answers 503 no-bundle when no bundle is in place', async () => {
    const { app } = await saveApp(
      previewSays(),
      await bundleFolder({ 'bundle.json': null }),
    );
    const res = await put(
      app,
      JSON.stringify({
        changes: [{ document: 'authors/lee', baseRevision: null, data: {} }],
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toStrictEqual({ error: 'no-bundle' });
  });
});

describe('PUT /api/changes: the publish gate', () => {
  it('answers 409 publish-in-progress and writes nothing while a publish holds the gate, and saves again once it answers', async () => {
    const status = createStatus({
      overwrittenSince: async () => new Map(),
      builder: 'off',
      renderMode: () => 'shared',
      renderSpares: () => null,
      node: () => ({
        state: 'ready',
        port: 4401,
        bundleId: null,
        launches: 1,
        failures: 0,
        error: null,
      }),
      changedPaths: async () => [],
    });
    const gate = createPublishGate({ status });
    const { app, siteFolder } = await saveApp(
      previewSays(),
      undefined,
      undefined,
      undefined,
      gate,
    );
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    expect(gate.begin()).toBeUndefined();
    const refused = await put(app, anaUpdate(before, 'Ana T.'));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toStrictEqual({
      error: 'publish-in-progress',
      message:
        'A publish is running, so nothing was saved or published by this request. Try again once it is done.',
    });
    expect(await readFile(join(siteFolder, ANA), 'utf8')).toBe(before);
    gate.end();
    const saved = await put(app, anaUpdate(before, 'Ana T.'));
    expect(saved.status).toBe(200);
  });
});

describe('PUT /api/changes: a new document in a file it names', () => {
  const KEY = 'blog/night';
  const FILE = 'src/content/blog/night/index.mdx';

  const create = (file?: string, document = KEY) =>
    JSON.stringify({
      changes: [
        {
          document,
          baseRevision: null,
          data: { data: { title: 'Night' }, body: 'Text\n' },
          ...(file === undefined ? {} : { file }),
        },
      ],
    });

  it('saves it there after its source is gone, lists it, answers it again and undoes it', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    const source = await readFile(join(siteFolder, BLOG_1));
    const removed = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: 'blog/blog-1',
            baseRevision: revisionOf(source),
            deleted: true,
          },
        ],
      }),
    );
    expect(removed.status).toBe(200);
    const saved = await put(app, create(FILE));
    expect(saved.status).toBe(200);
    const revision = (await saved.json()).revisions[KEY];
    expect(await readFile(join(siteFolder, FILE), 'utf8')).toContain(
      'title: Night',
    );

    const listed = await (await app.request('/api/changes')).json();
    expect(listed.createdRecords).toMatchObject([
      { key: KEY, file: FILE, format: 'mdx' },
    ]);
    const read = await app.request(`/api/documents?key=${KEY}`);
    expect(await read.json()).toMatchObject({
      file: FILE,
      format: 'mdx',
      revision,
    });

    const undone = await app.request('/api/changes/undo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents: [{ document: KEY, revision }] }),
    });
    expect(undone.status).toBe(200);
    await expect(readFile(join(siteFolder, FILE))).rejects.toThrow('ENOENT');
  });

  it.each([
    [
      'in another folder than the loader',
      'src/content/authors/night.md',
      400,
      'pattern-mismatch',
    ],
    ['with a `..`', 'src/content/blog/../night.md', 400, 'outside-site'],
    ['absolute', '/src/content/blog/night.md', 400, 'outside-site'],
    ['with a backslash', 'src\\content\\blog\\night.md', 400, 'outside-site'],
    [
      'that gives another id',
      'src/content/blog/other.md',
      400,
      'pattern-mismatch',
    ],
    [
      'of a format the CMS does not write',
      'src/content/blog/night.txt',
      422,
      'unwritable',
    ],
  ])(
    'refuses a file %s, and writes nothing',
    async (_case, file, status, error) => {
      const { app, repoDir } = await saveApp(previewSays());
      const res = await put(app, create(file));
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ error });
      expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
    },
  );

  it('saves to the same file once a rebuild knows the document', async () => {
    const text = '---\ntitle: Night\n---\nText\n';
    const records = JSON.parse(
      await readFile(join(FIXTURE_BUNDLE, 'documents.json'), 'utf8'),
    ) as unknown[];
    const built = {
      key: KEY,
      file: FILE,
      format: 'mdx',
      buildTime: false,
      revision: revisionOf(text),
    };
    const { app, siteFolder } = await saveApp(
      previewSays(),
      await bundleFolder({
        'documents.json': JSON.stringify([...records, built]),
      }),
    );
    await mkdir(dirname(join(siteFolder, FILE)), { recursive: true });
    await writeFile(join(siteFolder, FILE), text);
    const res = await put(
      app,
      JSON.stringify({
        changes: [
          {
            document: KEY,
            baseRevision: revisionOf(text),
            data: { data: { title: 'Dawn' }, body: 'Text\n' },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await readFile(join(siteFolder, FILE), 'utf8')).toContain(
      'title: Dawn',
    );
  });

  it('refuses an id that another file has, named or not', async () => {
    const { app } = await saveApp(previewSays());
    expect((await put(app, create(FILE))).status).toBe(200);
    for (const file of [undefined, 'src/content/blog/night.md']) {
      const res = await put(app, create(file));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'exists', file: FILE });
    }
  });

  it('refuses a file a loose file of the folder already gives the id', async () => {
    const { app, siteFolder } = await saveApp(previewSays());
    await mkdir(join(siteFolder, 'src/content/blog/night'), {
      recursive: true,
    });
    await writeFile(join(siteFolder, FILE), '---\ntitle: Held\n---\n');
    const res = await put(app, create());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'exists', file: FILE });
  });

  it.each([
    ['has a `slug` of its own', '---\nslug: other\n---\n', 200],
    ['cannot be parsed', '---\ntitle: [\n---\n', 409],
  ])(
    'takes a file beside it that %s as the id it gives',
    async (_case, text, status) => {
      const { app, siteFolder } = await saveApp(previewSays());
      await mkdir(join(siteFolder, 'src/content/blog/night'), {
        recursive: true,
      });
      await writeFile(join(siteFolder, FILE), text);
      expect((await put(app, create())).status).toBe(status);
    },
  );

  it('writes nothing through a linked folder', async () => {
    const { app, root, siteFolder } = await saveApp(previewSays());
    const outside = join(root, 'outside');
    await mkdir(outside);
    await symlink(
      outside,
      join(siteFolder, 'src/content/blog/night'),
      'junction',
    );
    const res = await put(app, create(FILE));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'outside-site' });
    expect(await readdir(outside)).toStrictEqual([]);
  });
});

describe('POST /api/changes/undo', () => {
  const ANA_KEY = 'authors/ana-torres';

  async function post(
    app: Hono,
    body: string,
    headers: Record<string, string> = { 'content-type': 'application/json' },
  ): Promise<Response> {
    return app.request('/api/changes/undo', { method: 'POST', headers, body });
  }

  it('puts a saved change back, answers the rebuild flag and runs the commit hook', async () => {
    const onCommit = vi.fn();
    const { app, siteFolder, repoDir } = await saveApp(
      previewSays(),
      undefined,
      undefined,
      undefined,
      undefined,
      onCommit,
    );
    const before = await readFile(join(siteFolder, ANA), 'utf8');
    const saved = await put(app, anaUpdate(before, 'Ana T.'));
    const { revisions } = await saved.json();

    const res = await post(
      app,
      JSON.stringify({
        documents: [{ document: ANA_KEY, revision: revisions[ANA_KEY] }],
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({ rebuild: false });
    expect(await readFile(join(siteFolder, ANA), 'utf8')).toBe(before);
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('answers 400 invalid-body for an empty list without "all"', async () => {
    const { app } = await saveApp(previewSays());
    const res = await post(app, '{"documents":[]}');
    expect(res.status).toBe(400);
    expect(await res.json()).toStrictEqual({
      error: 'invalid-body',
      message: 'documents: must not be empty unless "all" is true',
    });
  });

  it('refuses another content type, a cross-site request and a body over the cap', async () => {
    const { app } = await saveApp(previewSays());
    const text = await post(app, '{}', { 'content-type': 'text/plain' });
    const crossSite = await post(app, '{"documents":[],"all":true}', {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
    });
    const big = await post(app, 'x'.repeat(MAX_BODY_BYTES + 1));
    expect([text.status, crossSite.status, big.status]).toStrictEqual([
      404, 403, 413,
    ]);
  });

  it('answers 503 busy when the repo lock stays busy', async () => {
    const app = new Hono();
    registerChangeRoutes(app, {
      bundles: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      repo: {
        ...repo,
        locked: () => Promise.reject(new LockTimeoutError('publish', 30_000)),
      },
      siteFolder: await workingCopy(),
      media: fakeAppDeps().media,
      save: {
        config: {
          collections: {},
          media: { folder: 'src/assets/uploads', publicFolder: 'images' },
        },
        preview: previewSays(),
        gate: { saveStop: () => undefined, clearFailed: () => undefined },
      },
    });
    const res = await post(app, '{"documents":[],"all":true}');
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('busy');
  });
});
