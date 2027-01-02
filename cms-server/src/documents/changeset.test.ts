import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type CollectionSchemaJson,
  revisionOf,
  revisionOfEntry,
} from 'preview-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cloneRemote,
  commitAndPush,
  git,
  makeTestRoot,
  removeTestRoot,
} from '../../test/helpers/git.ts';
import {
  AUTHOR,
  emptyChangeset,
  bundleOf as fakeBundleOf,
} from '../../test/helpers/save-context.ts';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import { parseConfig } from '../config/schema.ts';
import { GitError } from '../git/exec.ts';
import { openRepo, type Repo } from '../git/ops.ts';
import { ensureRepo } from '../git/repo.ts';
import type { ChangedPath } from '../git/sync.ts';
import type { Logger } from '../log.ts';
import {
  beforeOf,
  changesetOf,
  changesetWithTombstones,
  recordsBundleLacks,
} from './changeset.ts';
import { planWrite } from './plan-write.ts';

// Each test makes its own remote and clone, so one test takes a few git calls.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

// Site-relative paths. The site sits in `site/` of the remote, the `siteDir` of the config.
const BLOG_A = 'src/content/blog/post-a.md';
const BLOG_B = 'src/content/blog/post-b.md';
const PEOPLE = 'src/content/people.json';
const NOTES = 'src/content/notes/main.toml';
const POST_A = '---\ntitle: Post A\n---\nBody A\n';
const POST_B = '---\ntitle: Post B\n---\nBody B\n';
const PEOPLE_TEXT =
  '[\n  { "id": "ana", "name": "Ana" },\n  { "id": "kofi", "name": "Kofi" }\n]\n';
const NOTES_TEXT = 'title = "Notes"\n';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
  await removeWorkingCopies();
});

