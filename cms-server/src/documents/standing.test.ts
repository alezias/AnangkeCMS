import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { revisionOf } from 'preview-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { git, makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { saveRepoIn, silentLog } from '../../test/helpers/repo.ts';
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
import { overlayOf } from './overlay.ts';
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
  it('does not ask git when every file and entry is on the disk', async () => {
    const siteFolder = await tempWorkingCopy({
      'page.json': '{}',
      'list.json': '[{"id":"kept"}]',
    });
    const committedFiles = vi.fn(async () => new Set<string>());
    const documents = [
      documentOf('pages/page', 'page.json'),
      documentOf('list/kept', 'list.json', 'kept'),
      documentOf('pages/nofile', undefined),
    ];
    await expect(
      standingDocuments(documents, {
        repo: { ...emptyChangeset(), committedFiles },
        siteFolder,
      }),
    ).resolves.toEqual(documents);
    expect(committedFiles).not.toHaveBeenCalled();
  });

  it('keeps the order and leaves out the removed ones of many documents', async () => {
    const names = Array.from({ length: 30 }, (_, at) => `page-${at}`);
    const kept = names.filter((_, at) => at % 7 !== 0);
    await expect(
      standingKeys(
        names.map((name) => documentOf(`pages/${name}`, `${name}.json`)),
        Object.fromEntries(kept.map((name) => [`${name}.json`, '{}'])),
        [],
      ),
    ).resolves.toEqual(kept.map((name) => `pages/${name}`));
  });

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
async function rigOf(seed: Record<string, string> = {}) {
  const root = await makeTestRoot();
  roots.push(root);
  const { repo, state, config } = await saveRepoIn(root, seed);
  const { siteFolder, repoDir } = state;
  const bundleDir = await bundleFolder();
  const bundles = createBundleStore(directoryBundleSource(bundleDir));
  const app = createTestApp({
    ...fakeAppDeps(),
    bundle: bundles,
    workingCopy: siteFolder,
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
  let builds = 0;
  let builtFrom: string | undefined;
  const head = async () => (await git(repoDir, ['rev-parse', 'HEAD'])).trim();
  const change = (
    document: string,
    baseRevision: string | null,
    what: { data: unknown } | { deleted: true },
  ) =>
    send('PUT', '/api/changes', {
      changes: [{ document, baseRevision, ...what }],
    });
  const rebuild = async (...added: object[]): Promise<void> => {
    builds += 1;
    await writeFile(
      join(bundleDir, 'documents.json'),
      JSON.stringify([...(await fixture('documents.json')), ...added]),
    );
    await writeFile(
      join(bundleDir, 'bundle.json'),
      JSON.stringify({
        ...(await fixture('bundle.json')),
        ...(builtFrom === undefined ? {} : { siteCommit: builtFrom }),
        bundleId: `rebuilt-${builds}`,
      }),
    );
  };
  return {
    siteFolder,
    /** The answer of a save of one change. */
    change,
    /** Saves one change, and returns the new revision of the document. */
    async save(
      document: string,
      baseRevision: string | null,
      what: { data: unknown } | { deleted: true },
    ): Promise<string> {
      const answer = await change(document, baseRevision, what);
      expect(answer).not.toHaveProperty('error');
      return answer.revisions[document];
    },
    /** The answer of an undo of one document. */
    undoAnswer: (document: string, revision: string) =>
      send('POST', '/api/changes/undo', {
        documents: [{ document, revision }],
      }),
    async undo(document: string, revision: string): Promise<void> {
      expect(await this.undoAnswer(document, revision)).not.toHaveProperty(
        'error',
      );
    },
    /** Lists `collection` as read-only, from the next build on. */
    async readOnly(collection: string): Promise<void> {
      const schema = await fixture('schema.json');
      schema[collection].readOnly = true;
      await writeFile(join(bundleDir, 'schema.json'), JSON.stringify(schema));
    },
    /** A new bundle that holds the fixture's documents and `added`. Git does not have its commit. */
    rebuild,
    /** The same, built from the commit that cms/work has now. */
    async buildHere(...added: object[]): Promise<void> {
      builtFrom = await head();
      await rebuild(...added);
    },
    /** The check of the saved deletes after a sync, with no index from before it. */
    async recheck() {
      const bundle = await bundles.current();
      if (bundle === null) throw new Error('no bundle');
      return createDeleteGuard().recheck({
        bundle,
        repo: await repo.changesetReader(),
        siteFolder,
        config,
        log: silentLog(),
      });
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
    /** Takes in a commit that someone else pushed: the saves are re-applied on it. */
    async sync(file = 'upstream.txt', text = 'from upstream\n') {
      const other = join(root, 'other');
      await git(root, ['clone', config.remote, other]);
      await writeFile(join(other, file), text);
      await git(other, ['add', '--all']);
      await git(other, ['commit', '--message', 'upstream']);
      await git(other, ['push', 'origin', 'HEAD:main']);
      const fetched = await repo.locked('sync', (tx) => tx.fetch(bundles));
      if (!fetched.ok) throw new Error(fetched.syncError.message);
      await repo.locked('reapply', (tx) =>
        tx.reapply(fetched.upstream, bundles),
      );
    },
    /** The documents of the preview's overlay. */
    async overlay() {
      const bundle = await bundles.current();
      if (bundle === null) throw new Error('no bundle');
      const { documents } = await overlayOf({
        bundle,
        repo,
        siteFolder,
        media: {
          stagingDir: join(root, 'staging'),
          mediaFile: join(root, 'media.json'),
          cmsOrigin: 'http://cms.localhost:4400',
        },
        mediaFolder: config.media.folder,
        log: silentLog(),
      });
      return documents;
    },
    /** The documents of GET /api/changes. */
    async changes() {
      const res = await app.request('/api/changes');
      return (await res.json()).documents;
    },
    head,
    text: (file: string) => readFile(join(siteFolder, file), 'utf8'),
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
  other: { data: { title: 'Other page' }, body: 'Other\n' },
};
const ENTRY = {
  key: 'testimonials/t-new',
  built: {
    file: 'src/content/testimonials.json',
    format: 'json',
    entryKey: 't-new',
  },
  data: { name: 'New person' },
  other: { name: 'Other person' },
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

describe('a published document that no build holds yet', () => {
  it.each([
    { what: 'page', ...PAGE },
    { what: 'entry', ...ENTRY },
  ])(
    'keeps the $what in the list, the form and the preview, and it can be saved, undone and deleted',
    async ({ key, data, other }) => {
      const rig = await rigOf();
      await rig.buildHere();
      const published = await rig.save(key, null, { data });
      await rig.publish();

      // The build runs or has failed: the bundle is still the one from before.
      const isThere = async (revision: string, value: object) => {
        expect(await rig.row(key)).toMatchObject({ key, revision });
        expect(await rig.document(key)).toMatchObject({
          status: 200,
          body: { key, revision, value },
        });
        const overlay = await rig.overlay();
        expect(Object.keys(overlay)).toEqual([key]);
        // An entry of a shared file has its id too.
        expect(overlay[key]).toMatchObject(value);
      };
      await isThere(published, data);
      expect(await rig.changes()).toEqual([]);
      // Its key is taken.
      expect(await rig.change(key, null, { data: other })).toMatchObject({
        error: 'conflict',
        documents: [{ key, revision: published }],
      });

      const edited = await rig.save(key, published, { data: other });
      await isThere(edited, other);
      expect(await rig.changes()).toMatchObject([
        { key, status: 'modified', baseRevision: published, revision: edited },
      ]);
      await rig.undo(key, edited);
      await isThere(published, data);
      expect(await rig.changes()).toEqual([]);

      await rig.save(key, published, { deleted: true });
      const isGone = async () => {
        expect(await rig.row(key)).toBeUndefined();
        expect((await rig.document(key)).status).toBe(404);
        expect(await rig.overlay()).toEqual({});
      };
      await isGone();
      expect(await rig.changes()).toMatchObject([{ key, status: 'deleted' }]);
      await rig.publish();
      await isGone();
      expect(await rig.changes()).toEqual([]);
    },
  );

  const UPSTREAM = {
    key: 'blog/from-upstream',
    file: 'site/src/content/blog/from-upstream.md',
    text: '---\ntitle: From upstream\nauthor: new-author\n---\nText\n',
  };
  const AUTHOR = 'authors/new-author';
  const NAMED = {
    error: 'referenced-by',
    document: AUTHOR,
    referrers: [UPSTREAM.key],
  };

  it('shows a page that upstream added, which is no change of the editor', async () => {
    const rig = await rigOf();
    await rig.buildHere();
    await rig.sync(UPSTREAM.file, UPSTREAM.text);
    expect(await rig.row(UPSTREAM.key)).toMatchObject({
      title: 'From upstream',
      revision: revisionOf(UPSTREAM.text),
    });
    expect(Object.keys(await rig.overlay())).toEqual([UPSTREAM.key]);
    expect(await rig.changes()).toEqual([]);
  });

  it('keeps a page that upstream added to a read-only collection read-only', async () => {
    const rig = await rigOf();
    await rig.readOnly('blog');
    await rig.buildHere();
    await rig.sync(UPSTREAM.file, UPSTREAM.text);
    const revision = revisionOf(UPSTREAM.text);
    expect(await rig.row(UPSTREAM.key)).toMatchObject({ editable: false });
    expect(await rig.document(UPSTREAM.key)).toMatchObject({
      body: { editable: false },
    });
    expect(
      await rig.change(UPSTREAM.key, revision, { deleted: true }),
    ).toMatchObject({ error: 'read-only' });
    expect(await rig.changes()).toEqual([]);
  });

  it('refuses a delete of a document that such a page names, at the save and after a sync', async () => {
    const before = await rigOf();
    await before.buildHere();
    const revision = await before.save(AUTHOR, null, { data: { name: 'New' } });
    await before.publish();
    await before.sync(UPSTREAM.file, UPSTREAM.text);
    expect(
      await before.change(AUTHOR, revision, { deleted: true }),
    ).toMatchObject(NAMED);

    const after = await rigOf();
    await after.buildHere();
    const made = await after.save(AUTHOR, null, { data: { name: 'New' } });
    await after.publish();
    await after.save(AUTHOR, made, { deleted: true });
    await after.sync(UPSTREAM.file, UPSTREAM.text);
    expect(await after.recheck()).toMatchObject({ body: NAMED });
  });

  it('refuses the undo of a new document that such a page names', async () => {
    const rig = await rigOf();
    await rig.buildHere();
    const revision = await rig.save(AUTHOR, null, { data: { name: 'New' } });
    await rig.sync(UPSTREAM.file, UPSTREAM.text);
    expect(await rig.undoAnswer(AUTHOR, revision)).toMatchObject(NAMED);
  });
});

const OLD = 'src/content/blog/old.mdx';
const OLD_TEXT = '---\ntitle: Old\n---\nText\n';
const OLD_PAGE = {
  key: 'blog/old',
  file: OLD,
  format: 'mdx',
  buildTime: false,
  revision: revisionOf(OLD_TEXT),
};
const SLUGGED = 'src/content/blog/slugged.md';
const SLUGGED_TEXT = '---\ntitle: Slugged\nslug: other-name\n---\nText\n';
const SLUGGED_PAGE = {
  key: 'blog/other-name',
  file: SLUGGED,
  format: 'md',
  buildTime: false,
  revision: revisionOf(SLUGGED_TEXT),
};

describe('a document made again at the key of a removed one', () => {
  it.each(
    [
      { what: 'page', ...PAGE },
      { what: 'entry', ...ENTRY },
    ].flatMap((kind) =>
      [true, false].flatMap((same) =>
        [true, false].map((between) => ({ ...kind, same, between })),
      ),
    ),
  )(
    'saves a published $what again (same text: $same, a build after the delete: $between)',
    async ({ key, built, data, other, same, between }) => {
      const rig = await rigOf();
      const first = await rig.change(key, null, { data });
      expect(first).toMatchObject({ rebuild: false });
      const published: string = first.revisions[key];
      await rig.publish();
      const held = {
        key,
        ...built,
        buildTime: false,
        revision: published,
      };
      await rig.rebuild(held);
      await rig.save(key, published, { deleted: true });
      if (between) await rig.rebuild();

      const answer = await rig.change(key, null, {
        data: same ? data : other,
      });
      // Only a bundle that lacks the key needs a build: with the published text nothing is left to publish.
      expect(answer).toMatchObject({ rebuild: between });
      const again: string = answer.revisions[key];
      expect(again === published).toBe(same);
      // With the published text nothing differs, so a build that lacks the key lists it again only with the next one.
      if (same && between) await rig.rebuild(held);
      expect(await rig.row(key)).toMatchObject({
        file: built.file,
        revision: again,
      });
    },
  );

  it('is one modified document in the changes, and Undo brings the published text back', async () => {
    const rig = await rigOf();
    const { key, built, data, other } = PAGE;
    const published = await rig.save(key, null, { data });
    await rig.publish();
    const text = await rig.text(built.file);
    await rig.rebuild({
      key,
      ...built,
      buildTime: false,
      revision: published,
    });
    await rig.save(key, published, { deleted: true });
    const again = await rig.save(key, null, { data: other });

    const changed = (await rig.changes()).filter(
      (document: { key: string }) => document.key === key,
    );
    expect(changed).toMatchObject([{ status: 'modified', revision: again }]);
    expect((await rig.row(key)).revision).toBe(again);

    await rig.undo(key, again);
    expect(await rig.text(built.file)).toBe(text);
    expect(await rig.changes()).toEqual([]);
  });

  it.each([true, false])(
    'goes back to the .mdx file the page had, where a new page is .md (a build after the delete: %s)',
    async (built) => {
      const rig = await rigOf({ [OLD]: OLD_TEXT });
      await rig.rebuild(OLD_PAGE);
      await rig.save(OLD_PAGE.key, OLD_PAGE.revision, { deleted: true });
      if (built) await rig.rebuild();

      const data = { data: { title: 'Again' }, body: 'Again\n' };
      const revision = await rig.save(OLD_PAGE.key, null, { data });
      const row = { file: OLD, format: 'mdx', revision };
      expect(await rig.row(OLD_PAGE.key)).toMatchObject(row);
      expect(await rig.overlay()).toEqual({ [OLD_PAGE.key]: data });
      await expect(rig.text('src/content/blog/old.md')).rejects.toThrow(
        'ENOENT',
      );

      await rig.sync();
      expect(await rig.row(OLD_PAGE.key)).toMatchObject(row);
      expect(revisionOf(await rig.text(OLD))).toBe(revision);
    },
  );

  it('goes back to the file of a removed page that no save wrote', async () => {
    const rig = await rigOf();
    const file = 'src/content/blog/new-page.mdx';
    await rig.rebuild({
      key: PAGE.key,
      file,
      format: 'mdx',
      buildTime: false,
      revision: '0000000000000000',
    });
    const revision = await rig.save(PAGE.key, null, { data: PAGE.data });
    expect(await rig.row(PAGE.key)).toMatchObject({ file, revision });
    await expect(rig.text(PAGE.built.file)).rejects.toThrow('ENOENT');
  });

  it.each([true, false])(
    'is refused, with nothing written, when the old file name does not give the key (a build after the delete: %s)',
    async (built) => {
      const rig = await rigOf({ [SLUGGED]: SLUGGED_TEXT });
      await rig.rebuild(SLUGGED_PAGE);
      const { key, revision } = SLUGGED_PAGE;
      await rig.save(key, revision, { deleted: true });
      if (built) await rig.rebuild();
      const head = await rig.head();

      const data = { data: { title: 'Again' }, body: '' };
      expect(await rig.change(key, null, { data })).toMatchObject({
        error: 'pattern-mismatch',
      });
      expect(await rig.head()).toBe(head);
      await expect(rig.text(SLUGGED)).rejects.toThrow('ENOENT');
      await expect(rig.text('src/content/blog/other-name.md')).rejects.toThrow(
        'ENOENT',
      );
    },
  );
});
