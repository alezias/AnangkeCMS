import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { mediaUsageAnswerSchema } from 'cms-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';
import { createApp } from './app.ts';

const BLOG_1 = 'src/content/blog/blog-1.md';
const BLOG_9 = 'src/content/blog/blog-9.md';
const POST = '---\ntitle: T\ncover: ../../assets/a.png\n---\nbody\n';

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
});
afterEach(async () => {
  await removeTestRoot(site);
  await removeBundleFolders();
});

async function put(file: string, text = 'x'): Promise<void> {
  const path = join(site, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** A repo whose changeset is the given changes, against an empty merge base. */
function repoOf(changes: Awaited<ReturnType<Repo['changedPaths']>>): Repo {
  const unused = () => Promise.reject(new Error('not used by a read'));
  return {
    changedPaths: async () => changes,
    mergeBase: async () => 'base',
    showAtBytes: async (_ref, path) =>
      path === BLOG_1 ? Buffer.from(POST) : null,
    overwrittenSince: async () => new Map(),
    revParse: unused,
    fetchOrigin: unused,
    changesetReader: unused,
    locked: unused,
    showAt: unused,
  };
}

function appOf(more: { repo?: Repo; bundle?: string } = {}) {
  return createTestApp({
    ...fakeAppDeps(),
    bundle: directoryBundleSource(more.bundle ?? FIXTURE_BUNDLE),
    workingCopy: site,
    ...(more.repo === undefined ? {} : { repo: more.repo }),
  });
}

async function usedBy(app: ReturnType<typeof appOf>): Promise<unknown> {
  const response = await app.request('/api/media/usage');
  expect(response.status).toBe(200);
  const body = mediaUsageAnswerSchema.parse(await response.json());
  return body.images[0]?.usedBy;
}

describe('GET /api/media/usage', () => {
  it('answers the images and their users, in the shape of its contract schema', async () => {
    await put('src/assets/a.png');
    await put(BLOG_1, POST);
    const response = await appOf().request('/api/media/usage');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(mediaUsageAnswerSchema.parse(body)).toStrictEqual(body);
    expect(body).toStrictEqual({
      images: [
        {
          file: 'src/assets/a.png',
          usedBy: [{ document: 'blog/blog-1', path: ['cover'] }],
        },
      ],
      unread: [],
    });
  });

  it('follows a save to the working copy on the next request', async () => {
    await put('src/assets/a.png');
    await put(BLOG_1, POST);
    const app = appOf();
    expect(await usedBy(app)).toStrictEqual([
      { document: 'blog/blog-1', path: ['cover'] },
    ]);
    await put(BLOG_1, '---\ntitle: T\n---\nbody\n');
    expect(await usedBy(app)).toStrictEqual([]);
  });

  it('counts a document a save created, and not one a save deleted', async () => {
    await put('src/assets/a.png');
    await put(BLOG_9, POST);
    const app = appOf({
      repo: repoOf([
        { path: BLOG_1, status: 'deleted' },
        { path: BLOG_9, status: 'created' },
      ]),
    });
    await rm(join(site, BLOG_1), { force: true });
    expect(await usedBy(app)).toStrictEqual([
      { document: 'blog/blog-9', path: ['cover'] },
    ]);
  });

  it('refuses a Host that is not this CMS, as the other read routes do', async () => {
    const app = createApp({
      ...fakeAppDeps(),
      bundle: directoryBundleSource(FIXTURE_BUNDLE),
      workingCopy: site,
    });
    for (const headers of [{ host: 'evil.example' }, {}]) {
      const response = await app.request('/api/media/usage', { headers });
      expect(response.status).toBe(421);
    }
  });

  it('answers 500 changes-unavailable when git cannot list the changes', async () => {
    const repo: Repo = {
      ...repoOf([]),
      changedPaths: () => Promise.reject(new GitError('failed', 'git broke')),
    };
    const response = await appOf({ repo }).request('/api/media/usage');
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: 'changes-unavailable',
      message: 'git broke',
    });
  });

  it('answers 503 when no bundle is in place', async () => {
    const bundle = await bundleFolder({ 'bundle.json': null });
    const response = await appOf({ bundle }).request('/api/media/usage');
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual({ error: 'no-bundle' });
  });
});
