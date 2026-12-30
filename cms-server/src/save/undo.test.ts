// The undo of saved changes against a real clone. The saves are made by the save route (or, for a change no save can
// make, by a commit on cms/work), and every case compares the files with their published bytes.
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { apiError, changesAnswerSchema, type UndoRequest } from 'cms-contract';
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
import { previewSays } from '../../test/helpers/save-context.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import type { Repo, RepoTx } from '../git/ops.ts';
import { createDeleteGuard } from './delete-guard.ts';
import { undoChanges } from './undo.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ANA = 'src/content/authors/ana-torres.json';
const KOFI = 'src/content/authors/kofi-mensah.json';
const LEE = 'src/content/authors/lee.json';
const BLOG_1 = 'src/content/blog/blog-1.md';
const BLOG_2 = 'src/content/blog/blog-2.md';
const BLOG_3 = 'src/content/blog/blog-3.md';
const BLOG_5 = 'src/content/blog/blog-5.md';
const TESTIMONIALS = 'src/content/testimonials.json';
const IMAGE = 'src/assets/uploads/photo-0a1b2c3d.png';
const OTHER_IMAGE = 'src/assets/uploads/other-9f8e7d6c.png';

const ANA_KEY = 'authors/ana-torres';
const KOFI_KEY = 'authors/kofi-mensah';

const ADA = { name: 'Ada Lovelace', email: 'ada@example.test' };

const roots: string[] = [];
afterEach(async () => {
  await removeBundleFolders();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

interface Options {
  /** Files that are in the published version beside the fixture's. */
  readonly seed?: Record<string, string>;
  /** Files of the bundle that replace the fixture's. */
  readonly bundle?: Record<string, string>;
}

async function rigOf(options: Options = {}) {
  const root = await makeTestRoot();
  roots.push(root);
  const { repo, state, config } = await saveRepoIn(root, options.seed);
  const { siteFolder, repoDir } = state;
  const source = directoryBundleSource(await bundleFolder(options.bundle));
  const guard = createDeleteGuard();
  const gate = { saveStop: () => undefined, clearFailed: () => undefined };
  const onRebuild = vi.fn();
  const onCommit = vi.fn();
  const app = createTestApp({
    ...fakeAppDeps(),
    media: {
      stagingDir: join(root, 'staging'),
      mediaFile: join(root, 'media.json'),
      cmsOrigin: 'http://cms.localhost:4400',
    },
    bundle: createBundleStore(source),
    workingCopy: siteFolder,
    repo,
    save: { config, preview: previewSays(), guard, gate },
  });
  const input = {
    author: ADA,
    bundles: createBundleStore(source),
    siteFolder,
    config,
    log: silentLog(),
    guard,
    gate,
    onRebuild,
    onCommit,
  };
  const bytes = (path: string) => readFile(join(siteFolder, path));
  const text = (path: string) => readFile(join(siteFolder, path), 'utf8');
  return {
    repo,
    repoDir,
    siteFolder,
    input,
    onRebuild,
    onCommit,
    bytes,
    text,
    revision: async (path: string) => revisionOf(await text(path)),
    json: async (path: string) => JSON.parse(await text(path)),
    /** Saves through the route, and returns the new revision of each saved document. */
    async save(changes: unknown[]): Promise<Record<string, string>> {
      const res = await app.request('/api/changes', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ changes }),
      });
      const answer = await res.json();
      expect(answer).toHaveProperty('revisions');
      return answer.revisions;
    },
    /** Commits files on cms/work as they are (`null` removes one), for what a save cannot write. */
    async commit(
      files: Record<string, string | null>,
      message = 'CMS: save',
    ): Promise<void> {
      for (const [path, content] of Object.entries(files)) {
        const target = join(siteFolder, path);
        await mkdir(dirname(target), { recursive: true });
        if (content === null) await rm(target);
        else await writeFile(target, content);
      }
      await git(repoDir, ['add', '--all']);
      await git(repoDir, ['commit', '--message', message]);
    },
    undo(request: UndoRequest) {
      return undoChanges({ ...input, request }, repo);
    },
    head: async () => (await git(repoDir, ['rev-parse', 'HEAD'])).trim(),
    /** The paths where cms/work differs from the published version. Empty: the same bytes everywhere. */
    async saved(): Promise<string[]> {
      const listed = await git(repoDir, [
        'diff',
        '--name-status',
        '--no-renames',
        'origin/main',
        'HEAD',
      ]);
      return listed.split('\n').filter((line) => line !== '');
    },
    status: () =>
      git(repoDir, ['status', '--porcelain', '--untracked-files=all']),
    /** The changed documents, as GET /api/changes answers them. */
    async read() {
      const res = await app.request('/api/changes');
      return changesAnswerSchema.parse(await res.json()).documents;
    },
  };
}

type Rig = Awaited<ReturnType<typeof rigOf>>;

const named = (
  ...documents: [document: string, revision: string | null | undefined][]
): UndoRequest => ({
  documents: documents.map(([document, revision]) => ({
    document,
    revision: revision ?? null,
  })),
});

// The revision of each changed document, as GET /api/changes gives them.
async function listed(rig: Rig): Promise<Map<string, string | null>> {
  return new Map(
    (await rig.read()).map(({ key, revision }) => [key, revision]),
  );
}

const exists = (rig: Rig, path: string) =>
  access(join(rig.siteFolder, path)).then(
    () => true,
    () => false,
  );

