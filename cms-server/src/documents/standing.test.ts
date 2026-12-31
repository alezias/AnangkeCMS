import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { saveRepoIn } from '../../test/helpers/repo.ts';
import {
  emptyChangeset,
  previewSays,
} from '../../test/helpers/save-context.ts';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import type { DocumentEntry } from '../bundle/read.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import { createDeleteGuard } from '../save/delete-guard.ts';
import { standingDocuments } from './standing.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const roots: string[] = [];
afterEach(async () => {
  await removeWorkingCopies();
  await removeBundleFolders();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

function documentOf(
  key: string,
  file: string | undefined,
  entryKey?: string,
): DocumentEntry {
  return {
    key,
    ...(file === undefined ? {} : { file }),
    ...(entryKey === undefined ? {} : { entryKey }),
    format: 'json',
    buildTime: false,
    revision: '0000000000000000',
  };
}

/** The keys that stand, with `onDisk` as the working copy and `committed` as the commit of cms/work. */
async function standingKeys(
  documents: DocumentEntry[],
  onDisk: Record<string, string>,
  committed: string[],
): Promise<string[]> {
  const siteFolder = await tempWorkingCopy(onDisk);
  const committedFiles = vi.fn(async () => new Set(committed));
  const standing = await standingDocuments(documents, {
    repo: { ...emptyChangeset(), committedFiles },
    siteFolder,
  });
  expect(committedFiles).toHaveBeenCalledTimes(1);
  return standing.map((document) => document.key);
}

describe('standingDocuments', () => {
  it('leaves out a file that neither the commit nor the disk has', async () => {
    const documents = [
      documentOf('pages/gone', 'gone.json'),
      documentOf('pages/damaged', 'damaged.json'),
      documentOf('pages/linked', 'linked.json'),
      documentOf('pages/both', 'both.json'),
      documentOf('pages/nofile', undefined),
    ];
    await expect(
      standingKeys(documents, { 'linked.json': '{}', 'both.json': '{}' }, [
        'damaged.json',
        'both.json',
      ]),
    ).resolves.toEqual([
      'pages/damaged',
      'pages/linked',
      'pages/both',
      'pages/nofile',
    ]);
  });

  it('leaves out an entry that its shared file no longer has', async () => {
    const documents = [
      documentOf('list/kept', 'list.json', 'kept'),
      documentOf('list/gone', 'list.json', 'gone'),
      documentOf('broken/one', 'broken.json', 'one'),
      documentOf('damaged/one', 'damaged.json', 'one'),
      documentOf('removed/one', 'removed.json', 'one'),
    ];
    await expect(
      standingKeys(
        documents,
        { 'list.json': '[{"id":"kept"}]', 'broken.json': '[' },
        ['list.json', 'broken.json', 'damaged.json'],
      ),
    ).resolves.toEqual(['list/kept', 'broken/one', 'damaged/one']);
  });
});

/** An app over a real clone, whose bundle can be built again from a new list of documents. */
async function rigOf() {
  const root = await makeTestRoot();
  roots.push(root);
  const { repo, state, config } = await saveRepoIn(root);
  const bundleDir = await bundleFolder();
  const app = createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(directoryBundleSource(bundleDir)),
    workingCopy: state.siteFolder,
    repo,
    save: {
      config,
      preview: previewSays(),
      guard: createDeleteGuard(),
      gate: { saveStop: () => undefined, clearFailed: () => undefined },
    },
  });
  const send = async (method: string, path: string, body: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  };
  const fixture = async (name: string) =>
    JSON.parse(await readFile(join(FIXTURE_BUNDLE, name), 'utf8'));
  return {
    siteFolder: state.siteFolder,
    /** Saves one change, and returns the new revision of the document. */
    async save(
      document: string,
      baseRevision: string | null,
      change: { data: unknown } | { deleted: true },
    ): Promise<string> {
      const answer = await send('PUT', '/api/changes', {
        changes: [{ document, baseRevision, ...change }],
      });
      expect(answer).not.toHaveProperty('error');
      return answer.revisions[document];
    },
    async undo(document: string, revision: string): Promise<void> {
      const answer = await send('POST', '/api/changes/undo', {
        documents: [{ document, revision }],
      });
      expect(answer).not.toHaveProperty('error');
    },
    /** A new bundle that holds the fixture's documents and `added`. */
    async rebuild(added: object): Promise<void> {
      await writeFile(
        join(bundleDir, 'documents.json'),
        JSON.stringify([...(await fixture('documents.json')), added]),
      );
      await writeFile(
        join(bundleDir, 'bundle.json'),
        JSON.stringify({
          ...(await fixture('bundle.json')),
          bundleId: 'rebuilt',
        }),
      );
    },
    async publish(): Promise<void> {
      await repo.locked('test', async (tx) => {
        const commit = await tx.squash('Publish', {
          name: 'Ada Lovelace',
          email: 'ada@example.test',
        });
        if (commit === null) throw new Error('nothing to publish');
        expect(await tx.push(commit)).toEqual({ ok: true });
        await tx.resetWork(commit);
      });
    },
    async row(key: string) {
      const collection = key.slice(0, key.indexOf('/'));
      const res = await app.request(`/api/documents?collection=${collection}`);
      const { documents } = await res.json();
      return documents.find((found: { key: string }) => found.key === key);
    },
    async document(key: string) {
      const res = await app.request(`/api/documents?key=${key}`);
      return { status: res.status, body: await res.json() };
    },
  };
}

