import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { documentUsageAnswerSchema } from 'cms-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';

const BLOG_1 = 'src/content/blog/blog-1.md';
const POST = '---\ntitle: T\nauthor: ana\n---\nbody\n';
// A blog post names an author in a list item, so its name is the collection's label when it has no title or name.
const NESTED_SCHEMA = JSON.stringify({
  blog: {
    loader: { kind: 'glob', pattern: '**/*.md', base: 'src/content/blog' },
    schema: {
      type: 'object',
      properties: {
        sections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              cta: { type: 'string', cms: 'reference', collection: 'authors' },
            },
          },
        },
      },
    },
  },
  authors: {
    loader: { kind: 'glob', pattern: '**/*.md', base: 'src/content/authors' },
    schema: { type: 'object', properties: { name: { type: 'string' } } },
  },
});

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
});
afterEach(async () => {
  await removeTestRoot(site);
  await removeBundleFolders();
});

async function put(file: string, text: string): Promise<void> {
  const path = join(site, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

function appOf(
  more: {
    repo?: Repo;
    bundle?: string;
    collections?: CmsConfig['collections'];
  } = {},
) {
  return createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(
      directoryBundleSource(more.bundle ?? FIXTURE_BUNDLE),
    ),
    workingCopy: site,
    ...(more.repo === undefined ? {} : { repo: more.repo }),
    ...(more.collections === undefined
      ? {}
      : { collections: more.collections }),
  });
}

/** A repo whose only answer is the changed paths, given here: the documents are the bundle's and the changes of a save. */
function repoOf(changedPaths: Repo['changedPaths']): Repo {
  const unused = () => Promise.reject(new Error('not used by a read'));
  return {
    warmAt: () => Promise.resolve(),
    changedPaths,
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    showAtBytes: async () => null,
    askedSince: async () => new Map(),
    overwrittenSince: async () => new Map(),
    revParse: unused,
    fetchOrigin: unused,
    changesetReader: unused,
    locked: unused,
    showAt: unused,
  };
}

describe('GET /api/documents/usage', () => {
  it('answers the places that name the document, in the shape of its contract schema', async () => {
    await put(BLOG_1, POST);
    const response = await appOf().request(
      '/api/documents/usage?key=authors%2Fana',
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(documentUsageAnswerSchema.parse(body)).toStrictEqual(body);
    expect(body).toStrictEqual({
      places: [
        {
          document: 'blog/blog-1',
          title: 'T',
          path: ['data', 'author'],
        },
      ],
    });
  });

  it("names a place's document by the settings file's label", async () => {
    await put(BLOG_1, POST);
    const bundle = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: { documents: { 'blog/blog-1': { label: 'First post' } } },
        warnings: [],
      }),
    });
    const body = (await (
      await appOf({ bundle }).request('/api/documents/usage?key=authors%2Fana')
    ).json()) as { places: { title: string }[] };
    expect(body.places.map(({ title }) => title)).toStrictEqual(['First post']);
  });

  it('answers no places for a document that nothing names', async () => {
    await put(BLOG_1, POST);
    const response = await appOf().request(
      '/api/documents/usage?key=authors%2Fnobody',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ places: [] });
  });

  it('answers 400 missing-query when the key is not given', async () => {
    const response = await appOf().request('/api/documents/usage');
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error: 'missing-query',
      message: 'Give a document key.',
    });
  });

  it('answers 500 changes-unavailable when git cannot list the changes', async () => {
    const repo = repoOf(() =>
      Promise.reject(new GitError('failed', 'git broke')),
    );
    const response = await appOf({ repo }).request(
      '/api/documents/usage?key=authors%2Fana',
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({
      error: 'changes-unavailable',
      message: 'git broke',
    });
  });

  it('answers 400 missing-query when the key is empty', async () => {
    const response = await appOf().request('/api/documents/usage?key=');
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error: 'missing-query',
      message: 'Give a document key.',
    });
  });

  it('lets an error that is not from git reach the app, which answers 500 internal_error', async () => {
    const repo = repoOf(() => Promise.reject(new Error('not from git')));
    const response = await appOf({ repo }).request(
      '/api/documents/usage?key=authors%2Fana',
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({ error: 'internal_error' });
  });

  it('names an index document that has no title or name by its collection label, as the list does', async () => {
    await put(
      'src/content/blog/index.md',
      '---\nsections:\n  - cta: ana\n---\nbody\n',
    );
    const bundle = await bundleFolder({
      'schema.json': NESTED_SCHEMA,
      'documents.json': JSON.stringify([
        {
          key: 'blog/index',
          file: 'src/content/blog/index.md',
          format: 'md',
          buildTime: false,
          revision: 'r',
        },
      ]),
    });
    const response = await appOf({
      bundle,
      collections: { blog: { label: 'Blog posts' } },
    }).request('/api/documents/usage?key=authors%2Fana');
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      places: [
        {
          document: 'blog/index',
          title: 'Blog posts',
          path: ['data', 'sections', 0, 'cta'],
        },
      ],
    });
  });

  it('answers 503 when no bundle is in place', async () => {
    const bundle = await bundleFolder({ 'bundle.json': null });
    const response = await appOf({ bundle }).request(
      '/api/documents/usage?key=authors%2Fana',
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual({ error: 'no-bundle' });
  });
});