function silentLog(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

// The bundle of the test site: two posts, two entries of people.json, and one TOML document.
function bundleOf(): Pick<Bundle, 'documents' | 'collections'> {
  const records: DocumentEntry[] = [
    {
      key: 'blog/post-a',
      file: BLOG_A,
      format: 'md',
      buildTime: false,
      revision: 'r',
    },
    {
      key: 'blog/post-b',
      file: BLOG_B,
      format: 'md',
      buildTime: false,
      revision: 'r',
    },
    {
      key: 'people/ana',
      file: PEOPLE,
      format: 'json',
      entryKey: 'ana',
      buildTime: false,
      revision: 'r',
    },
    {
      key: 'people/kofi',
      file: PEOPLE,
      format: 'json',
      entryKey: 'kofi',
      buildTime: false,
      revision: 'r',
    },
    {
      key: 'notes/main',
      file: NOTES,
      format: 'toml',
      editable: false,
      buildTime: false,
      revision: 'r',
    },
  ];
  const collections = new Map<string, CollectionSchemaJson>([
    [
      'blog',
      {
        loader: { kind: 'glob', pattern: '**/*.md', base: 'src/content/blog' },
      },
    ],
    ['people', { loader: { kind: 'file', pattern: PEOPLE } }],
    [
      'notes',
      {
        loader: {
          kind: 'glob',
          pattern: '**/*.toml',
          base: 'src/content/notes',
        },
      },
    ],
  ]);
  return {
    documents: new Map(records.map((record) => [record.key, record])),
    collections,
  };
}

interface Harness {
  readonly root: string;
  readonly remote: string;
  readonly repo: Repo;
  readonly repoDir: string;
  readonly siteFolder: string;
}

// A remote with the test site on `main`, cloned by ensureRepo. Its operations are the real ones. `extraFiles` replaces
// files of the seed commit, so a test can start from a file that does not parse.
async function harness(
  extraFiles: Record<string, string> = {},
): Promise<Harness> {
  const root = await makeTestRoot();
  roots.push(root);
  const remote = join(root, 'remote.git');
  const seed = join(root, 'seed');
  await git(root, ['init', '--bare', remote]);
  await mkdir(seed);
  await git(seed, ['init']);
  const files: Record<string, string> = {
    [BLOG_A]: POST_A,
    [BLOG_B]: POST_B,
    [PEOPLE]: PEOPLE_TEXT,
    [NOTES]: NOTES_TEXT,
    ...extraFiles,
  };
  for (const [path, text] of Object.entries(files)) {
    const target = join(seed, 'site', path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  await git(seed, ['add', '--all']);
  await git(seed, ['commit', '--message', 'seed']);
  await git(seed, ['remote', 'add', 'origin', remote]);
  await git(seed, ['push', 'origin', 'HEAD:main']);
  const config = parseConfig({
    site: 'demo',
    remote,
    siteDir: 'site',
    previewSiteConfig: 'preview.config.json',
    origins: {
      cms: 'https://cms.example.test',
      preview: 'https://preview.example.test',
    },
  });
  const cmsDir = join(root, '.cms');
  const state = await ensureRepo({ config, cmsDir, log: silentLog() });
  return {
    root,
    remote,
    repo: openRepo({ config, cmsDir, state }),
    repoDir: state.repoDir,
    siteFolder: state.siteFolder,
  };
}

// Overwrites a file of the working copy.
async function edit(h: Harness, path: string, text: string): Promise<void> {
  const target = join(h.siteFolder, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text);
}

// Commits the given site paths on cms/work, as a save does.
function save(h: Harness, paths: string[], message: string): Promise<unknown> {
  return h.repo.locked('save', (tx) => tx.commitSave(paths, message, AUTHOR));
}

function changes(h: Harness) {
  return changesetOf({
    bundle: bundleOf(),
    repo: h.repo,
    siteFolder: h.siteFolder,
  });
}

// The changes of a bundle that holds no document, so each changed file is read by its collection's loader.
function changesUnbundled(h: Harness) {
  return changesetOf({
    bundle: {
      documents: new Map<string, DocumentEntry>(),
      collections: bundleOf().collections,
    },
    repo: h.repo,
    siteFolder: h.siteFolder,
  });
}

describe('changesetOf: documents with a file of their own', () => {
  it('reports an edited document with its revision at the merge base and its saved value', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nBody A edited\n');
    await save(h, [BLOG_A], 'edit a');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-a',
          status: 'modified',
          baseRevision: revisionOf(POST_A),
          value: { data: { title: 'Post A' }, body: 'Body A edited\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('keeps the base revision of a document saved twice', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nFirst\n');
    await save(h, [BLOG_A], 'first');
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nSecond\n');
    await save(h, [BLOG_A], 'second');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-a',
          status: 'modified',
          baseRevision: revisionOf(POST_A),
          value: { data: { title: 'Post A' }, body: 'Second\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a deleted document with its base revision and no value', async () => {
    const h = await harness();
    await rm(join(h.siteFolder, BLOG_B));
    await save(h, [BLOG_B], 'delete b');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-b',
          status: 'deleted',
          baseRevision: revisionOf(POST_B),
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a deleted file the bundle does not hold, with no created record', async () => {
    const h = await harness();
    await rm(join(h.siteFolder, BLOG_B));
    await save(h, [BLOG_B], 'delete b');
    expect(await changesUnbundled(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-b',
          status: 'deleted',
          baseRevision: revisionOf(POST_B),
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('gives a deleted file the bundle lacks a tombstone, and a deleted file the bundle holds none', async () => {
    const h = await harness();
    await rm(join(h.siteFolder, BLOG_B));
    await save(h, [BLOG_B], 'delete b');
    const unbundled = await changesetWithTombstones({
      bundle: {
        documents: new Map<string, DocumentEntry>(),
        collections: bundleOf().collections,
      },
      repo: h.repo,
      siteFolder: h.siteFolder,
    });
    expect(unbundled).toStrictEqual({
      changeset: {
        documents: [
          {
            key: 'blog/post-b',
            status: 'deleted',
            baseRevision: revisionOf(POST_B),
          },
        ],
        createdRecords: [],
        fileErrors: [],
      },
      sources: new Map([['blog/post-b', [{ path: BLOG_B }]]]),
      reads: expect.any(Map),
      tombstones: [
        {
          key: 'blog/post-b',
          file: BLOG_B,
          format: 'md',
          buildTime: false,
          revision: revisionOf(POST_B),
        },
      ],
    });
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-b',
          status: 'deleted',
          baseRevision: revisionOf(POST_B),
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a modified file the bundle does not hold, with a record of its saved bytes', async () => {
    const h = await harness();
    const edited = '---\ntitle: Post A\n---\nBody A edited\n';
    await edit(h, BLOG_A, edited);
    await save(h, [BLOG_A], 'edit a');
    expect(await changesUnbundled(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-a',
          status: 'modified',
          baseRevision: revisionOf(POST_A),
          value: { data: { title: 'Post A' }, body: 'Body A edited\n' },
        },
      ],
      createdRecords: [
        {
          key: 'blog/post-a',
          file: BLOG_A,
          format: 'md',
          buildTime: false,
          revision: revisionOf(edited),
        },
      ],
      fileErrors: [],
    });
  });

  it('gives no record to a document the bundle holds, even when the CMS edited it', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nBody A edited\n');
    await save(h, [BLOG_A], 'edit a');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-a',
          status: 'modified',
          baseRevision: revisionOf(POST_A),
          value: { data: { title: 'Post A' }, body: 'Body A edited\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('drops the record of a created document once the bundle holds its key, and keeps the document', async () => {
    const h = await harness();
    const postC = '---\ntitle: Post C\n---\nBody C\n';
    const postCPath = 'src/content/blog/post-c.md';
    await edit(h, postCPath, postC);
    await save(h, [postCPath], 'create c');
    const record: DocumentEntry = {
      key: 'blog/post-c',
      file: postCPath,
      format: 'md',
      buildTime: false,
      revision: revisionOf(postC),
    };
    const base = bundleOf();
    expect(await changesUnbundled(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/post-c',
          status: 'created',
          baseRevision: null,
          value: { data: { title: 'Post C' }, body: 'Body C\n' },
        },
      ],
      createdRecords: [record],
      fileErrors: [],
    });
    expect(
      await changesetOf({
        bundle: {
          documents: new Map<string, DocumentEntry>([
            ...base.documents,
            [record.key, record],
          ]),
          collections: base.collections,
        },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({
      documents: [
        {
          key: 'blog/post-c',
          status: 'created',
          baseRevision: null,
          value: { data: { title: 'Post C' }, body: 'Body C\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('gives no record to a new file whose key the bundle holds under another file', async () => {
    const h = await harness();
    const postC = '---\ntitle: Post C\n---\nBody C\n';
    const postCPath = 'src/content/blog/post-c.md';
    await edit(h, postCPath, postC);
    await save(h, [postCPath], 'create c');
    const base = bundleOf();
    const held: DocumentEntry = {
      key: 'blog/post-c',
      file: 'src/content/blog/old-c.md',
      format: 'md',
      buildTime: false,
      revision: 'r',
    };
    expect(
      await changesetOf({
        bundle: {
          documents: new Map<string, DocumentEntry>([
            ...base.documents,
            [held.key, held],
          ]),
          collections: base.collections,
        },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({
      documents: [
        {
          key: 'blog/post-c',
          status: 'created',
          baseRevision: null,
          value: { data: { title: 'Post C' }, body: 'Body C\n' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports nothing for a new file that the working copy no longer has', async () => {
    const h = await harness();
    await edit(h, 'src/content/blog/gone.md', POST_B);
    await save(h, ['src/content/blog/gone.md'], 'add gone');
    await rm(join(h.siteFolder, 'src/content/blog/gone.md'));
    expect(await changesUnbundled(h)).toStrictEqual({
      documents: [],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a new file that does not parse as a document with its error, and no created record', async () => {
    const h = await harness();
    const authors = new Map<string, CollectionSchemaJson>([
      [
        'authors',
        {
          loader: {
            kind: 'glob',
            pattern: '**/*.json',
            base: 'src/content/authors',
          },
        },
      ],
    ]);
    await edit(h, 'src/content/authors/ana.json', '{\n  "name": ');
    await save(h, ['src/content/authors/ana.json'], 'broken author');
    expect(
      await changesetOf({
        bundle: {
          documents: new Map<string, DocumentEntry>(),
          collections: authors,
        },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({
      documents: [
        {
          key: 'authors/ana',
          status: 'created',
          baseRevision: null,
          error: {
            code: 'parse-error',
            message: 'Invalid JSON at line 2, column 11: ValueExpected',
            line: 2,
            column: 11,
          },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a new document under its glob id, with a record for the next save', async () => {
    const h = await harness();
    const text = '---\ntitle: My Post\n---\nHi\n';
    await edit(h, 'src/content/blog/My Post.md', text);
    await save(h, ['src/content/blog/My Post.md'], 'create');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/my-post',
          status: 'created',
          baseRevision: null,
          value: { data: { title: 'My Post' }, body: 'Hi\n' },
        },
      ],
      createdRecords: [
        {
          key: 'blog/my-post',
          file: 'src/content/blog/My Post.md',
          format: 'md',
          buildTime: false,
          revision: revisionOf(text),
        },
      ],
      fileErrors: [],
    });
  });

  it('keeps a document created by one save as created, with its latest value, when a second save edits it', async () => {
    const h = await harness();
    await edit(h, 'src/content/blog/draft.md', '---\ntitle: v1\n---\n');
    await save(h, ['src/content/blog/draft.md'], 'create');
    const latest = '---\ntitle: v2\n---\nlatest\n';
    await edit(h, 'src/content/blog/draft.md', latest);
    await save(h, ['src/content/blog/draft.md'], 'edit');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'blog/draft',
          status: 'created',
          baseRevision: null,
          value: { data: { title: 'v2' }, body: 'latest\n' },
        },
      ],
      createdRecords: [
        {
          key: 'blog/draft',
          file: 'src/content/blog/draft.md',
          format: 'md',
          buildTime: false,
          revision: revisionOf(latest),
        },
      ],
      fileErrors: [],
    });
  });

  it('keys a new document by its frontmatter slug, as the build does', async () => {
    const h = await harness();
    await edit(
      h,
      'src/content/blog/draft-title.md',
      '---\nslug: final-title\ntitle: T\n---\n',
    );
    await save(h, ['src/content/blog/draft-title.md'], 'create');
    const documents = (await changes(h)).documents;
    expect(documents.map((document) => document.key)).toEqual([
      'blog/final-title',
    ]);
  });

  it('reports a document changed by hand that cannot be edited, as an error and not a refusal', async () => {
    const h = await harness();
    await edit(h, NOTES, 'title = "Changed"\n');
    await save(h, [NOTES], 'edit toml');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'notes/main',
          status: 'modified',
          baseRevision: revisionOf(NOTES_TEXT),
          error: {
            code: 'not-editable',
            message:
              'The format "toml" is read-only in the CMS, so the document cannot be checked',
          },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('ignores a changed file that no collection reads', async () => {
    const h = await harness();
    await edit(h, 'src/content/blog/notes.txt', 'not a post\n');
    await edit(h, 'src/other/page.md', '# other\n');
    await save(h, ['src/content/blog/notes.txt', 'src/other/page.md'], 'misc');
    expect(await changes(h)).toStrictEqual({
      documents: [],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('ignores a changed file when a collection has no loader to read it', async () => {
    const h = await harness();
    await edit(h, 'src/other/page.md', '# other\n');
    await save(h, ['src/other/page.md'], 'page');
    const collections = new Map<string, CollectionSchemaJson>([
      ['pages', {}],
      ...bundleOf().collections,
    ]);
    expect(
      await changesetOf({
        bundle: { documents: new Map<string, DocumentEntry>(), collections },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({ documents: [], createdRecords: [], fileErrors: [] });
  });

  it('ignores a new file of a collection with generateId ids, since its key is not its path', async () => {
    const h = await harness();
    await edit(h, 'src/content/blog/new-post.md', POST_B);
    await save(h, ['src/content/blog/new-post.md'], 'new post');
    const collections: Bundle['collections'] = new Map([
      [
        'blog',
        {
          loader: {
            kind: 'glob',
            pattern: '**/*.md',
            base: 'src/content/blog',
            customId: true,
          },
        },
      ],
    ]);
    expect(
      await changesetOf({
        bundle: { documents: new Map<string, DocumentEntry>(), collections },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({ documents: [], createdRecords: [], fileErrors: [] });
  });

  it('gives a document the CMS-Overwrote sha of its newest trailer', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nBody A edited\n');
    await save(h, [BLOG_A], 'edit a');
    await git(h.repoDir, [
      'commit',
      '--allow-empty',
      '--message',
      're-apply',
      '--trailer',
      'CMS-Overwrote: blog/post-a 0123456',
    ]);
    const documents = (await changes(h)).documents;
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      key: 'blog/post-a',
      overwritten: '0123456',
    });
  });
});

describe('changesetOf: entries of a file() file', () => {
  it('reports an edited entry and an added one, and no other entry', async () => {
    const h = await harness();
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "kofi", "name": "Kofi" },\n  { "id": "lena", "name": "Lena" }\n]\n',
    );
    await save(h, [PEOPLE], 'people');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          value: { id: 'ana', name: 'Ana B' },
        },
        {
          key: 'people/lena',
          status: 'created',
          baseRevision: null,
          value: { id: 'lena', name: 'Lena' },
        },
      ],
      createdRecords: [
        {
          key: 'people/lena',
          file: PEOPLE,
          format: 'json',
          entryKey: 'lena',
          buildTime: false,
          revision: revisionOfEntry({ name: 'Lena' }),
        },
      ],
      fileErrors: [],
    });
  });

  it('reports a removed entry as deleted', async () => {
    const h = await harness();
    await edit(h, PEOPLE, '[\n  { "id": "ana", "name": "Ana" }\n]\n');
    await save(h, [PEOPLE], 'remove kofi');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'people/kofi',
          status: 'deleted',
          baseRevision: revisionOfEntry({ name: 'Kofi' }),
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a removed entry the bundle lacks as deleted, with no created record', async () => {
    const h = await harness();
    await edit(h, PEOPLE, '[\n  { "id": "ana", "name": "Ana" }\n]\n');
    await save(h, [PEOPLE], 'remove kofi');
    expect(await changesUnbundled(h)).toStrictEqual({
      documents: [
        {
          key: 'people/kofi',
          status: 'deleted',
          baseRevision: revisionOfEntry({ name: 'Kofi' }),
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
    const { tombstones } = await changesetWithTombstones({
      bundle: {
        documents: new Map<string, DocumentEntry>(),
        collections: bundleOf().collections,
      },
      repo: h.repo,
      siteFolder: h.siteFolder,
    });
    expect(tombstones).toStrictEqual([
      {
        key: 'people/kofi',
        file: PEOPLE,
        format: 'json',
        entryKey: 'kofi',
        buildTime: false,
        revision: revisionOfEntry({ name: 'Kofi' }),
      },
    ]);
  });

  it('does not report an upstream change to another entry of the same file', async () => {
    const h = await harness();
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "kofi", "name": "Kofi" }\n]\n',
    );
    await save(h, [PEOPLE], 'edit ana');
    const other = await cloneRemote(h.remote, join(h.root, 'other'));
    await commitAndPush(
      other,
      {
        [`site/${PEOPLE}`]:
          '[\n  { "id": "ana", "name": "Ana" },\n  { "id": "kofi", "name": "Kofi upstream" }\n]\n',
      },
      'upstream kofi',
    );
    await git(h.repoDir, ['fetch', 'origin']);
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          value: { id: 'ana', name: 'Ana B' },
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('gives each document of a file that does not parse the error, and the base revision it had', async () => {
    const h = await harness();
    await edit(h, PEOPLE, '[\n  { "id": "ana", "name": ');
    await save(h, [PEOPLE], 'broken');
    const error = {
      code: 'parse-error',
      message: 'Invalid JSON at line 2, column 26: ValueExpected',
      line: 2,
      column: 26,
    };
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          error,
        },
        {
          key: 'people/kofi',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Kofi' }),
          error,
        },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('reports a new file() file in a format the CMS cannot parse as a file error', async () => {
    const h = await harness();
    const settings = 'src/content/settings.toml';
    const bundle = {
      documents: new Map<string, DocumentEntry>(),
      collections: new Map<string, CollectionSchemaJson>([
        ['settings', { loader: { kind: 'file', pattern: settings } }],
      ]),
    };
    await edit(h, settings, 'title = "Site"\n');
    await save(h, [settings], 'settings');
    expect(
      await changesetOf({ bundle, repo: h.repo, siteFolder: h.siteFolder }),
    ).toStrictEqual({
      documents: [],
      createdRecords: [],
      fileErrors: [
        {
          path: settings,
          error: {
            code: 'not-editable',
            message:
              'The format "toml" is read-only in the CMS, so the document cannot be checked',
          },
        },
      ],
    });
  });

  it('gives the documents of a file that did not parse at the merge base the base error', async () => {
    const h = await harness({ [PEOPLE]: '[\n  { "id": "ana", "name": ' });
    await edit(h, PEOPLE, PEOPLE_TEXT);
    await save(h, [PEOPLE], 'repair people');
    const error = {
      code: 'parse-error',
      message: 'Invalid JSON at line 2, column 26: ValueExpected',
      line: 2,
      column: 26,
    };
    expect(await changes(h)).toStrictEqual({
      documents: [
        { key: 'people/ana', status: 'modified', baseRevision: null, error },
        { key: 'people/kofi', status: 'modified', baseRevision: null, error },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('gives a document whose entry the merge base lacks the error, with no base revision', async () => {
    const h = await harness();
    const base = bundleOf();
    const documents = new Map(base.documents);
    documents.set('people/lena', {
      key: 'people/lena',
      file: PEOPLE,
      format: 'json',
      entryKey: 'lena',
      buildTime: false,
      revision: 'r',
    });
    await edit(h, PEOPLE, '[\n  { "id": "ana", "name": ');
    await save(h, [PEOPLE], 'broken');
    const error = {
      code: 'parse-error',
      message: 'Invalid JSON at line 2, column 26: ValueExpected',
      line: 2,
      column: 26,
    };
    expect(
      await changesetOf({
        bundle: { documents, collections: base.collections },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          error,
        },
        {
          key: 'people/kofi',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Kofi' }),
          error,
        },
        { key: 'people/lena', status: 'modified', baseRevision: null, error },
      ],
      createdRecords: [],
      fileErrors: [],
    });
  });

  it('orders the changed entries of a file() file by id', async () => {
    const h = await harness();
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "lena", "name": "Lena" },\n  { "id": "bo", "name": "Bo" }\n]\n',
    );
    await save(h, [PEOPLE], 'people');
    expect(await changes(h)).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          value: { id: 'ana', name: 'Ana B' },
        },
        {
          key: 'people/bo',
          status: 'created',
          baseRevision: null,
          value: { id: 'bo', name: 'Bo' },
        },
        {
          key: 'people/kofi',
          status: 'deleted',
          baseRevision: revisionOfEntry({ name: 'Kofi' }),
        },
        {
          key: 'people/lena',
          status: 'created',
          baseRevision: null,
          value: { id: 'lena', name: 'Lena' },
        },
      ],
      createdRecords: [
        {
          key: 'people/bo',
          file: PEOPLE,
          format: 'json',
          entryKey: 'bo',
          buildTime: false,
          revision: revisionOfEntry({ name: 'Bo' }),
        },
        {
          key: 'people/lena',
          file: PEOPLE,
          format: 'json',
          entryKey: 'lena',
          buildTime: false,
          revision: revisionOfEntry({ name: 'Lena' }),
        },
      ],
      fileErrors: [],
    });
  });

  it('gives a record to each changed entry the bundle lacks, whatever its status, and none to an entry it holds', async () => {
    const h = await harness();
    const base = bundleOf();
    const lena: DocumentEntry = {
      key: 'people/lena',
      file: PEOPLE,
      format: 'json',
      entryKey: 'lena',
      buildTime: false,
      revision: 'r',
    };
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "kofi", "name": "Kofi" },\n  { "id": "lena", "name": "Lena" },\n  { "id": "bo", "name": "Bo" }\n]\n',
    );
    await save(h, [PEOPLE], 'people');
    expect(
      await changesetOf({
        bundle: {
          documents: new Map<string, DocumentEntry>([[lena.key, lena]]),
          collections: base.collections,
        },
        repo: h.repo,
        siteFolder: h.siteFolder,
      }),
    ).toStrictEqual({
      documents: [
        {
          key: 'people/ana',
          status: 'modified',
          baseRevision: revisionOfEntry({ name: 'Ana' }),
          value: { id: 'ana', name: 'Ana B' },
        },
        {
          key: 'people/bo',
          status: 'created',
          baseRevision: null,
          value: { id: 'bo', name: 'Bo' },
        },
        {
          key: 'people/lena',
          status: 'created',
          baseRevision: null,
          value: { id: 'lena', name: 'Lena' },
        },
      ],
      createdRecords: [
        {
          key: 'people/ana',
          file: PEOPLE,
          format: 'json',
          entryKey: 'ana',
          buildTime: false,
          revision: revisionOfEntry({ name: 'Ana B' }),
        },
        {
          key: 'people/bo',
          file: PEOPLE,
          format: 'json',
          entryKey: 'bo',
          buildTime: false,
          revision: revisionOfEntry({ name: 'Bo' }),
        },
      ],
      fileErrors: [],
    });
  });

  it('reports a new file() file that does not parse as a file error, since no document of the bundle can carry it', async () => {
    const h = await harness();
    const extra = 'src/content/extra.json';
    const base = bundleOf();
    const bundle = {
      documents: base.documents,
      collections: new Map<string, CollectionSchemaJson>([
        ...base.collections,
        ['extra', { loader: { kind: 'file', pattern: extra } }],
      ]),
    };
    await edit(h, extra, '[\n  { "id": "ana", "name": ');
    await save(h, [extra], 'broken new file');
    expect(
      await changesetOf({ bundle, repo: h.repo, siteFolder: h.siteFolder }),
    ).toStrictEqual({
      documents: [],
      createdRecords: [],
      fileErrors: [
        {
          path: extra,
          error: {
            code: 'parse-error',
            message: 'Invalid JSON at line 2, column 26: ValueExpected',
            line: 2,
            column: 26,
          },
        },
      ],
    });
  });
});

describe('beforeOf: the values of the changed documents at the merge base', () => {
  it('gives each changed document its value at the merge base, and leaves out a document the base lacks', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nBody A edited\n');
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "kofi", "name": "Kofi" }\n]\n',
    );
    await edit(
      h,
      'src/content/blog/post-c.md',
      '---\ntitle: Post C\n---\nBody C\n',
    );
    await save(h, [BLOG_A, PEOPLE, 'src/content/blog/post-c.md'], 'three');
    const changeset = await changes(h);
    expect(
      await beforeOf({ bundle: bundleOf(), repo: h.repo, changeset }),
    ).toStrictEqual(
      new Map<string, unknown>([
        ['blog/post-a', { data: { title: 'Post A' }, body: 'Body A\n' }],
        ['people/ana', { id: 'ana', name: 'Ana' }],
      ]),
    );
  });

  it('gives a deleted document its value at the merge base', async () => {
    const h = await harness();
    await rm(join(h.siteFolder, BLOG_A));
    await save(h, [BLOG_A], 'delete a');
    const changeset = await changes(h);
    expect(
      changeset.documents.map((document) => document.status),
    ).toStrictEqual(['deleted']);
    expect(
      await beforeOf({ bundle: bundleOf(), repo: h.repo, changeset }),
    ).toStrictEqual(
      new Map<string, unknown>([
        ['blog/post-a', { data: { title: 'Post A' }, body: 'Body A\n' }],
      ]),
    );
  });

  it('gives a file() entry its raw entry at the merge base, and leaves out an entry the base lacks', async () => {
    const h = await harness();
    await edit(
      h,
      PEOPLE,
      '[\n  { "id": "ana", "name": "Ana B" },\n  { "id": "kofi", "name": "Kofi" },\n  { "id": "lena", "name": "Lena" }\n]\n',
    );
    await save(h, [PEOPLE], 'people');
    const changeset = await changes(h);
    expect(changeset.documents.map((document) => document.key)).toStrictEqual([
      'people/ana',
      'people/lena',
    ]);
    expect(
      await beforeOf({ bundle: bundleOf(), repo: h.repo, changeset }),
    ).toStrictEqual(
      new Map<string, unknown>([['people/ana', { id: 'ana', name: 'Ana' }]]),
    );
  });

  it('leaves out a document whose file does not parse at the merge base', async () => {
    const SITE_JSON = 'src/content/site.json';
    const h = await harness({ [SITE_JSON]: '{ "site": ' });
    await edit(
      h,
      SITE_JSON,
      '{ "site": { "base_url": "https://new.example" } }\n',
    );
    await save(h, [SITE_JSON], 'site');
    const bundle: Pick<Bundle, 'documents' | 'collections'> = {
      documents: new Map<string, DocumentEntry>([
        [
          'site',
          {
            key: 'site',
            file: SITE_JSON,
            format: 'json',
            buildTime: true,
            buildTimeFields: ['site.base_url'],
            revision: 'r',
          },
        ],
      ]),
      collections: new Map(),
    };
    const changeset = await changesetOf({
      bundle,
      repo: h.repo,
      siteFolder: h.siteFolder,
    });
    expect(changeset.documents.map((document) => document.key)).toStrictEqual([
      'site',
    ]);
    expect(await beforeOf({ bundle, repo: h.repo, changeset })).toStrictEqual(
      new Map(),
    );
  });
});

describe('recordsBundleLacks', () => {
  const NEW = 'src/content/blog/new.md';
  const NEW_RECORD: DocumentEntry = {
    key: 'blog/new',
    file: NEW,
    format: 'md',
    buildTime: false,
    revision: revisionOf(POST_A),
  };

  // The records of a working copy with `files`, where `since` is what differs from the commit of the bundle. `old` holds
  // the files of that commit.
  async function recordsOf({
    files = {},
    since = [],
    old = {},
    created = [],
    siteCommit = 'built',
    readOnly,
    hidden,
  }: {
    files?: Record<string, string>;
    since?: ChangedPath[] | Error;
    old?: Record<string, string>;
    created?: DocumentEntry[];
    siteCommit?: string | null;
    readOnly?: string;
    hidden?: string;
  }) {
    const { documents, collections: built } = bundleOf();
    const collections = new Map(
      [...built].map(([name, schema]) => [
        name,
        name === readOnly ? { ...schema, readOnly: true } : schema,
      ]),
    );
    const changedPaths = vi.fn(async () => {
      if (since instanceof Error) throw since;
      return since;
    });
    const showAtBytes = vi.fn(async (_ref: string, path: string) => {
      const text = new Map(Object.entries(old)).get(path);
      return text === undefined ? null : Buffer.from(text);
    });
    const fake = fakeBundleOf([...documents.values()], collections);
    const records = await recordsBundleLacks(
      {
        bundle: {
          ...fake,
          identity: { ...fake.identity, siteCommit },
          ...(hidden === undefined
            ? {}
            : {
                settings: {
                  settings: { documents: { [hidden]: { hidden: true } } },
                  warnings: [],
                },
              }),
        },
        repo: { ...emptyChangeset(), changedPaths, showAtBytes },
        siteFolder: await tempWorkingCopy(files),
      },
      { createdRecords: created },
    );
    return { records, changedPaths, showAtBytes };
  }

  it('gives the saved ones, then a file that differs from the commit of the bundle, without its older version', async () => {
    const saved = { ...NEW_RECORD, key: 'blog/saved' };
    const { records, changedPaths, showAtBytes } = await recordsOf({
      files: { [NEW]: POST_A, [BLOG_A]: POST_B },
      since: [
        { path: NEW, status: 'created' },
        { path: BLOG_A, status: 'modified' },
        { path: 'src/content/blog/gone.md', status: 'deleted' },
        { path: 'src/pages/index.astro', status: 'modified' },
      ],
      created: [saved],
    });
    expect(records).toStrictEqual([saved, NEW_RECORD]);
    expect(changedPaths.mock.calls).toStrictEqual([['built']]);
    expect(showAtBytes).not.toHaveBeenCalled();
  });

  it('marks a record of a read-only collection as read-only', async () => {
    const marked = await recordsOf({
      files: { [NEW]: POST_A },
      since: [{ path: NEW, status: 'created' }],
      readOnly: 'blog',
    });
    expect(marked.records).toStrictEqual([{ ...NEW_RECORD, editable: false }]);
  });

  it('marks a record the settings file hides as read-only', async () => {
    const marked = await recordsOf({
      files: { [NEW]: POST_A },
      since: [{ path: NEW, status: 'created' }],
      hidden: 'blog/new',
    });
    expect(marked.records).toStrictEqual([{ ...NEW_RECORD, editable: false }]);
  });

  it('keeps the first record of a key', async () => {
    const saved = { ...NEW_RECORD, revision: 'saved' };
    const { records } = await recordsOf({
      files: { [NEW]: POST_A },
      since: [{ path: NEW, status: 'created' }],
      created: [saved, { ...saved, revision: 'second' }],
    });
    expect(records).toStrictEqual([saved]);
  });

  it('gives the new entry of a shared file, and not one that the bundle left out of the same file', async () => {
    const old = '[{"id":"ana"},{"id":"kofi"},{"id":"left-out"}]';
    const { records } = await recordsOf({
      files: { [PEOPLE]: `${old.slice(0, -1)},{"id":"new","name":"New"}]` },
      since: [{ path: PEOPLE, status: 'modified' }],
      old: { [PEOPLE]: old },
    });
    expect(records).toStrictEqual([
      {
        key: 'people/new',
        file: PEOPLE,
        format: 'json',
        entryKey: 'new',
        buildTime: false,
        revision: revisionOfEntry({ id: 'new', name: 'New' }),
      },
    ]);
  });

  it('does not ask git for a shared file whose entries the bundle has', async () => {
    const { records, showAtBytes } = await recordsOf({
      files: { [PEOPLE]: '[{"id":"ana","name":"Other"}]' },
      since: [{ path: PEOPLE, status: 'modified' }],
      old: { [PEOPLE]: PEOPLE_TEXT },
    });
    expect(records).toStrictEqual([]);
    expect(showAtBytes).not.toHaveBeenCalled();
  });

  it('gives the saved ones alone when git does not have the commit', async () => {
    const { records } = await recordsOf({
      since: new GitError('failed', 'bad object'),
      created: [NEW_RECORD],
    });
    expect(records).toStrictEqual([NEW_RECORD]);
  });

  it('does not ask git when the bundle names no commit', async () => {
    const { records, changedPaths } = await recordsOf({
      siteCommit: null,
      files: { [NEW]: POST_A },
      since: [{ path: NEW, status: 'created' }],
      created: [NEW_RECORD],
    });
    expect(records).toStrictEqual([NEW_RECORD]);
    expect(changedPaths).not.toHaveBeenCalled();
  });

  it('throws an error that is not of git', async () => {
    await expect(recordsOf({ since: new Error('boom') })).rejects.toThrow(
      'boom',
    );
  });
});

describe('the reads of a changeset', () => {
  // Reads that wait until every one of them has started, so that reads made one after another never end.
  function gate(count: number) {
    let started = 0;
    let open: () => void = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return async <T>(answer: T): Promise<T> => {
      started += 1;
      if (started === count) open();
      await opened;
      return answer;
    };
  }

  it('asks git for the base, the paths, the trailers and the paths since the bundle together', async () => {
    const together = gate(4);
    const repo = {
      ...emptyChangeset(),
      mergeBase: () => together('base'),
      changedPaths: () => together<ChangedPath[]>([]),
      overwrittenSince: () => together(new Map<string, string>()),
    };
    const { documents, collections } = bundleOf();
    const working = {
      bundle: fakeBundleOf([...documents.values()], collections),
      repo,
      siteFolder: await tempWorkingCopy({}),
    };
    expect(
      await recordsBundleLacks(working, changesetOf(working)),
    ).toStrictEqual([]);
  });

  it('reads the changed files side by side and lists them in the order of the paths', async () => {
    const names = ['a', 'b', 'c'];
    const path = (name: string) => `src/content/blog/${name}.md`;
    const together = gate(names.length);
    const changeset = await changesetOf({
      bundle: { documents: new Map(), collections: bundleOf().collections },
      repo: {
        ...emptyChangeset(),
        changedPaths: async () =>
          names.map((name) => ({ path: path(name), status: 'modified' })),
        // The first path answers last.
        showAtBytes: async (_ref, file) => {
          await together(null);
          if (file === path('a'))
            await new Promise((resolve) => setTimeout(resolve, 20));
          return Buffer.from('old\n');
        },
      },
      siteFolder: await tempWorkingCopy(
        Object.fromEntries(names.map((name) => [path(name), `${name}\n`])),
      ),
    });
    expect(changeset.documents.map(({ key }) => key)).toStrictEqual([
      'blog/a',
      'blog/b',
      'blog/c',
    ]);
  });

  it('has the repo read the changed files at the merge base before it reads them one by one', async () => {
    const order: string[] = [];
    const warmAt = vi.fn(async () => {
      order.push('warmAt');
    });
    const showAtBytes = vi.fn(async () => {
      order.push('showAtBytes');
      return null;
    });
    const { documents, collections } = bundleOf();
    await changesetOf({
      bundle: fakeBundleOf([...documents.values()], collections),
      repo: {
        ...emptyChangeset(),
        changedPaths: async () => [{ path: BLOG_A, status: 'modified' }],
        mergeBase: async () => 'base',
        warmAt,
        showAtBytes,
      },
      siteFolder: await tempWorkingCopy({ [BLOG_A]: POST_A }),
    });
    expect(warmAt).toHaveBeenCalledWith('base', [BLOG_A]);
    expect(order[0]).toBe('warmAt');
    expect(showAtBytes).toHaveBeenCalledWith('base', BLOG_A);
  });

  it('shows a hand edit of a saved file at once, while the bytes at the base are kept', async () => {
    const h = await harness();
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nSaved\n');
    await save(h, [BLOG_A], 'edit a');
    const first = await changes(h);
    await edit(h, BLOG_A, '---\ntitle: Post A\n---\nBy hand\n');
    const second = await changes(h);
    expect(first.documents.map(({ value }) => value)).toStrictEqual([
      { data: { title: 'Post A' }, body: 'Saved\n' },
    ]);
    expect(second.documents).toStrictEqual([
      {
        key: 'blog/post-a',
        status: 'modified',
        baseRevision: revisionOf(POST_A),
        value: { data: { title: 'Post A' }, body: 'By hand\n' },
      },
    ]);
  });
});

describe('a save of a document with a key the schema does not name', () => {
  it('commits the key with its value when a save edits another field of the document', async () => {
    const h = await harness({
      [BLOG_A]: '---\ntitle: Post A\nlegacy:\n  since: 2019\n---\nBody A\n',
    });
    const bundle = bundleOf();
    // The editor sends the whole value it opened, the key it does not name included.
    const ops = await planWrite(
      [
        {
          op: 'update',
          key: 'blog/post-a',
          value: {
            data: { title: 'Post A revised', legacy: { since: 2019 } },
            body: 'Body A\n',
          },
        },
      ],
      {
        readText: (path) =>
          readFile(join(h.siteFolder, path), 'utf8').catch(() => null),
        documents: bundle.documents,
        collections: bundle.collections,
        config: { collections: {} },
      },
    );
    for (const op of ops)
      if (op.op === 'write') await edit(h, op.path, op.text);
    await save(
      h,
      ops.map((op) => op.path),
      'Edit the title',
    );
    expect(await git(h.repoDir, ['show', `HEAD:site/${BLOG_A}`])).toBe(
      '---\ntitle: Post A revised\nlegacy:\n  since: 2019\n---\nBody A\n',
    );
  });
});