// An update of one of the fixture's authors, with a new name.
async function rename(rig: Rig, path: string, key: string, name: string) {
  return {
    document: key,
    baseRevision: await rig.revision(path),
    data: { ...(await rig.json(path)), name },
  };
}

// An update of a post with another author and a new body.
async function postBy(rig: Rig, path: string, key: string, author?: string) {
  return {
    document: key,
    baseRevision: await rig.revision(path),
    data: {
      data: { title: 'Changed', ...(author === undefined ? {} : { author }) },
      body: 'Changed body\n',
    },
  };
}

describe('undoChanges', () => {
  it('puts a modified, a created and a deleted document back to the published bytes, in one new commit by the author', async () => {
    const rig = await rigOf();
    const ana = await rig.bytes(ANA);
    const blog2 = await rig.bytes(BLOG_2);
    const blog5 = await rig.bytes(BLOG_5);
    const revisions = await rig.save([
      await rename(rig, ANA, ANA_KEY, 'Ana T.'),
      await postBy(rig, BLOG_2, 'blog/blog-2'),
      { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      {
        document: 'blog/blog-5',
        baseRevision: await rig.revision(BLOG_5),
        deleted: true,
      },
    ]);
    const before = await rig.head();

    const answer = await rig.undo(
      named(
        [ANA_KEY, revisions[ANA_KEY]],
        ['blog/blog-2', revisions['blog/blog-2']],
        ['authors/lee', revisions['authors/lee']],
        ['blog/blog-5', null],
      ),
    );

    expect(answer).toStrictEqual({ status: 200, body: { rebuild: false } });
    expect(await rig.bytes(ANA)).toStrictEqual(ana);
    expect(await rig.bytes(BLOG_2)).toStrictEqual(blog2);
    expect(await rig.bytes(BLOG_5)).toStrictEqual(blog5);
    expect(await exists(rig, LEE)).toBe(false);
    expect(await rig.saved()).toStrictEqual([]);
    expect(await rig.status()).toBe('');
    expect(
      await git(rig.repoDir, ['log', '-1', '--format=%an <%ae>%n%P%n%B']),
    ).toBe(
      `Ada Lovelace <ada@example.test>\n${before}\nCMS undo: 4 document(s)\n\nundone authors/ana-torres\nundone authors/lee\nundone blog/blog-2\nundone blog/blog-5\n\n`,
    );
    expect(rig.onCommit).toHaveBeenCalledTimes(1);
    expect(rig.onRebuild).not.toHaveBeenCalled();
  });

  it('accepts the revisions of the list unchanged, for a modified, a created, a deleted, a shared and an unreadable document', async () => {
    const rig = await rigOf();
    const [, marco] = await rig.json(TESTIMONIALS);
    await rig.save([
      await rename(rig, ANA, ANA_KEY, 'Ana T.'),
      { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      {
        document: 'blog/blog-5',
        baseRevision: await rig.revision(BLOG_5),
        deleted: true,
      },
    ]);
    await rig.commit({
      [TESTIMONIALS]: `${JSON.stringify([{ ...marco, name: 'Tom B.' }], null, 2)}\n`,
      [KOFI]: '{ broken',
    });
    const listedDocuments = await rig.read();
    expect(listedDocuments.map(({ key }) => key)).toStrictEqual(
      expect.arrayContaining([
        ANA_KEY,
        'authors/lee',
        'blog/blog-5',
        'testimonials/t-marco',
        KOFI_KEY,
      ]),
    );
    expect(
      listedDocuments.find(({ key }) => key === 'blog/blog-5'),
    ).toMatchObject({
      revision: null,
    });

    const answer = await rig.undo({
      documents: listedDocuments.map(({ key, revision }) => ({
        document: key,
        revision,
      })),
    });

    expect(answer).toStrictEqual({ status: 200, body: { rebuild: false } });
    expect(await rig.saved()).toStrictEqual([]);
  });

  it('leaves the saved changes of the documents that are not named', async () => {
    const rig = await rigOf();
    const ana = await rig.bytes(ANA);
    const revisions = await rig.save([
      await rename(rig, ANA, ANA_KEY, 'Ana T.'),
      await rename(rig, KOFI, KOFI_KEY, 'Kofi M.'),
    ]);
    const kofi = await rig.bytes(KOFI);

    const answer = await rig.undo(named([ANA_KEY, revisions[ANA_KEY]]));

    expect(answer.status).toBe(200);
    expect(await rig.bytes(ANA)).toStrictEqual(ana);
    expect(await rig.bytes(KOFI)).toStrictEqual(kofi);
    expect(await rig.saved()).toStrictEqual([`M\tsite/${KOFI}`]);
  });

  // The published bytes: CRLF line endings, a tab, extra spaces, and no `name`, which the schema asks for.
  it('brings back CRLF line endings and formatting, and a value the schema refuses', async () => {
    const published = '{\r\n\t"role":   "Design Lead"\r\n}\r\n';
    const rig = await rigOf({ seed: { [ANA]: published } });
    const revisions = await rig.save([
      await rename(rig, ANA, ANA_KEY, 'Ana T.'),
    ]);

    const answer = await rig.undo(named([ANA_KEY, revisions[ANA_KEY]]));

    expect(answer.status).toBe(200);
    expect(await rig.text(ANA)).toBe(published);
    expect(await rig.saved()).toStrictEqual([]);
  });

  describe('a shared file', () => {
    const entry = async (rig: Rig, id: string) =>
      (await rig.json(TESTIMONIALS)).find(
        (item: { id: string }) => item.id === id,
      );

    const update = async (
      rig: Rig,
      id: string,
      baseRevision: string,
      name: string,
    ) => ({
      document: `testimonials/${id}`,
      baseRevision,
      data: { ...(await entry(rig, id)), name },
    });

    // The revision of each entry comes from a first save of it.
    async function saveTwo(rig: Rig, ids: [string, string]) {
      const seeded = JSON.parse(
        await readFile(join(FIXTURE_BUNDLE, 'documents.json'), 'utf8'),
      ) as { key: string; revision: string }[];
      const revisionOfEntry = (id: string) =>
        seeded.find(({ key }) => key === `testimonials/${id}`)?.revision ?? '';
      const changes = [];
      for (const id of ids)
        changes.push(
          await update(rig, id, revisionOfEntry(id), `New name of ${id}`),
        );
      return rig.save(changes);
    }

    it('puts back one entry and keeps the saved change of another', async () => {
      const rig = await rigOf();
      const published = await rig.text(TESTIMONIALS);
      const revisions = await saveTwo(rig, ['t-ana', 't-marco']);

      const answer = await rig.undo(
        named(['testimonials/t-ana', revisions['testimonials/t-ana']]),
      );

      expect(answer.status).toBe(200);
      expect(await rig.text(TESTIMONIALS)).toBe(
        published.replace('Tom Becker', 'New name of t-marco'),
      );
      expect(await rig.status()).toBe('');
    });

    it('takes the bytes of the whole published file when no other entry is changed', async () => {
      const rig = await rigOf();
      const published = await rig.bytes(TESTIMONIALS);
      const revisions = await saveTwo(rig, ['t-ana', 't-marco']);

      await rig.undo(
        named(
          ['testimonials/t-ana', revisions['testimonials/t-ana']],
          ['testimonials/t-marco', revisions['testimonials/t-marco']],
        ),
      );

      expect(await rig.bytes(TESTIMONIALS)).toStrictEqual(published);
      expect(await rig.saved()).toStrictEqual([]);
    });

    it('keeps a created and a deleted entry that are not named, and removes and restores named ones', async () => {
      const rig = await rigOf();
      const published = await rig.bytes(TESTIMONIALS);
      const [ana, marco, , kofi] = await rig.json(TESTIMONIALS);
      const added = { id: 't-new', name: 'New', role: 'Role', quote: 'Quote' };
      // Lena is gone, Marco renamed and a new entry appended.
      await rig.commit({
        [TESTIMONIALS]: `${JSON.stringify([ana, { ...marco, name: 'Tom B.' }, kofi, added], null, 2)}\n`,
      });
      const first = await listed(rig);

      await rig.undo(
        named(['testimonials/t-marco', first.get('testimonials/t-marco')]),
      );

      const ids = async () =>
        (await rig.json(TESTIMONIALS)).map((item: { id: string }) => item.id);
      expect(await ids()).toStrictEqual([
        't-ana',
        't-marco',
        't-kofi',
        't-new',
      ]);
      expect((await entry(rig, 't-marco')).name).toBe('Tom Becker');

      const second = await listed(rig);
      await rig.undo(
        named(
          ['testimonials/t-new', second.get('testimonials/t-new')],
          ['testimonials/t-lena', null],
        ),
      );

      expect(await rig.bytes(TESTIMONIALS)).toStrictEqual(published);
    });

    it('cannot put back one entry of a broken file that holds other changes', async () => {
      const rig = await rigOf();
      await rig.commit({ [TESTIMONIALS]: '[ broken' });
      const revisions = await listed(rig);
      const head = await rig.head();

      const answer = await rig.undo(
        named(['testimonials/t-ana', revisions.get('testimonials/t-ana')]),
      );

      expect(answer).toStrictEqual(
        apiError('unreadable', {
          key: 'testimonials/t-ana',
          message: expect.stringContaining(
            'The file holds other saved changes and cannot be read',
          ),
          file: TESTIMONIALS,
        }),
      );
      expect(await rig.head()).toBe(head);
      expect(await rig.status()).toBe('');
    });
  });

  describe('a shared file that has no published copy', () => {
    const PATH = 'src/content/testimonials.json';
    const entry = (id: string) => ({ id, name: id, role: 'R', quote: 'Q' });
    // Four spaces of indentation, which a file written anew would not have.
    const fileOf = (...ids: string[]) =>
      `${JSON.stringify(ids.map(entry), null, 4)}\n`;
    const BOTH = fileOf('t-one', 't-two');

    // The published version has no shared file: a save adds it with two entries.
    async function addedFile() {
      const rig = await rigOf();
      await git(rig.repoDir, ['rm', '-q', `site/${PATH}`]);
      await git(rig.repoDir, ['commit', '-m', 'seed: no testimonials']);
      await git(rig.repoDir, ['push', '-q', 'origin', 'HEAD:main']);
      await git(rig.repoDir, ['fetch', '-q', 'origin']);
      await rig.commit({ [PATH]: BOTH });
      return { rig, revisions: await listed(rig) };
    }

    it('keeps the file with the other entry as it was, when one of two entries is undone', async () => {
      const { rig, revisions } = await addedFile();

      const answer = await rig.undo(
        named(['testimonials/t-one', revisions.get('testimonials/t-one')]),
      );

      expect(answer.status).toBe(200);
      expect(await rig.text(PATH)).toBe(fileOf('t-two'));
      expect(await rig.saved()).toStrictEqual([`A\tsite/${PATH}`]);
      expect(await rig.status()).toBe('');
    });

    it('writes nothing while the index is locked', async () => {
      const { rig, revisions } = await addedFile();
      const lock = join(rig.repoDir, '.git', 'index.lock');
      await writeFile(lock, '');

      const answer = await rig.undo(
        named(['testimonials/t-one', revisions.get('testimonials/t-one')]),
      );

      expect(answer).toStrictEqual(
        apiError('save-failed', {
          message: expect.stringContaining('Nothing was undone: '),
        }),
      );
      expect(await rig.text(PATH)).toBe(BOTH);
      await rm(lock);
      expect(await rig.status()).toBe('');
    });

    it('removes the file when both entries are undone', async () => {
      const { rig, revisions } = await addedFile();

      const answer = await rig.undo(named(...revisions));

      expect(answer.status).toBe(200);
      expect(await exists(rig, PATH)).toBe(false);
      expect(await rig.saved()).toStrictEqual([]);
      expect(await rig.status()).toBe('');
    });
  });

  describe('an added image', () => {
    const usingImage = async (rig: Rig, path: string, image = IMAGE) =>
      `${JSON.stringify({
        ...(await rig.json(path)),
        avatar: `../../assets/uploads/${image.split('/').at(-1)}`,
      })}\n`;

    it('goes with the one document that uses it', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: await usingImage(rig, ANA),
      });

      await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(await exists(rig, IMAGE)).toBe(false);
      expect(await rig.saved()).toStrictEqual([]);
      expect(await rig.status()).toBe('');
    });

    it('stays while another document uses it, and goes with the last one', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: await usingImage(rig, ANA),
        [KOFI]: await usingImage(rig, KOFI),
      });

      await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(await rig.saved()).toStrictEqual([
        `A\tsite/${IMAGE}`,
        `M\tsite/${KOFI}`,
      ]);

      await rig.undo(named([KOFI_KEY, await rig.revision(KOFI)]));

      expect(await rig.saved()).toStrictEqual([]);
    });

    it('may be gone from the clone already', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: await usingImage(rig, ANA),
      });
      await rm(join(rig.siteFolder, IMAGE));

      const answer = await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
      expect(await rig.status()).toBe('');
    });

    it('stays when no undone document uses it', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [OTHER_IMAGE]: 'other',
        [ANA]: await usingImage(rig, ANA),
      });

      await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(await rig.saved()).toStrictEqual([`A\tsite/${OTHER_IMAGE}`]);
    });
  });

  describe('a refusal writes nothing', () => {
    async function savedAna() {
      const rig = await rigOf();
      const revisions = await rig.save([
        await rename(rig, ANA, ANA_KEY, 'Ana T.'),
      ]);
      return { rig, revision: revisions[ANA_KEY] ?? '' };
    }

    async function unchanged(rig: Rig, head: string): Promise<void> {
      expect(await rig.head()).toBe(head);
      expect(await rig.status()).toBe('');
      expect(rig.onCommit).not.toHaveBeenCalled();
    }

    it('while a publish runs, with the answer of a save', async () => {
      const { rig, revision } = await savedAna();
      const head = await rig.head();
      const refusal = apiError('publish-in-progress', {
        message: 'A publish is running',
      });

      const answer = await undoChanges(
        {
          ...rig.input,
          gate: { saveStop: () => refusal, clearFailed: () => undefined },
          request: named([ANA_KEY, revision]),
        },
        rig.repo,
      );

      expect(answer).toStrictEqual(refusal);
      await unchanged(rig, head);
    });

    it('for a revision that is not current', async () => {
      const { rig, revision } = await savedAna();
      const head = await rig.head();

      const answer = await rig.undo(named([ANA_KEY, 'stale']));

      expect(answer).toStrictEqual(
        apiError('conflict', {
          documents: [{ key: ANA_KEY, revision, value: await rig.json(ANA) }],
        }),
      );
      await unchanged(rig, head);
    });

    it('for a document with no saved change, and for a key that names no document', async () => {
      const { rig } = await savedAna();
      const head = await rig.head();

      const answer = await rig.undo(
        named([KOFI_KEY, await rig.revision(KOFI)], ['../../outside', 'x']),
      );

      expect(answer).toStrictEqual(
        apiError('conflict', {
          documents: [
            {
              key: KOFI_KEY,
              revision: await rig.revision(KOFI),
              value: await rig.json(KOFI),
            },
            { key: '../../outside', revision: null },
          ],
        }),
      );
      await unchanged(rig, head);
    });

    it('for "all" with a list that leaves out a changed document', async () => {
      const { rig, revision } = await savedAna();
      const head = await rig.head();

      const answer = await rig.undo({ documents: [], all: true });

      expect(answer).toStrictEqual(
        apiError('conflict', {
          documents: [{ key: ANA_KEY, revision, value: await rig.json(ANA) }],
        }),
      );
      await unchanged(rig, head);
    });

    it('when a document that stays points at a created one, and undoes both when both are named', async () => {
      const rig = await rigOf();
      const lee = await rig.save([
        { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      ]);
      const post = await rig.save([
        await postBy(rig, BLOG_1, 'blog/blog-1', 'lee'),
      ]);
      const head = await rig.head();
      rig.onCommit.mockClear();

      const answer = await rig.undo(named(['authors/lee', lee['authors/lee']]));

      expect(answer).toStrictEqual(
        apiError('referenced-by', {
          document: 'authors/lee',
          referrers: ['blog/blog-1'],
        }),
      );
      await unchanged(rig, head);

      const both = await rig.undo(
        named(
          ['authors/lee', lee['authors/lee']],
          ['blog/blog-1', post['blog/blog-1']],
        ),
      );
      expect(both.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
    });

    it('when a published value points at a document that stays deleted', async () => {
      const rig = await rigOf();
      const revisions = await rig.save([
        await postBy(rig, BLOG_1, 'blog/blog-1'),
        await postBy(rig, BLOG_3, 'blog/blog-3'),
        {
          document: ANA_KEY,
          baseRevision: await rig.revision(ANA),
          deleted: true,
        },
      ]);
      const head = await rig.head();
      rig.onCommit.mockClear();

      const answer = await rig.undo(
        named(['blog/blog-1', revisions['blog/blog-1']]),
      );

      expect(answer).toStrictEqual(
        apiError('referenced-by', {
          document: ANA_KEY,
          referrers: ['blog/blog-1'],
        }),
      );
      await unchanged(rig, head);
    });

    // Undoing a created document removes its file, which must not happen before git can write.
    it('while the index is locked, with the created document still there', async () => {
      const rig = await rigOf();
      const revisions = await rig.save([
        { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      ]);
      const lee = await rig.bytes(LEE);
      const head = await rig.head();
      rig.onCommit.mockClear();
      const lock = join(rig.repoDir, '.git', 'index.lock');
      await writeFile(lock, '');

      const answer = await rig.undo(
        named(['authors/lee', revisions['authors/lee']]),
      );

      expect(answer).toStrictEqual(
        apiError('save-failed', {
          message: expect.stringContaining('Nothing was undone: '),
        }),
      );
      expect(await rig.bytes(LEE)).toStrictEqual(lee);
      await rm(lock);
      await unchanged(rig, head);
    });

    // A commit hook fails the last step, after the files, the kept entry and the image are written.
    it('when the commit fails, and leaves the working copy, the index and the branch as they were', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: `${JSON.stringify({
          ...(await rig.json(ANA)),
          avatar: '../../assets/uploads/photo-0a1b2c3d.png',
        })}\n`,
        [LEE]: '{ "name": "Lee" }\n',
        [BLOG_5]: null,
        [TESTIMONIALS]: (await rig.text(TESTIMONIALS))
          .replace('Priya Nair', 'Priya N.')
          .replace('Tom Becker', 'Tom B.'),
      });
      const revisions = await listed(rig);
      revisions.delete('testimonials/t-marco');
      const request = named(...revisions);
      const hooks = (
        await git(rig.repoDir, ['config', 'core.hooksPath'])
      ).trim();
      await writeFile(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', {
        mode: 0o755,
      });
      const head = await rig.head();
      const paths = [ANA, LEE, TESTIMONIALS, IMAGE];
      const before = await Promise.all(paths.map((path) => rig.bytes(path)));

      const answer = await rig.undo(request);

      expect(answer).toStrictEqual(
        apiError('save-failed', {
          message: expect.stringContaining('Nothing was undone: '),
        }),
      );
      await unchanged(rig, head);
      expect(
        await Promise.all(paths.map((path) => rig.bytes(path))),
      ).toStrictEqual(before);
      expect(await exists(rig, BLOG_5)).toBe(false);
    });
  });

  describe('"all"', () => {
    // The paths are more than the 32,767 characters of a Windows command line.
    it('puts back 700 files with long names, and after a failed commit leaves all of them', async () => {
      const paths = Array.from(
        { length: 700 },
        (_, index) =>
          `src/notes/a-note-with-a-name-long-enough-to-add-up-${1000 + index}.txt`,
      );
      const half = paths.slice(0, 350);
      const rig = await rigOf({
        seed: Object.fromEntries(half.map((path) => [path, 'seed\n'])),
      });
      await rig.commit(
        Object.fromEntries(paths.map((path) => [path, 'saved\n'])),
      );
      const hooks = (
        await git(rig.repoDir, ['config', 'core.hooksPath'])
      ).trim();
      const hook = join(hooks, 'pre-commit');
      await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const head = await rig.head();

      const failed = await rig.undo({ documents: [], all: true });

      expect(failed).toStrictEqual(
        apiError('save-failed', {
          message: expect.stringContaining('Nothing was undone: '),
        }),
      );
      expect(await rig.head()).toBe(head);
      expect(await rig.status()).toBe('');

      await rm(hook);
      const answer = await rig.undo({ documents: [], all: true });

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
      expect(await rig.status()).toBe('');
    });

    it('puts back every changed path, with a broken file and a file that is no document', async () => {
      const rig = await rigOf();
      await rig.commit({
        [ANA]: '{ broken',
        [TESTIMONIALS]: '[ broken',
        [OTHER_IMAGE]: 'other',
        'src/notes.txt': 'stray',
      });
      const revisions = await listed(rig);

      const answer = await rig.undo({ ...named(...revisions), all: true });

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
      expect(await rig.status()).toBe('');
      expect(await git(rig.repoDir, ['log', '-1', '--format=%s'])).toBe(
        'CMS undo: all saved changes\n',
      );
    });

    it('commits nothing when nothing is saved', async () => {
      const rig = await rigOf();
      const head = await rig.head();
      const invalidate = vi.spyOn(rig.input.guard, 'invalidate');

      const answer = await rig.undo({ documents: [], all: true });

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: false } });
      expect(await rig.head()).toBe(head);
      expect(rig.onCommit).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
    });
  });

  describe('the rebuild', () => {
    const records = async (
      change: (
        record: Record<string, unknown>,
      ) => Record<string, unknown> | null,
    ) =>
      JSON.stringify(
        (
          JSON.parse(
            await readFile(join(FIXTURE_BUNDLE, 'documents.json'), 'utf8'),
          ) as Record<string, unknown>[]
        ).flatMap((record) => change(record) ?? []),
      );

    it('is asked when a build-time value goes back', async () => {
      const rig = await rigOf({
        bundle: {
          'documents.json': await records((record) =>
            record.key === ANA_KEY
              ? { ...record, buildTime: true, buildTimeFields: ['name'] }
              : record,
          ),
        },
      });
      const revisions = await rig.save([
        await rename(rig, ANA, ANA_KEY, 'Ana T.'),
      ]);

      const answer = await rig.undo(named([ANA_KEY, revisions[ANA_KEY]]));

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: true } });
      expect(rig.onRebuild).toHaveBeenCalledTimes(1);
    });

    it('is asked when a deleted document comes back that the bundle does not hold', async () => {
      const rig = await rigOf({
        bundle: {
          'documents.json': await records((record) =>
            record.key === 'blog/blog-5' ? null : record,
          ),
        },
      });
      await rig.commit({
        [BLOG_5]: null,
        [KOFI]: '{ "name": "Kofi M.", "role": "Writer" }\n',
      });

      const answer = await rig.undo(
        named(['blog/blog-5', null], [KOFI_KEY, await rig.revision(KOFI)]),
      );

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: true } });
      expect(rig.onRebuild).toHaveBeenCalledTimes(1);
      expect(await rig.saved()).toStrictEqual([]);
    });

    it('is asked when a removed document has build-time fields, though none of its values differ', async () => {
      const added = {
        key: 'authors/lee',
        file: LEE,
        format: 'json',
        buildTime: true,
        buildTimeFields: ['role'],
        revision: 'unused',
      };
      const all = JSON.parse(await records((record) => record)) as unknown[];
      const rig = await rigOf({
        bundle: { 'documents.json': JSON.stringify([...all, added]) },
      });
      await rig.commit({ [LEE]: '{ "name": "Lee" }\n' });

      const answer = await rig.undo(
        named(['authors/lee', await rig.revision(LEE)]),
      );

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: true } });
    });

    it('needs no hook to take the rebuild and the commit', async () => {
      const rig = await rigOf();
      await rig.commit({ [BLOG_5]: null });
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const { onRebuild, onCommit, ...input } = rig.input;
      const bundle = await records((record) =>
        record.key === 'blog/blog-5' ? null : record,
      );

      const answer = await undoChanges(
        {
          ...input,
          log,
          bundles: createBundleStore(
            directoryBundleSource(
              await bundleFolder({ 'documents.json': bundle }),
            ),
          ),
          request: named(['blog/blog-5', null]),
        },
        rig.repo,
      );

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: true } });
      expect(log.error).not.toHaveBeenCalled();
    });
  });

  describe('a failure around the write', () => {
    // The rig's repo, with some steps of its transaction replaced.
    const withTx = (rig: Rig, steps: Partial<RepoTx>): Repo => ({
      ...rig.repo,
      locked: (holder, work) =>
        rig.repo.locked(holder, (tx) => work({ ...tx, ...steps })),
    });

    const spiedLog = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

    // A saved author with an added image, and two saved entries of a shared file.
    async function savedThree() {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: `${JSON.stringify({
          ...(await rig.json(ANA)),
          avatar: '../../assets/uploads/photo-0a1b2c3d.png',
        })}\n`,
        [TESTIMONIALS]: (await rig.text(TESTIMONIALS))
          .replace('Priya Nair', 'Priya N.')
          .replace('Tom Becker', 'Tom B.'),
      });
      const revisions = await listed(rig);
      const request = named(
        [ANA_KEY, revisions.get(ANA_KEY)],
        ['testimonials/t-marco', revisions.get('testimonials/t-marco')],
      );
      return { rig, request };
    }

    it('restores every path that it touched, and logs nothing when that works', async () => {
      const { rig, request } = await savedThree();
      const restore = vi.fn(async () => {});
      const log = spiedLog();

      const answer = await undoChanges(
        { ...rig.input, log, request },
        withTx(rig, {
          commitSave: () => Promise.reject(new Error('commit refused')),
          restore,
        }),
      );

      expect(answer).toStrictEqual(
        apiError('save-failed', {
          message: 'Nothing was undone: commit refused',
        }),
      );
      expect(restore.mock.calls).toStrictEqual([[[ANA, TESTIMONIALS, IMAGE]]]);
      expect(log.error).not.toHaveBeenCalled();
    });

    it('says and logs that the working copy could not be restored', async () => {
      const { rig, request } = await savedThree();
      const log = spiedLog();

      const answer = await undoChanges(
        { ...rig.input, log, request },
        withTx(rig, {
          commitSave: () => Promise.reject(new Error('commit refused')),
          // A rejection that is no Error is reported as its text.
          restore: () => Promise.reject('lock lost'),
        }),
      );

      expect(answer).toStrictEqual(
        apiError('save-failed', {
          message:
            'The undo failed: commit refused; the working copy could not be restored: lock lost',
        }),
      );
      expect(log.error.mock.calls).toStrictEqual([
        [
          'the working copy could not be restored after a failed undo',
          { reason: 'lock lost' },
        ],
      ]);
    });

    it('answers 200 and logs when a hook throws after the commit, with the reference index marked stale', async () => {
      const { rig, request } = await savedThree();
      const invalidate = vi.spyOn(rig.input.guard, 'invalidate');
      const log = spiedLog();
      const head = await rig.head();

      const answer = await undoChanges(
        {
          ...rig.input,
          log,
          onCommit: () => {
            throw new Error('no listener');
          },
          request,
        },
        rig.repo,
      );

      expect(answer).toStrictEqual({ status: 200, body: { rebuild: false } });
      expect(await rig.head()).not.toBe(head);
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(rig.onRebuild).not.toHaveBeenCalled();
      expect(log.error.mock.calls).toStrictEqual([
        ['an after-commit hook of the undo failed', { reason: 'no listener' }],
      ]);
    });
  });

  describe('which images go', () => {
    const NAME = 'photo-0a1b2c3d.png';
    const BROKEN = `[ broken ${NAME}`;
    const usingText = async (rig: Rig, path: string, role: string) =>
      `${JSON.stringify({ ...(await rig.json(path)), role })}\n`;

    it('keeps a changed image, a file outside the media folder and one in a folder with a longer name', async () => {
      const rig = await rigOf({ seed: { [IMAGE]: 'old' } });
      const sibling = 'src/assets/uploads-old/keep.png';
      await rig.commit({
        [IMAGE]: 'new',
        'src/notes.txt': 'stray',
        [sibling]: 'kept',
        [ANA]: await usingText(rig, ANA, `${NAME} notes.txt keep.png`),
      });

      await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(await rig.saved()).toStrictEqual([
        `A\tsite/${sibling}`,
        `M\tsite/${IMAGE}`,
        'A\tsite/src/notes.txt',
      ]);
    });

    it('takes an image that one of several undone documents uses, one of them deleted', async () => {
      const rig = await rigOf();
      await rig.commit({
        [IMAGE]: 'image',
        [ANA]: await usingText(rig, ANA, NAME),
        [KOFI]: await usingText(rig, KOFI, 'none'),
        [BLOG_5]: null,
      });

      const answer = await rig.undo(
        named(
          ['blog/blog-5', null],
          [KOFI_KEY, await rig.revision(KOFI)],
          [ANA_KEY, await rig.revision(ANA)],
        ),
      );

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
    });

    it('takes an added public image that an undone document names, and keeps any other public file', async () => {
      const rig = await rigOf();
      const image = 'public/images/photo-0a1b2c3d.png';
      const other = 'public/images/other-9f8e7d6c.png';
      const notes = 'public/notes.txt';
      await rig.commit({
        [image]: 'image',
        [other]: 'other',
        [notes]: 'notes',
        [ANA]: await usingText(rig, ANA, `/images/${NAME} notes.txt`),
      });

      await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));

      expect(await rig.saved()).toStrictEqual([
        `A\tsite/${other}`,
        `A\tsite/${notes}`,
      ]);
    });

    it('takes an image that an undone entry of a shared file names', async () => {
      const rig = await rigOf();
      const [ana, marco, , kofi] = await rig.json(TESTIMONIALS);
      await rig.commit({
        [IMAGE]: 'image',
        [TESTIMONIALS]: JSON.stringify([
          { ...ana, photo: `../assets/uploads/${NAME}` },
          { ...marco, name: 'Tom B.' },
          kofi,
        ]),
      });
      const revisions = await listed(rig);

      const answer = await rig.undo(
        named(
          ['testimonials/t-ana', revisions.get('testimonials/t-ana')],
          ['testimonials/t-lena', null],
        ),
      );

      expect(answer.status).toBe(200);
      expect(await exists(rig, IMAGE)).toBe(false);
    });

    it('takes an image that a broken shared file names, when all its entries are undone', async () => {
      const rig = await rigOf();
      await rig.commit({ [IMAGE]: 'image', [TESTIMONIALS]: BROKEN });

      const answer = await rig.undo(named(...(await listed(rig))));

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
    });
  });

  describe('the saved changes that stay', () => {
    const YAML = 'src/content/authors/ana-torres.yaml';
    const BODY = '---\ntitle: Changed\nauthor: ana-torres\n---\nChanged\n';

    it('refuse nothing when the author a post points at is only changed', async () => {
      const rig = await rigOf();
      await rig.commit({
        [ANA]: '{ "name": "Ana T.", "role": "Design Lead" }\n',
        [BLOG_1]: BODY,
      });

      const answer = await rig.undo(
        named(['blog/blog-1', await rig.revision(BLOG_1)]),
      );

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([`M\tsite/${ANA}`]);
    });

    it('refuse nothing when a deleted author comes back with the post that points at them', async () => {
      const rig = await rigOf();
      await rig.commit({ [ANA]: null, [BLOG_1]: BODY });

      const answer = await rig.undo(
        named([ANA_KEY, null], ['blog/blog-1', await rig.revision(BLOG_1)]),
      );

      expect(answer.status).toBe(200);
      expect(await rig.saved()).toStrictEqual([]);
    });

    // The author's file gave way to one of another name, so the document is both deleted and created.
    it('count a document whose file was replaced as neither deleted nor created', async () => {
      const rig = await rigOf();
      await rig.commit({ [ANA]: null, [YAML]: 'name: Ana\n', [BLOG_1]: BODY });

      const post = await rig.undo(
        named(['blog/blog-1', await rig.revision(BLOG_1)]),
      );
      expect(post.status).toBe(200);

      const author = await rig.undo(named([ANA_KEY, null]));

      expect(author.status).toBe(200);
      expect(await exists(rig, YAML)).toBe(false);
      expect(await rig.saved()).toStrictEqual([]);
    });

    it('leave a broken shared file alone when none of its documents is undone, and name the one that is', async () => {
      const rig = await rigOf();
      await rig.commit({
        [ANA]: '{ "name": "Ana T.", "role": "Design Lead" }\n',
        [TESTIMONIALS]: '[ broken',
      });
      const revisions = await listed(rig);

      const refused = await rig.undo(
        named(
          [ANA_KEY, revisions.get(ANA_KEY)],
          ['testimonials/t-ana', revisions.get('testimonials/t-ana')],
        ),
      );
      expect(refused).toStrictEqual(
        apiError('unreadable', {
          key: 'testimonials/t-ana',
          message: expect.stringContaining('can be undone together: '),
          file: TESTIMONIALS,
        }),
      );

      const answer = await rig.undo(named([ANA_KEY, revisions.get(ANA_KEY)]));

      expect(answer.status).toBe(200);
      expect(await rig.text(TESTIMONIALS)).toBe('[ broken');
    });

    it('stay in a shared file: changed, removed, and created in the order the file has them', async () => {
      const rig = await rigOf();
      const [ana, marco, , kofi] = await rig.json(TESTIMONIALS);
      const entry = (id: string) => ({ id, name: id, role: 'R', quote: 'Q' });
      await rig.commit({
        [TESTIMONIALS]: `${JSON.stringify(
          [
            { ...ana, name: 'Ana N.' },
            { ...marco, name: 'Tom B.' },
            kofi,
            entry('t-zed'),
            entry('t-abe'),
          ],
          null,
          2,
        )}\n`,
      });
      const revisions = await listed(rig);

      const answer = await rig.undo(
        named(['testimonials/t-ana', revisions.get('testimonials/t-ana')]),
      );

      expect(answer.status).toBe(200);
      expect(await rig.json(TESTIMONIALS)).toStrictEqual([
        ana,
        { ...marco, name: 'Tom B.' },
        kofi,
        entry('t-zed'),
        entry('t-abe'),
      ]);
    });

    it('stay removed when the whole shared file is gone and one entry comes back', async () => {
      const rig = await rigOf();
      const [ana] = await rig.json(TESTIMONIALS);
      await rig.commit({ [TESTIMONIALS]: null });

      const answer = await rig.undo(named(['testimonials/t-ana', null]));

      expect(answer.status).toBe(200);
      expect(await rig.json(TESTIMONIALS)).toStrictEqual([ana]);
    });

    it('keep their entry of a new shared file when an undone entry of another file has the same id', async () => {
      const rig = await rigOf();
      await git(rig.repoDir, ['rm', '-q', `site/${TESTIMONIALS}`]);
      await git(rig.repoDir, ['commit', '-m', 'seed: no testimonials']);
      await git(rig.repoDir, ['push', '-q', 'origin', 'HEAD:main']);
      await git(rig.repoDir, ['fetch', '-q', 'origin']);
      const entry = (id: string) => ({ id, name: id, role: 'R', quote: 'Q' });
      const stats = 'src/content/stats.yaml';
      await rig.commit({
        [TESTIMONIALS]: JSON.stringify(
          [entry('sites'), entry('t-two')],
          null,
          2,
        ),
        [stats]: (await rig.text(stats)).replace('"240+"', '"250+"'),
      });
      const revisions = await listed(rig);

      const answer = await rig.undo(
        named(
          ['testimonials/t-two', revisions.get('testimonials/t-two')],
          ['stats/sites', revisions.get('stats/sites')],
        ),
      );

      expect(answer.status).toBe(200);
      expect(await rig.json(TESTIMONIALS)).toStrictEqual([entry('sites')]);
    });
  });

  it('cancels every overwrite mark with "all", also one of a document that has no saved change', async () => {
    const rig = await rigOf();
    const upstream = (
      await git(rig.repoDir, ['rev-parse', 'origin/main'])
    ).trim();
    await rig.commit(
      { [ANA]: '{ "name": "Ana T.", "role": "Design Lead" }\n' },
      `CMS: sync\n\nCMS-Overwrote: ${ANA_KEY} ${upstream}\nCMS-Overwrote: ${KOFI_KEY} ${upstream}`,
    );

    const answer = await rig.undo({
      ...named(...(await listed(rig))),
      all: true,
    });

    expect(answer.status).toBe(200);
    expect([...(await rig.repo.overwrittenSince())]).toStrictEqual([]);
  });

  it('cancels the overwrite mark of an undone document, so a later save does not show it again', async () => {
    const rig = await rigOf();
    const upstream = (
      await git(rig.repoDir, ['rev-parse', 'origin/main'])
    ).trim();
    await rig.commit(
      {
        [ANA]: '{ "name": "Ana T.", "role": "Design Lead" }\n',
        [KOFI]: '{ "name": "Kofi M.", "role": "Writer" }\n',
      },
      `CMS: sync\n\nCMS-Overwrote: ${ANA_KEY} ${upstream}\nCMS-Overwrote: ${KOFI_KEY} ${upstream}`,
    );

    await rig.undo(named([ANA_KEY, await rig.revision(ANA)]));
    await rig.save([await rename(rig, ANA, ANA_KEY, 'Ana again')]);

    expect([...(await rig.repo.overwrittenSince())]).toStrictEqual([
      [KOFI_KEY, upstream],
    ]);
  });
});