const PAGE = {
  key: 'blog/new-page',
  built: { file: 'src/content/blog/new-page.md', format: 'md' },
  data: { data: { title: 'New page' }, body: 'Text\n' },
};
const ENTRY = {
  key: 'testimonials/t-new',
  built: {
    file: 'src/content/testimonials.json',
    format: 'json',
    entryKey: 't-new',
  },
  data: { name: 'New person' },
};

describe('a document that a build holds and that was removed', () => {
  it.each([
    { what: 'page', way: 'undo', ...PAGE },
    { what: 'page', way: 'delete', ...PAGE },
    { what: 'entry', way: 'undo', ...ENTRY },
    { what: 'entry', way: 'delete', ...ENTRY },
  ])(
    'is gone after its $way, and the $what can be made again and published',
    async ({ way, key, built, data }) => {
      const rig = await rigOf();
      const revision = await rig.save(key, null, { data });
      await rig.rebuild({ key, ...built, buildTime: false, revision });
      expect(await rig.row(key)).toMatchObject({ key, revision });

      if (way === 'undo') await rig.undo(key, revision);
      else await rig.save(key, revision, { deleted: true });
      expect(await rig.row(key)).toBeUndefined();
      expect(await rig.document(key)).toEqual({
        status: 404,
        body: {
          error: 'unknown-document',
          message: `The bundle has no document "${key}".`,
        },
      });

      const again = await rig.save(key, null, { data });
      expect(await rig.row(key)).toMatchObject({ key, revision: again });
      await rig.publish();
      expect(await rig.row(key)).toMatchObject({ key, revision: again });
      expect((await rig.document(key)).status).toBe(200);
    },
  );

  it('shows a page made again in a file of another name than the removed one', async () => {
    const rig = await rigOf();
    await rig.rebuild({
      key: PAGE.key,
      file: 'src/content/blog/new-page.mdx',
      format: 'mdx',
      buildTime: false,
      revision: '0000000000000000',
    });
    const revision = await rig.save(PAGE.key, null, { data: PAGE.data });
    const made = { key: PAGE.key, file: PAGE.built.file, revision };
    expect(await rig.row(PAGE.key)).toMatchObject(made);
    expect((await rig.document(PAGE.key)).body).toMatchObject(made);
  });

  it('keeps the row, with an error, of a file that the commit holds and the disk lacks', async () => {
    const rig = await rigOf();
    await rm(join(rig.siteFolder, 'src/content/blog/blog-1.md'));
    expect(await rig.row('blog/blog-1')).toMatchObject({
      revision: null,
      error: true,
    });
    expect((await rig.document('blog/blog-1')).body.error).toBe(
      'document-missing',
    );
  });
});
