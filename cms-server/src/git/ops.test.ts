import {
  access,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bundleFolder,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import {
  cloneRemote,
  git,
  makeTestRoot,
  removeTestRoot,
} from '../../test/helpers/git.ts';
import { AUTHOR } from '../../test/helpers/save-context.ts';
import type { Bundle } from '../bundle/read.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { type BundleStore, createBundleStore } from '../bundle/store.ts';
import { type CmsConfig, parseConfig } from '../config/schema.ts';
import type { Logger } from '../log.ts';
import { type ExecFn, type ExecOptions, GitError, realExec } from './exec.ts';
import { createMutex, type Mutex } from './mutex.ts';
import {
  type ChangedPath,
  cancelOverwroteTrailer,
  type FetchResult,
  openRepo,
  parseNameStatus,
  parseOverwrote,
  parseRenames,
  type ReapplyResult,
  type Repo,
} from './ops.ts';
import { ensureRepo, type RepoState, WORK, WORK_REF } from './repo.ts';

// Each test makes its own small remote and clone, so one test may take a few git calls.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

// What a test needs from one start: the config, the `.cms` folder and the state `ensureRepo` returned.
interface Fixture {
  config: CmsConfig;
  cmsDir: string;
  state: RepoState;
  signIn?: 'GIT_TOKEN';
}

const roots: string[] = [];

// Each test gets its own folder, removed after it.
async function newRoot(): Promise<string> {
  const root = await makeTestRoot();
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

// A logger whose three methods are spies.
function silentLog(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

// A promise the test resolves by hand, to hold a lock for as long as it needs.
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Writes each file under `dir` (keys are relative paths with forward slashes).
async function writeFiles(
  dir: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [relativePath, text] of Object.entries(files)) {
    const target = join(dir, relativePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

// The object name git gives `content` when it is stored in the seed, written from a file in `root` (not in the seed).
async function hashedFile(
  root: string,
  name: string,
  content: Buffer,
  seed: string,
): Promise<string> {
  const file = join(root, name);
  await writeFile(file, content);
  return (await git(seed, ['hash-object', '-w', '--no-filters', file])).trim();
}

// An entry put in the seed's index without a file in its working copy: a symlink (`120000`, its content is the target),
// a submodule (`160000`, its content is the commit) or a blob. A name a Windows working copy cannot hold goes in this way.
interface IndexedEntry {
  readonly mode: '100644' | '120000' | '160000';
  readonly path: string;
  readonly content: Buffer;
}

// Puts each entry in the seed's index. `core.protectNTFS=false` lets git index a name that Windows would refuse.
async function indexEntries(
  root: string,
  seed: string,
  indexed: readonly IndexedEntry[],
): Promise<void> {
  for (const [at, entry] of indexed.entries()) {
    const sha =
      entry.mode === '160000'
        ? entry.content.toString('latin1')
        : await hashedFile(root, `entry-${at}`, entry.content, seed);
    await git(seed, [
      '-c',
      'core.protectNTFS=false',
      'update-index',
      '--add',
      '--cacheinfo',
      `${entry.mode},${sha},${entry.path}`,
    ]);
  }
}

// A bare remote whose `main` holds the site under `siteDir` and a README outside it, cloned with `ensureRepo`.
async function fixtureIn(
  root: string,
  siteDir: string,
  extra: Record<string, string> = {},
): Promise<Fixture> {
  const remote = join(root, 'remote.git');
  const seed = join(root, 'seed');
  await git(root, ['init', '--bare', remote]);
  await mkdir(seed);
  await git(seed, ['init']);
  await writeFiles(seed, {
    [posix.join(siteDir, 'notes/a.md')]: 'alpha\n',
    [posix.join(siteDir, 'notes/b.md')]: 'beta\n',
    'README.md': 'root\n',
    ...extra,
  });
  await git(seed, ['add', '--all']);
  await git(seed, ['commit', '--message', 'seed']);
  await git(seed, ['remote', 'add', 'origin', remote]);
  await git(seed, ['push', 'origin', 'HEAD:main']);
  const config = parseConfig({
    site: 'demo',
    remote,
    siteDir,
    previewSiteConfig: 'preview.config.json',
    origins: {
      cms: 'https://cms.example.test',
      preview: 'https://preview.example.test',
    },
  });
  const cmsDir = join(root, '.cms');
  const state = await ensureRepo({ config, cmsDir, log: silentLog() });
  return { config, cmsDir, state };
}

// The operations of a fixture. A `mutex` replaces the default lock when a test needs a short timeout.
function repoOf(fixture: Fixture, mutex?: Mutex): Repo {
  return mutex === undefined
    ? openRepo(fixture)
    : openRepo({ ...fixture, mutex });
}

// Overwrites a file of the site (the working copy).
async function edit(
  fixture: Fixture,
  file: string,
  text: string,
): Promise<void> {
  await writeFile(join(fixture.state.siteFolder, file), text);
}

// Commits the given site paths on cms/work, as a save does.
function save(
  repo: Repo,
  paths: string[],
  message: string,
): Promise<string | null> {
  return repo.locked('save', (tx) => tx.commitSave(paths, message, AUTHOR));
}

// The sha of HEAD in the clone.
async function headOf(fixture: Fixture): Promise<string> {
  return (await git(fixture.state.repoDir, ['rev-parse', 'HEAD'])).trim();
}

// How many worktree records git lists for the clone (the main one counts).
async function worktreeRecords(fixture: Fixture): Promise<number> {
  const listing = await git(fixture.state.repoDir, [
    'worktree',
    'list',
    '--porcelain',
  ]);
  return listing.split('\n').filter((line) => line.startsWith('worktree '))
    .length;
}

// An author other than the clone's identity, so a test can tell the two apart.
const ADA = { name: 'Ada Lovelace', email: 'ada@example.test' } as const;

describe('openRepo: the author of a commit', () => {
  it('commits a save as the author it is given, and keeps the clone identity as the committer', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    const sha = await repo.locked('save', (tx) =>
      tx.commitSave(['notes/a.md'], 'cms: save as Ada', ADA),
    );
    expect(
      (
        await git(fixture.state.repoDir, [
          'log',
          '-1',
          '--format=%an <%ae>|%cn <%ce>',
          sha ?? '',
        ])
      ).trim(),
    ).toBe('Ada Lovelace <ada@example.test>|AnangkeCMS <cms@localhost>');
  });

  it('builds a publish commit with the author it is given, and keeps the clone identity as the committer', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'cms: save');
    const commit = await repo.locked('publish', (tx) =>
      tx.squash('cms: publish 1 documents', ADA),
    );
    expect(
      (
        await git(fixture.state.repoDir, [
          'log',
          '-1',
          '--format=%an <%ae>|%cn <%ce>',
          commit ?? '',
        ])
      ).trim(),
    ).toBe('Ada Lovelace <ada@example.test>|AnangkeCMS <cms@localhost>');
  });
});

describe('openRepo: commitSave', () => {
  it('treats glob characters in a path as literal: a save never commits the files that match them', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await edit(fixture, 'notes/b.md', 'beta 2\n');
    // Git would match both files as a pattern; as a literal path nothing matches and the save is refused.
    await save(repo, ['notes/*.md'], 'save all').catch(() => undefined);
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      ' M site/notes/a.md\n M site/notes/b.md\n',
    );
  });

  it('commits only the given paths and returns the new sha', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await edit(fixture, 'notes/b.md', 'beta 2\n');
    const sha = await save(repo, ['notes/a.md'], 'save a');
    expect(sha).toBe(await headOf(fixture));
    expect(
      await git(fixture.state.repoDir, [
        'diff-tree',
        '--no-commit-id',
        '--name-only',
        '-r',
        'HEAD',
      ]),
    ).toBe('site/notes/a.md\n');
    expect(await git(fixture.state.repoDir, ['log', '-1', '--format=%s'])).toBe(
      'save a\n',
    );
    // b.md was edited but not in the paths, so it stays uncommitted.
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      ' M site/notes/b.md\n',
    );
  });

  it('returns null and makes no commit when the paths did not change', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const before = await headOf(fixture);
    await expect(
      save(repoOf(fixture), ['notes/a.md'], 'nothing'),
    ).resolves.toBe(null);
    expect(await headOf(fixture)).toBe(before);
  });

  it('commits a deletion, because the staging covers removed files', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await rm(join(fixture.state.siteFolder, 'notes/b.md'));
    const sha = await save(repoOf(fixture), ['notes/b.md'], 'drop b');
    expect(sha).toBe(await headOf(fixture));
    expect(
      await git(fixture.state.repoDir, [
        'diff-tree',
        '--no-commit-id',
        '--name-only',
        '-r',
        'HEAD',
      ]),
    ).toBe('site/notes/b.md\n');
    expect(await git(fixture.state.repoDir, ['ls-files', 'site/notes'])).toBe(
      'site/notes/a.md\n',
    );
  });

  it('refuses an empty path list, so nothing else gets staged', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(save(repoOf(fixture), [], 'empty')).rejects.toThrow(
      new Error('commitSave needs at least one path'),
    );
  });

  it('refuses a save while HEAD is not on cms/work', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await git(fixture.state.repoDir, ['checkout', '-b', 'side']);
    await expect(
      save(repoOf(fixture), ['notes/a.md'], 'off branch'),
    ).rejects.toThrow(
      new Error(
        'HEAD is on side, not cms/work. A save needs cms/work checked out.',
      ),
    );
  });

  it('refuses a path that leaves the site', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      save(repoOf(fixture), ['../README.md'], 'escape'),
    ).rejects.toMatchObject({
      name: 'GitError',
      kind: 'invalid-argument',
      message: 'invalid path: "../README.md"',
    });
  });
});

describe('openRepo: restore', () => {
  it('puts back a modified file, and unstages and removes a new file that the index holds', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await edit(fixture, 'notes/new.md', 'new\n');
    await git(fixture.state.repoDir, ['add', '--', 'site/notes/new.md']);
    await repo.locked('save', (tx) =>
      tx.restore(['notes/a.md', 'notes/new.md']),
    );
    expect(
      await readFile(join(fixture.state.siteFolder, 'notes/a.md'), 'utf8'),
    ).toBe('alpha\n');
    await expect(
      stat(join(fixture.state.siteFolder, 'notes/new.md')),
    ).rejects.toThrow('ENOENT');
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      '',
    );
  });

  it('checks out a deleted file again', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await rm(join(fixture.state.siteFolder, 'notes/b.md'));
    await repoOf(fixture).locked('save', (tx) => tx.restore(['notes/b.md']));
    expect(
      await readFile(join(fixture.state.siteFolder, 'notes/b.md'), 'utf8'),
    ).toBe('beta\n');
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      '',
    );
  });

  it('ignores a path that matches nothing', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).locked('save', (tx) => tx.restore(['notes/none.md'])),
    ).resolves.toBeUndefined();
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      '',
    );
  });

  it('does nothing for an empty list, and keeps what the index holds', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/new.md', 'new\n');
    await git(fixture.state.repoDir, ['add', '--', 'site/notes/new.md']);
    await repoOf(fixture).locked('save', (tx) => tx.restore([]));
    expect(
      await git(fixture.state.repoDir, ['diff', '--cached', '--name-only']),
    ).toContain('site/notes/new.md');
  });

  it('removes a new file at an ignored path, so a failed save leaves nothing behind', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', {
      'site/.gitignore': 'notes/ignored/\n',
    });
    await mkdir(join(fixture.state.siteFolder, 'notes/ignored'), {
      recursive: true,
    });
    await edit(fixture, 'notes/ignored/new.md', 'new\n');
    await repoOf(fixture).locked('save', (tx) =>
      tx.restore(['notes/ignored/new.md']),
    );
    await expect(
      stat(join(fixture.state.siteFolder, 'notes/ignored/new.md')),
    ).rejects.toThrow('ENOENT');
  });

  it('leaves an untracked file outside the list alone', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await edit(fixture, 'notes/other.md', 'kept\n');
    await repoOf(fixture).locked('save', (tx) => tx.restore(['notes/a.md']));
    expect(
      await readFile(join(fixture.state.siteFolder, 'notes/other.md'), 'utf8'),
    ).toBe('kept\n');
  });

  it('runs no checkout when no path is in HEAD, and removes the new file', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/new.md', 'new\n');
    const calls: string[][] = [];
    const recording: ExecFn = (file, args, options) => {
      calls.push([...args]);
      return realExec(file, args, options);
    };
    await openRepo({ ...fixture, exec: recording }).locked('save', (tx) =>
      tx.restore(['notes/new.md']),
    );
    expect(calls.filter((args) => args.includes('checkout'))).toStrictEqual([]);
    await expect(
      stat(join(fixture.state.siteFolder, 'notes/new.md')),
    ).rejects.toThrow('ENOENT');
  });

  it('runs one checkout when a tracked file is restored, so the recording sees checkout', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    const calls: string[][] = [];
    const recording: ExecFn = (file, args, options) => {
      calls.push([...args]);
      return realExec(file, args, options);
    };
    await openRepo({ ...fixture, exec: recording }).locked('save', (tx) =>
      tx.restore(['notes/a.md']),
    );
    expect(calls.filter((args) => args.includes('checkout'))).toHaveLength(1);
  });
});

describe('openRepo: checkoutFrom', () => {
  // With an empty list of paths, `git checkout <ref>` would switch the clone to the ref.
  it('stays on cms/work when the ref has none of the paths', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const base = await headOf(fixture);
    await edit(fixture, 'notes/a.md', 'saved\n');
    await save(repo, ['notes/a.md'], 'CMS: save');
    await edit(fixture, 'notes/new.md', 'new\n');
    await repo.locked('save', (tx) => tx.checkoutFrom(base, ['notes/new.md']));
    const { repoDir, siteFolder } = fixture.state;
    expect(
      (await git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(),
    ).toBe('cms/work');
    await expect(access(join(siteFolder, 'notes/new.md'))).rejects.toThrow();
  });

  it('gives each path the bytes of the ref, removes a path the ref lacks, and commitSave commits both', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', {
      'site/notes/crlf.md': 'one\r\ntwo\r\n',
    });
    const repo = repoOf(fixture);
    const base = await headOf(fixture);
    await edit(fixture, 'notes/crlf.md', 'changed\n');
    await edit(fixture, 'notes/new.md', 'new\n');
    await rm(join(fixture.state.siteFolder, 'notes/b.md'));
    const paths = ['notes/crlf.md', 'notes/new.md', 'notes/b.md'];
    await save(repo, paths, 'CMS: save');
    await repo.locked('save', async (tx) => {
      await tx.checkoutFrom(base, paths);
      await tx.commitSave(paths, 'CMS undo', AUTHOR);
    });
    expect(
      await readFile(join(fixture.state.siteFolder, 'notes/crlf.md'), 'utf8'),
    ).toBe('one\r\ntwo\r\n');
    expect(
      await git(fixture.state.repoDir, ['diff', '--name-only', base, 'HEAD']),
    ).toBe('');
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      '',
    );
  });

  it('does nothing for an empty list', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/a.md', 'changed\n');
    await repoOf(fixture).locked('save', (tx) => tx.checkoutFrom('HEAD', []));
    expect(
      await readFile(join(fixture.state.siteFolder, 'notes/a.md'), 'utf8'),
    ).toBe('changed\n');
  });
});

// 700 paths of 60 characters are more than the 32,767 characters of a Windows command line.
describe('openRepo: more paths than a command line holds', () => {
  const paths = Array.from(
    { length: 700 },
    (_, index) =>
      `notes/a-note-with-a-name-long-enough-to-add-up-${1000 + index}.md`,
  );

  it('commits them, takes them back and restores them, with a message as long', async () => {
    const half = paths.slice(0, 350);
    const fixture = await fixtureIn(
      await newRoot(),
      'site',
      Object.fromEntries(half.map((path) => [`site/${path}`, 'seed\n'])),
    );
    const repo = repoOf(fixture);
    const base = await headOf(fixture);
    for (const path of paths) await edit(fixture, path, 'saved\n');
    const message = `CMS save\n\n${paths.join('\n')}`;
    await save(repo, paths, message);
    const saved = await headOf(fixture);
    const { repoDir } = fixture.state;
    expect(await git(repoDir, ['log', '-1', '--format=%B'])).toBe(
      `${message}\n\n`,
    );

    await repo.locked('save', async (tx) => {
      await tx.checkoutFrom(base, paths);
      await tx.restore(paths);
    });
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
    expect(await headOf(fixture)).toBe(saved);

    await repo.locked('save', async (tx) => {
      await tx.checkoutFrom(base, paths);
      await tx.commitSave(paths, 'CMS undo', AUTHOR);
    });
    expect(await git(repoDir, ['diff', '--name-only', base, 'HEAD'])).toBe('');
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('');
    // Hundreds of files, written one by one: slow on a busy Windows machine.
  }, 90_000);
});

describe('openRepo: assertIndexWritable', () => {
  it('throws while the index is locked, and changes nothing otherwise', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const check = () => repo.locked('save', (tx) => tx.assertIndexWritable());
    const lock = join(fixture.state.repoDir, '.git', 'index.lock');
    await writeFile(lock, '');
    await expect(check()).rejects.toThrow(GitError);
    await rm(lock);
    await expect(check()).resolves.toBeUndefined();
    expect(await git(fixture.state.repoDir, ['status', '--porcelain'])).toBe(
      '',
    );
  });
});

describe('openRepo: mentions', () => {
  it('finds text in a tracked file of the site folder, as the working copy has it, and nowhere else', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/a.md', 'uses photo-1.png\n');
    await edit(fixture, 'notes/untracked.md', 'uses photo-2.png\n');
    const found = await repoOf(fixture).locked('save', (tx) =>
      Promise.all(
        ['photo-1.png', 'photo-2.png', 'root', 'phot.-1'].map((text) =>
          tx.mentions(text),
        ),
      ),
    );
    expect(found).toStrictEqual([true, false, false, false]);
  });
});

describe('openRepo: bytes, merge base and trailers', () => {
  it('showAtBytes returns the stored bytes, a byte-order mark and invalid UTF-8 included; showAt decodes them', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const raw = Buffer.from([0xef, 0xbb, 0xbf, 0xff, 0x41]);
    await writeFile(join(fixture.state.siteFolder, 'notes/raw.bin'), raw);
    await save(repo, ['notes/raw.bin'], 'raw');
    await expect(repo.showAtBytes(WORK, 'notes/raw.bin')).resolves.toEqual(raw);
    await expect(repo.showAt(WORK, 'notes/raw.bin')).resolves.toBe('﻿�A');
  });

  it('showAtBytes and showAt give null for a missing path and for a folder', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await expect(
      repo.showAtBytes(WORK, 'notes/missing.md'),
    ).resolves.toBeNull();
    await expect(repo.showAtBytes(WORK, 'notes')).resolves.toBeNull();
    await expect(repo.showAt(WORK, 'notes/missing.md')).resolves.toBeNull();
  });

  it('mergeBase is the commit that origin and cms/work share, and an upstream commit does not move it', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site');
    const repo = repoOf(fixture);
    const shared = (
      await git(fixture.state.repoDir, ['rev-parse', 'origin/main'])
    ).trim();
    await expect(repo.mergeBase()).resolves.toBe(shared);
    await writeFile(join(root, 'seed', 'site/notes/a.md'), 'upstream\n');
    await git(join(root, 'seed'), ['commit', '--all', '--message', 'upstream']);
    await git(join(root, 'seed'), ['push', 'origin', 'HEAD:main']);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await expect(repo.mergeBase()).resolves.toBe(shared);
  });

  it('keeps the bytes at the merge base between reads, and reads again once the merge base moves', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site');
    let blobs = 0;
    const counting: ExecFn = (file, args, options) => {
      if (args.includes('cat-file')) blobs += 1;
      return realExec(file, args, options);
    };
    const repo = openRepo({ ...fixture, exec: counting });
    const read = async (ref: string) =>
      String(await repo.showAtBytes(ref, 'notes/a.md'));
    const first = await repo.mergeBase();
    await expect(read(first)).resolves.toBe('alpha\n');
    await expect(read(first)).resolves.toBe('alpha\n');
    expect(blobs).toBe(1);

    // A name can move, so what it names is never kept.
    await edit(fixture, 'notes/a.md', 'saved\n');
    await expect(read(WORK)).resolves.toBe('alpha\n');
    await save(repo, ['notes/a.md'], 'save');
    await expect(read(WORK)).resolves.toBe('saved\n');
    expect(blobs).toBe(3);

    // The saves move onto a new upstream commit: its own bytes are read.
    await writeFile(join(root, 'seed', 'site/notes/b.md'), 'upstream\n');
    await git(join(root, 'seed'), ['commit', '--all', '--message', 'upstream']);
    await git(join(root, 'seed'), ['push', 'origin', 'HEAD:main']);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await git(fixture.state.repoDir, ['rebase', 'origin/main']);
    const second = await repo.mergeBase();
    expect(second).not.toBe(first);
    await expect(
      repo.showAtBytes(second, 'notes/b.md').then(String),
    ).resolves.toBe('upstream\n');
    await expect(
      repo.showAtBytes(first, 'notes/b.md').then(String),
    ).resolves.toBe('beta\n');
  });

  it('revParse answers the full sha of a ref, inside the lock as well, and a ref that does not exist throws', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const head = (
      await git(fixture.state.repoDir, ['rev-parse', 'refs/heads/cms/work'])
    ).trim();
    await expect(repo.revParse('refs/heads/cms/work')).resolves.toBe(head);
    await expect(
      repo.locked('build head', (tx) => tx.revParse('refs/heads/cms/work')),
    ).resolves.toBe(head);
    await expect(repo.revParse('refs/heads/no-such-branch')).rejects.toThrow(
      /rev-parse/,
    );
  });

  it('isAncestor holds for a commit and its ancestors, not for a descendant or an unrelated commit, and throws for a commit the clone lacks', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const dir = fixture.state.repoDir;
    const work = (await git(dir, ['rev-parse', 'refs/heads/cms/work'])).trim();
    const tree = (await git(dir, ['rev-parse', `${work}^{tree}`])).trim();
    // A child of cms/work, and a commit with no parent: the two commits that are not an ancestor of cms/work's head.
    const child = (
      await git(dir, ['commit-tree', tree, '-p', work, '-m', 'child'])
    ).trim();
    const unrelated = (
      await git(dir, ['commit-tree', tree, '-m', 'unrelated'])
    ).trim();
    await repo.locked('check', async (tx) => {
      expect(await tx.isAncestor(work, work)).toBe(true);
      expect(await tx.isAncestor(work, child)).toBe(true);
      expect(await tx.isAncestor(child, work)).toBe(false);
      expect(await tx.isAncestor(unrelated, work)).toBe(false);
      await expect(tx.isAncestor('a'.repeat(40), work)).rejects.toBeInstanceOf(
        GitError,
      );
    });
  });

  it('overwrittenSince reads the CMS-Overwrote trailers of the saves that origin lacks, and the newest value wins', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'save');
    await git(fixture.state.repoDir, [
      'commit',
      '--allow-empty',
      '--message',
      'reapply one',
      '--trailer',
      'CMS-Overwrote: notes/a 1111111',
      '--trailer',
      'CMS-Overwrote: notes/x y 2222222',
    ]);
    await git(fixture.state.repoDir, [
      'commit',
      '--allow-empty',
      '--message',
      'reapply two',
      '--trailer',
      'CMS-Overwrote: notes/a 3333333',
    ]);
    await expect(repo.overwrittenSince()).resolves.toEqual(
      new Map([
        ['notes/a', '3333333'],
        ['notes/x y', '2222222'],
      ]),
    );
  });

  it('overwrittenSince is empty when no save is ahead of origin', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(repoOf(fixture).overwrittenSince()).resolves.toEqual(
      new Map(),
    );
  });
});

describe('openRepo: committedFiles', () => {
  it.each([
    ['.', ['README.md', 'notes/a.md', 'notes/b.md', 'notes/c.md']],
    ['site', ['../README.md', 'notes/a.md', 'notes/b.md', 'notes/c.md']],
  ])(
    'with the site at %s, lists the files of cms/work from the site folder, not the files of the disk',
    async (siteDir, expected) => {
      const fixture = await fixtureIn(await newRoot(), siteDir);
      const repo = repoOf(fixture);
      await edit(fixture, 'notes/c.md', 'gamma\n');
      await save(repo, ['notes/c.md'], 'save');
      await edit(fixture, 'notes/d.md', 'not committed\n');
      await rm(join(fixture.state.siteFolder, 'notes/a.md'));
      const files = [...(await repo.committedFiles())];
      for (const file of expected) expect(files).toContain(file);
      expect(files).not.toContain('notes/d.md');
    },
  );
});

describe('parseOverwrote', () => {
  it('splits each value at its last space, so a key may hold spaces', () => {
    expect(parseOverwrote('pages/My Post 1234abcd\n')).toEqual(
      new Map([['pages/My Post', '1234abcd']]),
    );
  });

  it('skips a line with no key, no sha, or no space at all', () => {
    expect(parseOverwrote('nosha\n 1234abcd\npages/a \n\n')).toEqual(new Map());
  });

  it('keeps the later line for a key that repeats, across and within commits', () => {
    expect(
      parseOverwrote('blog/a 1111\nblog/b 2222\nblog/a 3333\nblog/a 4444\n'),
    ).toEqual(
      new Map([
        ['blog/a', '4444'],
        ['blog/b', '2222'],
      ]),
    );
  });

  it('drops a key whose later line cancels its mark, and keeps a mark made after that', () => {
    expect(
      parseOverwrote(
        `blog/a 1111\nblog/b 2222\n${cancelOverwroteTrailer('blog/a').replace('CMS-Overwrote: ', '')}\nblog/b -\nblog/b 3333\n`,
      ),
    ).toStrictEqual(new Map([['blog/b', '3333']]));
  });

  it('reads empty output as no trailers', () => {
    expect(parseOverwrote('')).toEqual(new Map());
  });
});

describe('openRepo: changedPaths', () => {
  it('lists created, modified and deleted paths relative to the site, and leaves out paths outside it', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await rm(join(fixture.state.siteFolder, 'notes/b.md'));
    await edit(fixture, 'notes/c.md', 'gamma\n');
    await save(repo, ['notes/a.md', 'notes/b.md', 'notes/c.md'], 'save');
    await writeFile(join(fixture.state.repoDir, 'README.md'), 'root 2\n');
    await git(fixture.state.repoDir, [
      'commit',
      '--all',
      '--message',
      'readme',
    ]);
    const changed: ChangedPath[] = await repo.changedPaths();
    expect(changed).toEqual([
      { path: 'notes/a.md', status: 'modified' },
      { path: 'notes/b.md', status: 'deleted' },
      { path: 'notes/c.md', status: 'created' },
    ]);
  });

  it('with the site at the repo root, returns the paths without a prefix', async () => {
    const fixture = await fixtureIn(await newRoot(), '.');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'save');
    await expect(repo.changedPaths()).resolves.toEqual([
      { path: 'notes/a.md', status: 'modified' },
    ]);
  });

  it('does not report a new upstream commit as reversed edits (merge-base diff)', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'save');
    // Someone else pushes a new file to main, then this clone fetches it.
    const other = join(root, 'other');
    await git(root, ['clone', fixture.config.remote, other]);
    await writeFiles(other, { 'site/notes/z.md': 'zeta\n' });
    await git(other, ['add', '--all']);
    await git(other, ['commit', '--message', 'upstream']);
    await git(other, ['push', 'origin', 'HEAD:main']);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await expect(repo.changedPaths()).resolves.toEqual([
      { path: 'notes/a.md', status: 'modified' },
    ]);
  });

  it('with a commit, lists what differs between it and cms/work, published saves included', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const built = await repo.revParse(WORK);
    await edit(fixture, 'notes/c.md', 'gamma\n');
    await save(repo, ['notes/c.md'], 'save');
    await git(fixture.state.repoDir, ['push', 'origin', `${WORK}:main`]);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await expect(repo.changedPaths()).resolves.toEqual([]);
    await expect(repo.changedPaths(built)).resolves.toEqual([
      { path: 'notes/c.md', status: 'created' },
    ]);
    await expect(repo.changedPaths('0'.repeat(40))).rejects.toThrow(GitError);
    await expect(repo.changedPaths('--output=x')).rejects.toThrow();
  });

  it('with a commit that cms/work has not reached, lists what cms/work still holds', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site');
    const repo = repoOf(fixture);
    const other = join(root, 'other');
    await git(root, ['clone', fixture.config.remote, other]);
    await rm(join(other, 'site/notes/b.md'));
    await git(other, ['commit', '--all', '--message', 'upstream delete']);
    await git(other, ['push', 'origin', 'HEAD:main']);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await expect(
      repo.changedPaths(await repo.revParse('origin/main')),
    ).resolves.toEqual([{ path: 'notes/b.md', status: 'created' }]);
  });

  it('a changeset reader keeps the origin tip it was taken at, when origin moves on', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'save');
    const reader = await repo.changesetReader();
    // origin's main moves to cms/work's head: a live read would see no change, the reader still sees a.md.
    await git(fixture.state.repoDir, ['push', 'origin', `${WORK}:main`]);
    await git(fixture.state.repoDir, ['fetch', 'origin']);
    await expect(repo.changedPaths()).resolves.toEqual([]);
    await expect(reader.changedPaths()).resolves.toEqual([
      { path: 'notes/a.md', status: 'modified' },
    ]);
  });
});

describe('parseNameStatus', () => {
  it('reads each status letter, strips the site folder, and maps a type change to modified', () => {
    expect(
      parseNameStatus(
        'M\0site/a.md\0A\0site/b.md\0D\0site/c.md\0T\0site/d.md\0',
        'site',
      ),
    ).toEqual([
      { path: 'a.md', status: 'modified' },
      { path: 'b.md', status: 'created' },
      { path: 'c.md', status: 'deleted' },
      { path: 'd.md', status: 'modified' },
    ]);
  });

  it('with the scope ".", strips nothing', () => {
    expect(parseNameStatus('A\0x/y.md\0', '.')).toEqual([
      { path: 'x/y.md', status: 'created' },
    ]);
  });

  it('an empty diff gives an empty list', () => {
    expect(parseNameStatus('', 'site')).toEqual([]);
  });

  it('an unknown status letter throws, rather than guessing', () => {
    expect(() => parseNameStatus('U\0site/a.md\0', 'site')).toThrow(
      new Error('git diff gave an unexpected status "U"'),
    );
  });
});

describe('parseRenames', () => {
  it('pairs a rename source with its destination, strips the site folder, and skips the other statuses', () => {
    expect(
      parseRenames(
        'A\0site/x.md\0R086\0site/b.md\0site/c.md\0D\0site/y.md\0',
        'site',
      ),
    ).toEqual(new Map([['b.md', 'c.md']]));
  });

  it('with the scope ".", strips nothing', () => {
    expect(parseRenames('R100\0x/y.md\0z.md\0', '.')).toEqual(
      new Map([['x/y.md', 'z.md']]),
    );
  });

  it('leaves out a rename whose source is outside the site folder, or only named like the folder', () => {
    expect(parseRenames('R100\0other/a.md\0site/b.md\0', 'site')).toEqual(
      new Map(),
    );
    expect(parseRenames('R100\0sitefoo/a.md\0site/b.md\0', 'site')).toEqual(
      new Map(),
    );
  });

  it('gives a destination outside the site folder as a path up from it', () => {
    expect(parseRenames('R100\0site/a.md\0other/b.md\0', 'site')).toEqual(
      new Map([['a.md', '../other/b.md']]),
    );
  });

  it('goes up one folder for each folder of a nested site', () => {
    expect(parseRenames('R100\0apps/web/a.md\0lib/b.md\0', 'apps/web')).toEqual(
      new Map([['a.md', '../../lib/b.md']]),
    );
  });

  it('an empty diff gives no renames', () => {
    expect(parseRenames('', 'site')).toEqual(new Map());
  });
});

describe('openRepo: showAt', () => {
  it('returns the text at a ref, so a save shows on cms/work and not on origin/main', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await save(repo, ['notes/a.md'], 'save');
    await expect(repo.showAt('cms/work', 'notes/a.md')).resolves.toBe(
      'alpha 2\n',
    );
    await expect(repo.showAt('origin/main', 'notes/a.md')).resolves.toBe(
      'alpha\n',
    );
  });

  it('returns null for a path missing at the ref, and for a folder', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/c.md', 'gamma\n');
    await save(repo, ['notes/c.md'], 'add c');
    await expect(repo.showAt('origin/main', 'notes/c.md')).resolves.toBeNull();
    await expect(repo.showAt('cms/work', 'notes')).resolves.toBeNull();
  });

  it('throws when the ref does not exist', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).showAt('no-such-ref', 'notes/a.md'),
    ).rejects.toMatchObject({
      name: 'GitError',
      kind: 'failed',
      message:
        'git ls-tree -z no-such-ref -- site/notes/a.md failed (exit 128)',
    });
  });

  it('refuses a path that leaves the site', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).showAt('cms/work', '../README.md'),
    ).rejects.toMatchObject({
      name: 'GitError',
      kind: 'invalid-argument',
      message: 'invalid path: "../README.md"',
    });
  });
});

describe('openRepo: worktrees', () => {
  it('adds a detached worktree at a ref, and removes it with its record', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    const path = await repo.locked('sync', (tx) =>
      tx.worktreeAdd('origin/main', 'preview'),
    );
    expect(path).toBe(join(fixture.cmsDir, 'demo', 'worktrees', 'preview'));
    expect(await readFile(join(path, 'site', 'notes', 'a.md'), 'utf8')).toBe(
      'alpha\n',
    );
    expect(await git(path, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(
      'HEAD\n',
    );
    expect(await worktreeRecords(fixture)).toBe(2);
    await repo.locked('sync', (tx) => tx.worktreePrune());
    // The folder is still there, so git keeps it.
    expect(await worktreeRecords(fixture)).toBe(2);
    await rm(path, { recursive: true });
    await repo.locked('sync', (tx) => tx.worktreePrune());
    expect(await worktreeRecords(fixture)).toBe(1);
  });

  // A path that fails the relative-path check is a GitError; one that resolves outside the folder is a plain Error.
  it.each([
    [
      '..',
      {
        name: 'GitError',
        kind: 'invalid-argument',
        message: 'invalid path: ".."',
      },
    ],
    [
      '../escape',
      {
        name: 'GitError',
        kind: 'invalid-argument',
        message: 'invalid path: "../escape"',
      },
    ],
    [
      '/tmp/escape',
      {
        name: 'GitError',
        kind: 'invalid-argument',
        message: 'invalid path: "/tmp/escape"',
      },
    ],
    [
      '-x',
      {
        name: 'GitError',
        kind: 'invalid-argument',
        message: 'invalid path: "-x"',
      },
    ],
    [
      '.',
      {
        name: 'Error',
        message:
          'worktree "." must be one folder directly inside the worktrees folder',
      },
    ],
    [
      'a/b',
      {
        name: 'Error',
        message:
          'worktree "a/b" must be one folder directly inside the worktrees folder',
      },
    ],
  ])('refuses the folder %j', async (dir, expected) => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).locked('sync', (tx) =>
        tx.worktreeAdd('origin/main', dir),
      ),
    ).rejects.toMatchObject(expected);
  });

  it('refuses a ref that starts with a dash, and makes no folder', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).locked('sync', (tx) => tx.worktreeAdd('-x', 'preview')),
    ).rejects.toMatchObject({ name: 'GitError', kind: 'invalid-argument' });
    await expect(
      stat(join(fixture.cmsDir, 'demo', 'worktrees', 'preview')),
    ).rejects.toThrow('ENOENT');
  });
});

describe('openRepo: the lock', () => {
  it('two saves racing for the lock run one after the other, in arrival order', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    await edit(fixture, 'notes/b.md', 'beta 2\n');
    await Promise.all([
      save(repo, ['notes/a.md'], 'first'),
      save(repo, ['notes/b.md'], 'second'),
    ]);
    expect(await git(fixture.state.repoDir, ['log', '--format=%s', '-2'])).toBe(
      'second\nfirst\n',
    );
  });

  it('releases the lock when the work throws', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture);
    await expect(
      repo.locked('save', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow(new Error('boom'));
    await expect(repo.locked('save', async () => 'next ran')).resolves.toBe(
      'next ran',
    );
  });

  it('a waiter that waits past the timeout gets a LockTimeoutError that names the holder', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    const repo = repoOf(fixture, createMutex({ timeoutMs: 20 }));
    const gate = deferred();
    const holding = repo.locked('publish', () => gate.promise);
    await expect(
      repo.locked('save', async () => 'never'),
    ).rejects.toMatchObject({
      name: 'LockTimeoutError',
      holder: 'publish',
      message:
        'Timed out after 20 ms waiting for the repo lock, which publish holds.',
    });
    gate.resolve();
    await holding;
  });
});

describe('openRepo: showAt refs', () => {
  it('refuses a ref that starts with a dash before git sees it', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await expect(
      repoOf(fixture).showAt('-x', 'notes/a.md'),
    ).rejects.toMatchObject({
      name: 'GitError',
      kind: 'invalid-argument',
    });
  });
});

// Pushes one commit to `remote` from a second clone in `root`. `edit` changes that clone's files before the commit.
async function pushFrom(
  root: string,
  remote: string,
  edit: (dir: string) => Promise<void>,
): Promise<string> {
  const dir = await cloneRemote(remote, join(root, 'second'));
  await edit(dir);
  await git(dir, ['add', '--all']);
  await git(dir, ['commit', '--message', 'upstream change']);
  await git(dir, ['push', 'origin', 'HEAD']);
  return (await git(dir, ['rev-parse', 'HEAD'])).trim();
}

// The extra files of a sync test's site: a content.config.ts, a build-time theme and an image.
function syncFiles(): Record<string, string> {
  return {
    'site/content.config.ts': 'export default {};\n',
    'site/src/config/theme.json': '{"color":"red"}\n',
    'site/src/assets/logo.png': 'logo v1\n',
  };
}

// The documents of the sync tests' bundle: two content documents (the notes) and the build-time theme.
function syncDocuments(): Record<string, string | boolean>[] {
  const revision = '0123456789abcdef';
  return [
    {
      key: 'notes/a',
      file: 'notes/a.md',
      format: 'md',
      buildTime: false,
      revision,
    },
    {
      key: 'notes/b',
      file: 'notes/b.md',
      format: 'md',
      buildTime: false,
      revision,
    },
    {
      key: 'data:src/config/theme.json',
      file: 'src/config/theme.json',
      format: 'json',
      buildTime: true,
      revision,
    },
  ];
}

// A store over a bundle whose bundle.json names `siteCommit` (null for none) and whose documents are the sync ones.
async function bundleOf(siteCommit: string | null): Promise<BundleStore> {
  const dir = await bundleFolder({
    'bundle.json': `${JSON.stringify({ bundleId: 'fixture-2026-11-03', siteCommit, protocolVersion: 2, schemaVersion: 2, astroVersion: '7.4.2', builtAt: '2026-11-04T03:42:22.323Z' }, null, 2)}\n`,
    'documents.json': JSON.stringify(syncDocuments()),
  });
  return createBundleStore(directoryBundleSource(dir));
}

// Runs `tx.fetch` under the lock. `exec` replaces the git runner, and `fixture` may carry another config.
function syncOf(
  fixture: Fixture,
  bundles: BundleStore,
  exec?: ExecFn,
): Promise<FetchResult> {
  const repo = openRepo(exec === undefined ? fixture : { ...fixture, exec });
  return repo.locked('sync', (tx) => tx.fetch(bundles));
}

// A git runner that fails each call whose arguments include `word` with the fields of `failure`, and runs every
// other call for real.
function failing(word: string, failure: Record<string, unknown>): ExecFn {
  return (file, args, options) =>
    args.includes(word)
      ? Promise.reject(Object.assign(new Error('git failed'), failure))
      : realExec(file, args, options);
}

describe('openRepo: fetch', () => {
  afterEach(async () => {
    await removeBundleFolders();
  });

  it('reports no change, and no reapply, when origin has not moved since the bundle', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const seed = await headOf(fixture);
    await expect(syncOf(fixture, await bundleOf(seed))).resolves.toEqual({
      ok: true,
      upstream: seed,
      reapply: false,
      change: 'none',
      paths: [],
    });
  });

  it('is content-only for a push that edits a content document, and reapply is true', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'site/notes/a.md': 'alpha, edited\n' }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'content-only',
      paths: [{ path: 'site/notes/a.md', status: 'modified' }],
    });
  });

  it('is code for a push that edits content.config.ts', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, {
        'site/content.config.ts': 'export default { edited: true };\n',
      }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'site/content.config.ts', status: 'modified' }],
    });
  });

  it('is code for a push that edits theme.json, a build-time document', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'site/src/config/theme.json': '{"color":"blue"}\n' }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'site/src/config/theme.json', status: 'modified' }],
    });
  });

  it('is code for a push that adds a document', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'site/notes/new.md': 'new\n' }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'site/notes/new.md', status: 'created' }],
    });
  });

  it('is code for a push that deletes a content document', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      rm(join(dir, 'site/notes/b.md')),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'site/notes/b.md', status: 'deleted' }],
    });
  });

  it('is code for a push that changes an image', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'site/src/assets/logo.png': 'logo v2\n' }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'site/src/assets/logo.png', status: 'modified' }],
    });
  });

  it('is code for a push outside the site folder', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'README.md': 'root, edited\n' }),
    );
    await expect(syncOf(fixture, bundles)).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [{ path: 'README.md', status: 'modified' }],
    });
  });

  it('never gives a siteCommit that starts with a dash to git, and reads the change as code', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const calls: string[][] = [];
    const recording: ExecFn = (file, args, options) => {
      calls.push([...args]);
      return realExec(file, args, options);
    };
    // The bundle parser refuses this value, so the store is replaced to reach the git call.
    const bundle: Bundle = {
      identity: {
        bundleId: 'fixture-2026-11-03',
        siteCommit: '--output=poisoned',
        protocolVersion: 2,
        schemaVersion: 2,
        astroVersion: '7.4.2',
        builtAt: '2026-11-04T03:42:22.323Z',
      },
      documents: new Map(),
      collections: new Map(),
      routes: [],
      images: [],
    };
    const bundles: BundleStore = { current: () => Promise.resolve(bundle) };
    await expect(syncOf(fixture, bundles, recording)).resolves.toEqual({
      ok: true,
      upstream: await headOf(fixture),
      reapply: false,
      change: 'code',
      paths: [],
    });
    // runGit puts `-c <setting>` before the command, so the command is not always the first argument.
    expect(calls.filter((args) => args.includes('diff'))).toStrictEqual([]);
  });

  it('is code when the bundle has no commit (siteCommit null), even with no change', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const seed = await headOf(fixture);
    await expect(syncOf(fixture, await bundleOf(null))).resolves.toEqual({
      ok: true,
      upstream: seed,
      reapply: false,
      change: 'code',
      paths: [],
    });
  });

  it('is code when the bundle commit is missing from the clone', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const seed = await headOf(fixture);
    await expect(
      syncOf(fixture, await bundleOf('f'.repeat(40))),
    ).resolves.toEqual({
      ok: true,
      upstream: seed,
      reapply: false,
      change: 'code',
      paths: [],
    });
  });

  it('is code when the diff against the bundle commit fails', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
      writeFiles(dir, { 'site/notes/a.md': 'alpha, edited\n' }),
    );
    await expect(
      syncOf(
        fixture,
        bundles,
        failing('diff', { code: 128, stderr: 'fatal: bad revision\n' }),
      ),
    ).resolves.toEqual({
      ok: true,
      upstream: pushed,
      reapply: true,
      change: 'code',
      paths: [],
    });
  });

  it('is code when there is no bundle', async () => {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site', syncFiles());
    const seed = await headOf(fixture);
    const empty = join(root, 'no-bundle');
    await mkdir(empty);
    await expect(
      syncOf(fixture, createBundleStore(directoryBundleSource(empty))),
    ).resolves.toEqual({
      ok: true,
      upstream: seed,
      reapply: false,
      change: 'code',
      paths: [],
    });
  });

  it('is code when the bundle cannot be read', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const seed = await headOf(fixture);
    const dir = await bundleFolder({ 'documents.json': 'not json' });
    await expect(
      syncOf(fixture, createBundleStore(directoryBundleSource(dir))),
    ).resolves.toEqual({
      ok: true,
      upstream: seed,
      reapply: false,
      change: 'code',
      paths: [],
    });
  });

  it('is a sync error when the bundle store fails with something that is not a bundle error', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    await expect(
      syncOf(
        fixture,
        createBundleStore({
          current: () => Promise.reject(new Error('disk gone')),
        }),
      ),
    ).resolves.toEqual({
      ok: false,
      syncError: { kind: 'failed', message: 'disk gone' },
    });
  });

  it('is a sync error, not a throw, when origin cannot be reached', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    await expect(
      syncOf(
        fixture,
        bundles,
        failing('fetch', {
          code: 128,
          stderr:
            'fatal: unable to access: Could not resolve host: github.com\n',
        }),
      ),
    ).resolves.toEqual({
      ok: false,
      syncError: {
        kind: 'failed',
        message:
          'git fetch --no-auto-gc --no-auto-maintenance origin failed (exit 128): fatal: unable to access: Could not resolve host: github.com',
      },
    });
  });

  it('is a sync error when the fetch times out at the 60 s default', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    await expect(
      syncOf(fixture, bundles, failing('fetch', { killed: true, code: null })),
    ).resolves.toEqual({
      ok: false,
      syncError: {
        kind: 'failed',
        message:
          'git fetch --no-auto-gc --no-auto-maintenance origin timed out after 60000 ms',
      },
    });
  });

  it('keeps the auth kind of ensureRepo, and redacts the remote', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site', syncFiles());
    const bundles = await bundleOf(await headOf(fixture));
    const github = {
      ...fixture,
      config: {
        ...fixture.config,
        remote: 'https://user:secret@github.com/owner/repo.git',
      },
    };
    await expect(
      syncOf(
        github,
        bundles,
        failing('fetch', {
          code: 128,
          stderr:
            "fatal: Authentication failed for 'https://github.com/owner/repo.git/'\n",
        }),
      ),
    ).resolves.toEqual({
      ok: false,
      syncError: {
        kind: 'auth-failed',
        message:
          "Git could not sign in to https://github.com/owner/repo.git. Check the machine's git credential helper or SSH key.",
      },
    });
    await expect(
      syncOf(
        { ...github, signIn: 'GIT_TOKEN' },
        bundles,
        failing('fetch', {
          code: 128,
          stderr:
            "fatal: Authentication failed for 'https://github.com/owner/repo.git/'\n",
        }),
      ),
    ).resolves.toMatchObject({
      syncError: {
        message:
          'Git could not sign in to https://github.com/owner/repo.git. Check GIT_TOKEN.',
      },
    });
  });
});

// The re-apply. The site is `site`: two JSON documents (authors/ana, pages/home) and a `file()` file
// of two testimonials. The bundle describes them. The clone's cms/work starts at the seed commit, on main.
const ANA = 'src/content/authors/ana.json';
const HOME = 'src/content/pages/home.json';
const TESTIMONIALS = 'src/content/testimonials.json';
// A document the CMS creates (not in the bundle), which the developer also adds upstream.
const BO = 'src/content/authors/bo.json';
const PNG_HERO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]);

// The bundle's documents and collections. Its other files come from the fixture bundle.
const REAPPLY_DOCUMENTS = [
  {
    key: 'authors/ana',
    file: ANA,
    format: 'json',
    buildTime: false,
    revision: 'x',
  },
  {
    key: 'pages/home',
    file: HOME,
    format: 'json',
    buildTime: false,
    revision: 'x',
  },
  {
    key: 'testimonials/a',
    file: TESTIMONIALS,
    format: 'json',
    entryKey: 'a',
    buildTime: false,
    revision: 'x',
  },
  {
    key: 'testimonials/b',
    file: TESTIMONIALS,
    format: 'json',
    entryKey: 'b',
    buildTime: false,
    revision: 'x',
  },
];
const REAPPLY_COLLECTIONS = {
  authors: {
    loader: { kind: 'glob', pattern: '**/*.json', base: 'src/content/authors' },
  },
  pages: {
    loader: { kind: 'glob', pattern: '**/*.json', base: 'src/content/pages' },
  },
  testimonials: { loader: { kind: 'file', pattern: TESTIMONIALS } },
};

// A store over the bundle above, with a new bundle id. `documents` replaces the bundle's documents, as a rebuild does.
async function reapplyBundles(
  documents: readonly object[] = REAPPLY_DOCUMENTS,
): Promise<BundleStore> {
  const dir = await bundleFolder({
    'bundle.json': `${JSON.stringify({ bundleId: 'reapply-2026-11-08', siteCommit: null, protocolVersion: 2, schemaVersion: 2, astroVersion: '7.4.2', builtAt: '2026-11-08T00:00:00.000Z' }, null, 2)}\n`,
    'documents.json': JSON.stringify(documents),
    'schema.json': JSON.stringify(REAPPLY_COLLECTIONS),
  });
  return createBundleStore(directoryBundleSource(dir));
}

// The site with its documents and an image, and the bundle that describes them.
async function reapplySite(
  root: string,
): Promise<{ fixture: Fixture; bundles: BundleStore }> {
  const fixture = await fixtureIn(root, 'site', {
    'site/src/content/authors/ana.json': `${JSON.stringify({ name: 'Ana', city: 'Lisbon' }, null, 2)}\n`,
    'site/src/content/pages/home.json': `${JSON.stringify({ title: 'Home' }, null, 2)}\n`,
    'site/src/content/testimonials.json': `${JSON.stringify(
      [
        { id: 'a', text: 'Alpha' },
        { id: 'b', text: 'Beta' },
      ],
      null,
      2,
    )}\n`,
    'site/src/assets/uploads/old.png': 'old image\n',
  });
  return { fixture, bundles: await reapplyBundles() };
}

// Writes a site file as the CMS does (the working copy) and saves it on cms/work. `text` null deletes the file.
async function cmsWrite(
  fixture: Fixture,
  repo: Repo,
  file: string,
  text: string | null,
  message: string,
): Promise<string | null> {
  const target = join(fixture.state.siteFolder, file);
  if (text === null) await rm(target);
  else await writeFile(target, text);
  return save(repo, [file], message);
}

// Commits and pushes a developer's change: `files` (repo paths) are written, or removed when the text is null. The
// developer's clone is made once per test. Resolves with the pushed commit.
async function pushAsDeveloper(
  root: string,
  files: Record<string, string | null>,
  message: string,
): Promise<string> {
  const dir = join(root, 'developer');
  if ((await stat(dir).catch(() => null)) === null)
    await cloneRemote(join(root, 'remote.git'), dir);
  for (const [file, text] of Object.entries(files)) {
    const target = join(dir, file);
    if (text === null) await rm(target);
    else {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }
  }
  await git(dir, ['add', '--all']);
  await git(dir, ['commit', '--message', message]);
  await git(dir, ['push', 'origin', 'HEAD']);
  return (await git(dir, ['rev-parse', 'HEAD'])).trim();
}

// A sync as its callers run it: fetch under the lock, then re-apply on the upstream it found. `reapplyExec` replaces
// git for the re-apply only. Resolves with the upstream, the new tip of cms/work and the renamed documents.
async function syncAndReapply(
  fixture: Fixture,
  bundles: BundleStore,
  reapplyExec?: ExecFn,
): Promise<{
  upstream: string;
  tip: string;
  renamed: ReapplyResult['renamed'];
}> {
  const sync = await openRepo(fixture).locked('sync', (tx) =>
    tx.fetch(bundles),
  );
  if (!sync.ok) throw new Error(sync.syncError.message);
  const reapplier = openRepo(
    reapplyExec === undefined ? fixture : { ...fixture, exec: reapplyExec },
  );
  const result = await reapplier.locked('reapply', (tx) =>
    tx.reapply(sync.upstream, bundles),
  );
  return {
    upstream: sync.upstream,
    tip: result.tip,
    renamed: result.renamed,
  };
}

// The text of a site file at cms/work.
async function workText(fixture: Fixture, file: string): Promise<string> {
  return git(fixture.state.repoDir, [
    'show',
    `${WORK}:${posix.join(fixture.config.siteDir, file)}`,
  ]);
}

// Whether a site file exists at cms/work.
async function workHas(fixture: Fixture, file: string): Promise<boolean> {
  const listed = await git(fixture.state.repoDir, [
    'ls-tree',
    '--name-only',
    WORK,
    '--',
    posix.join(fixture.config.siteDir, file),
  ]);
  return listed.trim() !== '';
}

// The first parent of cms/work.
async function parentOf(fixture: Fixture): Promise<string> {
  return (await git(fixture.state.repoDir, ['rev-parse', `${WORK}^`])).trim();
}

// Every ref under refs/heads/cms/ in the clone, sorted by git.
async function cmsRefs(fixture: Fixture): Promise<string[]> {
  const listed = await git(fixture.state.repoDir, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads/cms/',
  ]);
  return listed.split('\n').filter((ref) => ref !== '');
}

describe('openRepo: reapply', () => {
  it('re-applies a save on a developer edit to another document, in one commit and with no leftover refs', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const { upstream, tip } = await syncAndReapply(fixture, bundles);
    expect(upstream).toBe(pushed);
    expect(tip).toBe(await headOf(fixture));
    expect(await parentOf(fixture)).toBe(pushed);
    expect(JSON.parse(await workText(fixture, ANA))).toEqual({
      name: 'Ana M.',
      city: 'Lisbon',
    });
    expect(await workText(fixture, HOME)).toBe('{"title":"Hello"}\n');
    // The working copy is moved too, not only the branch.
    expect(await readFile(join(fixture.state.siteFolder, HOME), 'utf8')).toBe(
      '{"title":"Hello"}\n',
    );
    expect(await repo.overwrittenSince()).toEqual(new Map());
    expect(await cmsRefs(fixture)).toEqual(['refs/heads/cms/work']);
  });

  it('joins a saved document with a developer edit to another field of it, and records nothing', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const pushed = await pushAsDeveloper(
      root,
      {
        'site/src/content/authors/ana.json': '{"name":"Ana","city":"Porto"}\n',
      },
      'dev: city',
    );
    await syncAndReapply(fixture, bundles);
    expect(await parentOf(fixture)).toBe(pushed);
    expect(await workText(fixture, ANA)).toBe(
      '{"name":"Ana M.","city":"Porto"}\n',
    );
    expect(await repo.overwrittenSince()).toEqual(new Map());
    expect(await repo.askedSince()).toEqual(new Map());
    // The commit the join sits on is the base of the next one, so a later edit of the city is upstream's change again.
    await pushAsDeveloper(
      root,
      {
        'site/src/content/authors/ana.json': '{"name":"Ana","city":"Faro"}\n',
      },
      'dev: city again',
    );
    await syncAndReapply(fixture, bundles);
    expect(await workText(fixture, ANA)).toBe(
      '{"name":"Ana M.","city":"Faro"}\n',
    );
    expect(await repo.overwrittenSince()).toEqual(new Map());
  });

  it('keeps the saved value of a field both changed, and carries the field until upstream has that value', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    const ana = (name: string, city: string) =>
      `${JSON.stringify({ name, city })}\n`;
    const push = (text: string) =>
      pushAsDeveloper(
        root,
        { 'site/src/content/authors/ana.json': text },
        'dev: ana',
      );
    await cmsWrite(fixture, repo, ANA, ana('Mine', 'Lisbon'), 'save ana');
    const first = await push(ana('Theirs', 'Porto'));
    await syncAndReapply(fixture, bundles);
    expect(await workText(fixture, ANA)).toBe(ana('Mine', 'Porto'));
    const marks = new Map([['authors/ana', first]]);
    const fields = new Map([['authors/ana', [['name']]]]);
    expect(await repo.overwrittenSince()).toEqual(marks);
    expect(await repo.askedSince()).toEqual(fields);

    await push(ana('Theirs', 'Faro'));
    await syncAndReapply(fixture, bundles);
    expect(await workText(fixture, ANA)).toBe(ana('Mine', 'Faro'));
    expect(await repo.overwrittenSince()).toEqual(marks);
    expect(await repo.askedSince()).toEqual(fields);

    await cmsWrite(fixture, repo, ANA, ana('Mine', 'Braga'), 'save city');
    await push(ana('Mine', 'Faro'));
    await syncAndReapply(fixture, bundles);
    expect(await workText(fixture, ANA)).toBe(ana('Mine', 'Braga'));
    expect(await repo.overwrittenSince()).toEqual(new Map());
    expect(await repo.askedSince()).toEqual(new Map());
  });

  it('reads the open fields of marked documents only, and ignores a line it cannot read', async () => {
    const root = await newRoot();
    const { fixture } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      [
        'saved',
        '',
        'CMS-Overwrote: quotes/a: b 1111111',
        'CMS-Overwrote: authors/ana 1111111',
        'CMS-Asked: {"key":"quotes/a: b","fields":[["text"]]}',
        'CMS-Asked: {"key":"authors/ana","fields":',
        'CMS-Asked: {"key":"pages/home","fields":[["title"]]}',
      ].join('\n'),
    );
    expect(await repo.askedSince()).toEqual(
      new Map([['quotes/a: b', [['text']]]]),
    );
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana","city":"Faro"}\n',
      `undo\n\n${cancelOverwroteTrailer('quotes/a: b')}`,
    );
    expect(await repo.askedSince()).toEqual(new Map());
  });

  it('keeps a developer edit to another entry of the same file() file, and the saved entry', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      TESTIMONIALS,
      `${JSON.stringify(
        [
          { id: 'a', text: 'Alpha CMS' },
          { id: 'b', text: 'Beta' },
        ],
        null,
        2,
      )}\n`,
      'save a',
    );
    await pushAsDeveloper(
      root,
      {
        'site/src/content/testimonials.json': `${JSON.stringify(
          [
            { id: 'a', text: 'Alpha' },
            { id: 'b', text: 'Beta dev' },
          ],
          null,
          2,
        )}\n`,
      },
      'dev: b',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, TESTIMONIALS))).toEqual([
      { id: 'a', text: 'Alpha CMS' },
      { id: 'b', text: 'Beta dev' },
    ]);
    expect(await repo.overwrittenSince()).toEqual(new Map());
  });

  it('recreates a document the CMS edited that the developer deleted, and records the overwrite', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/authors/ana.json': null },
      'dev: remove ana',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, ANA))).toEqual({
      name: 'Ana M.',
      city: 'Lisbon',
    });
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['authors/ana', pushed]]),
    );
  });

  it('keeps a document the CMS deleted deleted, though the developer edited it, and records the overwrite', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, HOME, null, 'delete home');
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    await syncAndReapply(fixture, bundles);
    expect(await workHas(fixture, HOME)).toBe(false);
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['pages/home', pushed]]),
    );
  });

  it('writes a saved document into the developer reformatting of its file, in that formatting', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    await pushAsDeveloper(
      root,
      {
        'site/src/content/authors/ana.json': `${JSON.stringify({ name: 'Ana', city: 'Lisbon' }, null, 4)}\n`,
      },
      'dev: reformat',
    );
    await syncAndReapply(fixture, bundles);
    expect(await workText(fixture, ANA)).toBe(
      `${JSON.stringify({ name: 'Ana M.', city: 'Lisbon' }, null, 4)}\n`,
    );
  });

  it('re-applies a save as a no-op when the developer pushed nothing the save touches', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const pushed = await pushAsDeveloper(
      root,
      { 'docs/notes.md': 'notes\n' },
      'dev: notes',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, ANA))).toEqual({
      name: 'Ana M.',
      city: 'Lisbon',
    });
    expect(await parentOf(fixture)).toBe(pushed);
    expect(await repo.overwrittenSince()).toEqual(new Map());
  });

  it('finishes, at start-up, a re-apply that a crash stopped after cms/work-next was made', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const before = await headOf(fixture);
    await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    // The move's reset fails, as if the process stopped after cms/work-next and cms/work-prev were made.
    const crash: ExecFn = (file, args, options) =>
      args.includes('reset')
        ? Promise.reject(new Error('crash'))
        : realExec(file, args, options);
    await expect(syncAndReapply(fixture, bundles, crash)).rejects.toThrow(
      'crash',
    );
    expect(await cmsRefs(fixture)).toEqual([
      'refs/heads/cms/work',
      'refs/heads/cms/work-next',
      'refs/heads/cms/work-prev',
    ]);
    expect(await headOf(fixture)).toBe(before);
    const next = (
      await git(fixture.state.repoDir, [
        'rev-parse',
        'refs/heads/cms/work-next',
      ])
    ).trim();
    await ensureRepo({
      config: fixture.config,
      cmsDir: fixture.cmsDir,
      log: silentLog(),
    });
    expect(await headOf(fixture)).toBe(next);
    expect(await cmsRefs(fixture)).toEqual(['refs/heads/cms/work']);
    expect(JSON.parse(await workText(fixture, ANA))).toEqual({
      name: 'Ana M.',
      city: 'Lisbon',
    });
  });

  it("keeps the first sync's CMS-Overwrote trailer through a second sync", async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const first = await pushAsDeveloper(
      root,
      {
        'site/src/content/authors/ana.json': '{"name":"A.","city":"Porto"}\n',
      },
      'dev: city',
    );
    await syncAndReapply(fixture, bundles);
    const second = await pushAsDeveloper(
      root,
      { 'docs/notes.md': 'later\n' },
      'dev: notes',
    );
    await syncAndReapply(fixture, bundles);
    expect(await parentOf(fixture)).toBe(second);
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['authors/ana', first]]),
    );
  });

  it('recreates a file() file the developer deleted, with only the saved entries', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      TESTIMONIALS,
      `${JSON.stringify(
        [
          { id: 'a', text: 'Alpha CMS' },
          { id: 'b', text: 'Beta' },
        ],
        null,
        2,
      )}\n`,
      'save a',
    );
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/testimonials.json': null },
      'dev: remove testimonials',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, TESTIMONIALS))).toEqual([
      { id: 'a', text: 'Alpha CMS' },
    ]);
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['testimonials/a', pushed]]),
    );
  });

  it('adds a saved entry back when the developer removed it from its file', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      TESTIMONIALS,
      `${JSON.stringify(
        [
          { id: 'a', text: 'Alpha CMS' },
          { id: 'b', text: 'Beta' },
        ],
        null,
        2,
      )}\n`,
      'save a',
    );
    const pushed = await pushAsDeveloper(
      root,
      {
        'site/src/content/testimonials.json': `${JSON.stringify([{ id: 'b', text: 'Beta' }], null, 2)}\n`,
      },
      'dev: drop a',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, TESTIMONIALS))).toEqual([
      { id: 'b', text: 'Beta' },
      { id: 'a', text: 'Alpha CMS' },
    ]);
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['testimonials/a', pushed]]),
    );
  });

  it('leaves a duplicate when the developer renamed a document the CMS edited (an accepted limit)', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, HOME, '{"title":"Home CMS"}\n', 'save home');
    await pushAsDeveloper(
      root,
      {
        'site/src/content/pages/home.json': null,
        'site/src/content/pages/home-2.json': '{"title":"Home"}\n',
      },
      'dev: rename home',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, HOME))).toEqual({
      title: 'Home CMS',
    });
    expect(await workText(fixture, 'src/content/pages/home-2.json')).toBe(
      '{"title":"Home"}\n',
    );
  });

  it('reports a document the developer renamed, from its old file to the new one, and still writes the save at the old path', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    // With the config off, only the explicit `-M` of the re-apply can find the rename.
    await git(fixture.state.repoDir, ['config', 'diff.renames', 'false']);
    await cmsWrite(fixture, repo, HOME, '{"title":"Home CMS"}\n', 'save home');
    await pushAsDeveloper(
      root,
      {
        'site/src/content/pages/home.json': null,
        'site/src/content/pages/home-2.json': '{\n  "title": "Home"\n}\n',
      },
      'dev: rename home',
    );
    const { renamed } = await syncAndReapply(fixture, bundles);
    expect(renamed).toEqual([
      { key: 'pages/home', from: HOME, to: 'src/content/pages/home-2.json' },
    ]);
    expect(JSON.parse(await workText(fixture, HOME))).toEqual({
      title: 'Home CMS',
    });
  });

  it('does not report a rename that comes with a heavy edit, past the 50% similarity of git', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, HOME, '{"title":"Home CMS"}\n', 'save home');
    await pushAsDeveloper(
      root,
      {
        'site/src/content/pages/home.json': null,
        'site/src/content/pages/home-2.json': `${JSON.stringify(
          {
            title: 'Welcome',
            intro: 'A new front page for the spring launch',
            sections: ['hero', 'news', 'events', 'contact'],
            footer: 'All rights reserved',
          },
          null,
          2,
        )}\n`,
      },
      'dev: rewrite home',
    );
    const { renamed } = await syncAndReapply(fixture, bundles);
    expect(renamed).toEqual([]);
  });

  it('reports nothing when the developer edited a saved document without renaming it', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, HOME, '{"title":"Home CMS"}\n', 'save home');
    await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const { renamed } = await syncAndReapply(fixture, bundles);
    expect(renamed).toEqual([]);
  });

  it('reports nothing for a document upstream renamed that the CMS did not save', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    await pushAsDeveloper(
      root,
      {
        'site/src/content/pages/home.json': null,
        'site/src/content/pages/home-2.json': '{\n  "title": "Home"\n}\n',
      },
      'dev: rename home',
    );
    const { renamed } = await syncAndReapply(fixture, bundles);
    expect(renamed).toEqual([]);
  });

  it('restores a saved image from the old tip, and removes an image the save deleted', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    const siteFolder = fixture.state.siteFolder;
    await mkdir(join(siteFolder, 'src/assets/uploads'), { recursive: true });
    await writeFile(join(siteFolder, 'src/assets/uploads/hero.png'), PNG_HERO);
    await rm(join(siteFolder, 'src/assets/uploads/old.png'));
    await save(
      repo,
      ['src/assets/uploads/hero.png', 'src/assets/uploads/old.png'],
      'save images',
    );
    await pushAsDeveloper(root, { 'docs/notes.md': 'notes\n' }, 'dev: notes');
    await syncAndReapply(fixture, bundles);
    const restored = await readFile(
      join(fixture.state.siteFolder, 'src/assets/uploads/hero.png'),
    );
    expect(restored.equals(PNG_HERO)).toBe(true);
    expect(await workHas(fixture, 'src/assets/uploads/old.png')).toBe(false);
  });

  it('restores a saved public image from the old tip, and no other saved file of public/', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    const siteFolder = fixture.state.siteFolder;
    await mkdir(join(siteFolder, 'public/images'), { recursive: true });
    await writeFile(join(siteFolder, 'public/images/hero.png'), PNG_HERO);
    await writeFile(join(siteFolder, 'public/robots.txt'), 'saved\n');
    await save(
      repo,
      ['public/images/hero.png', 'public/robots.txt'],
      'save public files',
    );
    await pushAsDeveloper(root, { 'docs/notes.md': 'notes\n' }, 'dev: notes');
    await syncAndReapply(fixture, bundles);
    const restored = await readFile(join(siteFolder, 'public/images/hero.png'));
    expect(restored.equals(PNG_HERO)).toBe(true);
    expect(await workHas(fixture, 'public/robots.txt')).toBe(false);
  });

  it('moves cms/work to upstream, with no commit, when nothing is saved', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const { tip } = await syncAndReapply(fixture, bundles);
    expect(tip).toBe(pushed);
    expect(await headOf(fixture)).toBe(pushed);
    expect(await cmsRefs(fixture)).toEqual(['refs/heads/cms/work']);
  });

  it('builds the commit in a temporary index under tmp, which is empty again after the move', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const calls: Array<{ args: readonly string[]; env: NodeJS.ProcessEnv }> =
      [];
    const recording: ExecFn = (file, args, options) => {
      calls.push({ args, env: options.env });
      return realExec(file, args, options);
    };
    await syncAndReapply(fixture, bundles, recording);
    const tmp = join(fixture.cmsDir, 'demo', 'tmp');
    const index = calls.find((call) => call.args.includes('read-tree'))?.env
      .GIT_INDEX_FILE;
    expect(index?.startsWith(tmp)).toBe(true);
    expect(
      calls.find((call) => call.args.includes('write-tree'))?.env
        .GIT_INDEX_FILE,
    ).toBe(index);
    // Every call carries the clone's variables, and the call with GIT_INDEX_FILE keeps them beside its own.
    const cloneVars = {
      GIT_DIR: join(fixture.state.repoDir, '.git'),
      GIT_WORK_TREE: fixture.state.repoDir,
    };
    for (const call of calls) expect(call.env).toMatchObject(cloneVars);
    expect(
      calls.find((call) => call.args.includes('read-tree'))?.env,
    ).toMatchObject({ ...cloneVars, GIT_INDEX_FILE: index });
    expect(await readdir(tmp)).toEqual([]);
    // Nothing was deleted, so no removal runs; the saved document is added by the index.
    expect(calls.some((call) => call.args.includes('--force-remove'))).toBe(
      false,
    );
    expect(calls.some((call) => call.args.includes('--add'))).toBe(true);
  });

  it('writes a document the CMS created into its own file, on top of the developer push', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      'src/content/authors/bo.json',
      '{"name":"Bo"}\n',
      'create bo',
    );
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    await syncAndReapply(fixture, bundles);
    expect(
      JSON.parse(await workText(fixture, 'src/content/authors/bo.json')),
    ).toEqual({ name: 'Bo' });
    expect(await parentOf(fixture)).toBe(pushed);
    expect(await repo.overwrittenSince()).toEqual(new Map());
  });

  it('re-applies a document the CMS created that upstream also added, on a second sync before any rebuild', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, BO, '{"name":"Bo"}\n', 'create bo');
    const added = await pushAsDeveloper(
      root,
      { [`site/${BO}`]: '{"name":"Bo, upstream"}\n' },
      'dev: add bo',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, BO))).toEqual({ name: 'Bo' });
    expect(await repo.overwrittenSince()).toEqual(
      new Map([['authors/bo', added]]),
    );
    await cmsWrite(fixture, repo, BO, '{"name":"Bo M."}\n', 'edit bo');
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    await syncAndReapply(fixture, bundles);
    expect(JSON.parse(await workText(fixture, BO))).toEqual({ name: 'Bo M.' });
    expect(await parentOf(fixture)).toBe(pushed);
  });

  it('keeps re-applying a document the CMS created once a rebuild holds it', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, BO, '{"name":"Bo"}\n', 'create bo');
    await pushAsDeveloper(
      root,
      { [`site/${BO}`]: '{"name":"Bo, upstream"}\n' },
      'dev: add bo',
    );
    await syncAndReapply(fixture, bundles);
    const rebuilt = await reapplyBundles([
      ...REAPPLY_DOCUMENTS,
      {
        key: 'authors/bo',
        file: BO,
        format: 'json',
        buildTime: false,
        revision: 'x',
      },
    ]);
    await cmsWrite(fixture, repo, BO, '{"name":"Bo M."}\n', 'edit bo');
    await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    await syncAndReapply(fixture, rebuilt);
    expect(JSON.parse(await workText(fixture, BO))).toEqual({ name: 'Bo M.' });
  });

  it('re-applies a delete of a document the CMS created that upstream also added, on the next sync', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(fixture, repo, BO, '{"name":"Bo"}\n', 'create bo');
    await pushAsDeveloper(
      root,
      { [`site/${BO}`]: '{"name":"Bo, upstream"}\n' },
      'dev: add bo',
    );
    await syncAndReapply(fixture, bundles);
    await cmsWrite(fixture, repo, BO, null, 'delete bo');
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    await syncAndReapply(fixture, bundles);
    expect(await workHas(fixture, BO)).toBe(false);
    expect(await parentOf(fixture)).toBe(pushed);
  });

  it('writes no commit and runs no index edit when nothing is saved', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const calls: Array<{ args: readonly string[] }> = [];
    const recording: ExecFn = (file, args, options) => {
      calls.push({ args });
      return realExec(file, args, options);
    };
    const { tip } = await syncAndReapply(fixture, bundles, recording);
    expect(tip).toBe(pushed);
    expect(calls.some((call) => call.args.includes('commit-tree'))).toBe(false);
    expect(calls.some((call) => call.args.includes('update-index'))).toBe(
      false,
    );
  });

  it('needs no bundle when nothing is saved, and moves cms/work to upstream', async () => {
    const root = await newRoot();
    const { fixture } = await reapplySite(root);
    const pushed = await pushAsDeveloper(
      root,
      { 'site/src/content/pages/home.json': '{"title":"Hello"}\n' },
      'dev: home',
    );
    const none: BundleStore = { current: async () => null };
    const { tip } = await syncAndReapply(fixture, none);
    expect(tip).toBe(pushed);
  });

  it('refuses an upstream that is not a ref name', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    await expect(
      openRepo(fixture).locked('reapply', (tx) => tx.reapply('--all', bundles)),
    ).rejects.toThrow('invalid ref: "--all"');
  });

  it('refuses to re-apply when cms/work is not checked out', async () => {
    const root = await newRoot();
    const { fixture, bundles } = await reapplySite(root);
    await git(fixture.state.repoDir, ['checkout', '--detach']);
    await expect(
      openRepo(fixture).locked('reapply', async (tx) =>
        tx.reapply(await headOf(fixture), bundles),
      ),
    ).rejects.toThrow(
      'HEAD is on HEAD, not cms/work. A re-apply needs cms/work checked out.',
    );
  });

  it('refuses to re-apply saves without a bundle, and leaves cms/work where it was', async () => {
    const root = await newRoot();
    const { fixture } = await reapplySite(root);
    const repo = repoOf(fixture);
    await cmsWrite(
      fixture,
      repo,
      ANA,
      '{"name":"Ana M.","city":"Lisbon"}\n',
      'save ana',
    );
    const before = await headOf(fixture);
    await pushAsDeveloper(root, { 'docs/notes.md': 'notes\n' }, 'dev: notes');
    const none: BundleStore = { current: async () => null };
    await expect(syncAndReapply(fixture, none)).rejects.toThrow(
      'There is no bundle to re-apply the saves on. The saves stay on cms/work.',
    );
    expect(await headOf(fixture)).toBe(before);
  });
});

describe('openRepo: every git call runs in the clone', () => {
  it('gives every call the clone variables, the worktree and blob calls included', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site');
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    const calls: Array<{ args: readonly string[]; env: NodeJS.ProcessEnv }> =
      [];
    const recording: ExecFn = (file, args, options) => {
      calls.push({ args, env: options.env });
      return realExec(file, args, options);
    };
    const repo = openRepo({ ...fixture, exec: recording });
    await save(repo, ['notes/a.md'], 'save a');
    await repo.locked('worktree', async (tx) => {
      await tx.worktreeAdd(WORK, 'wt');
      await tx.worktreePrune();
    });
    await repo.changedPaths();
    await repo.showAt(WORK, 'notes/a.md');
    await repo.mergeBase();
    await repo.overwrittenSince();
    expect(calls.some((call) => call.args.includes('worktree'))).toBe(true);
    expect(calls.some((call) => call.args.includes('cat-file'))).toBe(true);
    const cloneVars = {
      GIT_DIR: join(fixture.state.repoDir, '.git'),
      GIT_WORK_TREE: fixture.state.repoDir,
    };
    for (const call of calls) expect(call.env).toMatchObject(cloneVars);
  });
});

describe('openRepo: site folder with a trailing slash', () => {
  it('strips the trailing slash, so the paths come back site-relative', async () => {
    const fixture = await fixtureIn(await newRoot(), 'site/');
    await edit(fixture, 'notes/a.md', 'alpha 2\n');
    const repo = repoOf(fixture);
    await save(repo, ['notes/a.md'], 'save');
    await expect(repo.changedPaths()).resolves.toEqual([
      { path: 'notes/a.md', status: 'modified' },
    ]);
  });
});

describe('openRepo: publish primitives', () => {
  const MESSAGE = 'cms: publish 1 documents';

  // A fixture whose clone has one save of notes/a.md on cms/work.
  async function savedFixture(): Promise<{
    root: string;
    fixture: Fixture;
    repo: Repo;
    seed: string;
  }> {
    const root = await newRoot();
    const fixture = await fixtureIn(root, 'site');
    const repo = repoOf(fixture);
    const seed = await headOf(fixture);
    await edit(fixture, 'notes/a.md', 'alpha, saved\n');
    await save(repo, ['notes/a.md'], 'cms: save notes/a');
    return { root, fixture, repo, seed };
  }

  const remoteHead = async (fixture: Fixture): Promise<string> =>
    (await git(fixture.config.remote, ['rev-parse', 'main'])).trim();

  describe('hasSavedChanges', () => {
    it('is false on a fresh clone, and true after a save', async () => {
      const root = await newRoot();
      const fixture = await fixtureIn(root, 'site');
      const repo = repoOf(fixture);
      await expect(
        repo.locked('t', (tx) => tx.hasSavedChanges()),
      ).resolves.toBe(false);
      await edit(fixture, 'notes/a.md', 'alpha, saved\n');
      await save(repo, ['notes/a.md'], 'cms: save notes/a');
      await expect(
        repo.locked('t', (tx) => tx.hasSavedChanges()),
      ).resolves.toBe(true);
    });

    it('is false when a later save put the upstream text back: the trees are equal', async () => {
      const { fixture, repo } = await savedFixture();
      await edit(fixture, 'notes/a.md', 'alpha\n');
      await save(repo, ['notes/a.md'], 'cms: save notes/a again');
      await expect(
        repo.locked('t', (tx) => tx.hasSavedChanges()),
      ).resolves.toBe(false);
    });

    it('compares with the commit cms/work sits on, not with a tip that a fetch moved', async () => {
      const root = await newRoot();
      const fixture = await fixtureIn(root, 'site');
      const repo = repoOf(fixture);
      await pushFrom(root, fixture.config.remote, (dir) =>
        writeFiles(dir, { 'site/notes/b.md': 'beta, by a developer\n' }),
      );
      await expect(repo.fetchOrigin()).resolves.toMatchObject({ ok: true });
      // cms/work has no saves: its tree equals its base, though origin's tree differs.
      await expect(
        repo.locked('t', (tx) => tx.hasSavedChanges()),
      ).resolves.toBe(false);
    });
  });

  describe('squash', () => {
    it('answers null when there are no saved changes, and makes no commit', async () => {
      const fixture = await fixtureIn(await newRoot(), 'site');
      const objects = async (): Promise<string> =>
        (await git(fixture.state.repoDir, ['count-objects'])).trim();
      const before = await objects();
      await expect(
        repoOf(fixture).locked('t', (tx) => tx.squash(MESSAGE, AUTHOR)),
      ).resolves.toBeNull();
      await expect(objects()).resolves.toBe(before);
    });

    it('makes one commit: the tree of cms/work, the base as its only parent, the message and the configured author', async () => {
      const { fixture, repo, seed } = await savedFixture();
      await edit(fixture, 'notes/b.md', 'beta, saved\n');
      await save(repo, ['notes/b.md'], 'cms: save notes/b');
      const tip = await headOf(fixture);
      const commit =
        (await repo.locked('t', (tx) => tx.squash(MESSAGE, AUTHOR))) ?? '';
      expect(commit).toMatch(/^[0-9a-f]{40}$/);
      const dir = fixture.state.repoDir;
      await expect(
        git(dir, ['rev-list', '--parents', '-n', '1', commit]),
      ).resolves.toBe(`${commit} ${seed}\n`);
      await expect(git(dir, ['rev-parse', `${commit}^{tree}`])).resolves.toBe(
        await git(dir, ['rev-parse', `${tip}^{tree}`]),
      );
      await expect(
        git(dir, ['log', '-1', '--format=%an|%ae|%cn|%ce|%B', commit]),
      ).resolves.toBe(
        `AnangkeCMS|cms@localhost|AnangkeCMS|cms@localhost|${MESSAGE}\n\n`,
      );
    });

    it('changes no branch, index or file: cms/work and the working copy stay as they were', async () => {
      const { fixture, repo } = await savedFixture();
      const tip = await headOf(fixture);
      await repo.locked('t', (tx) => tx.squash(MESSAGE, AUTHOR));
      await expect(headOf(fixture)).resolves.toBe(tip);
      await expect(
        git(fixture.state.repoDir, ['status', '--porcelain']),
      ).resolves.toBe('');
      await expect(
        git(fixture.state.repoDir, ['branch', '--list']),
      ).resolves.toBe('* cms/work\n  main\n');
    });

    it('keeps a message of several paragraphs as given', async () => {
      const { fixture, repo } = await savedFixture();
      const commit =
        (await repo.locked('t', (tx) =>
          tx.squash('cms: publish 1 documents\n\nsecond paragraph', AUTHOR),
        )) ?? '';
      await expect(
        git(fixture.state.repoDir, ['log', '-1', '--format=%B', commit]),
      ).resolves.toBe('cms: publish 1 documents\n\nsecond paragraph\n\n');
    });

    it('takes the commit cms/work sits on as its parent, not the tip of a ref that a fetch moved', async () => {
      const { root, fixture, repo, seed } = await savedFixture();
      const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
        writeFiles(dir, { 'site/notes/b.md': 'beta, by a developer\n' }),
      );
      await expect(repo.fetchOrigin()).resolves.toMatchObject({
        ok: true,
        upstream: pushed,
      });
      const commit =
        (await repo.locked('t', (tx) => tx.squash(MESSAGE, AUTHOR))) ?? '';
      const parents = await git(fixture.state.repoDir, [
        'log',
        '-1',
        '--format=%P',
        commit,
      ]);
      expect(parents.trim()).toBe(seed);
    });
  });

  describe('push', () => {
    it('pushes the commit to the branch of origin, and origin/<branch> follows', async () => {
      const { fixture, repo } = await savedFixture();
      const result = await repo.locked('t', async (tx) => {
        const commit = await tx.squash(MESSAGE, AUTHOR);
        return { commit, pushed: await tx.push(commit ?? '') };
      });
      expect(result.pushed).toStrictEqual({ ok: true });
      await expect(remoteHead(fixture)).resolves.toBe(result.commit);
      await expect(
        git(fixture.state.repoDir, ['rev-parse', 'origin/main']),
      ).resolves.toBe(`${result.commit}\n`);
    });

    it('gives git exactly `push origin <sha>:refs/heads/<branch>`: no force option, no plus sign', async () => {
      const { fixture } = await savedFixture();
      const calls: string[][] = [];
      const recording: ExecFn = (file, args, options) => {
        calls.push([...args]);
        return realExec(file, args, options);
      };
      const repo = openRepo({ ...fixture, exec: recording });
      const commit = await repo.locked('t', async (tx) => {
        const made = (await tx.squash(MESSAGE, AUTHOR)) ?? '';
        await tx.push(made);
        return made;
      });
      expect(calls.filter((args) => args.includes('push'))).toStrictEqual([
        [
          '-c',
          'protocol.ext.allow=never',
          'push',
          'origin',
          `${commit}:refs/heads/main`,
        ],
      ]);
    });

    it('is a race when the remote moved, and the developer commit stays on the remote', async () => {
      const { root, fixture, repo } = await savedFixture();
      const pushed = await pushFrom(root, fixture.config.remote, (dir) =>
        writeFiles(dir, { 'site/notes/b.md': 'beta, by a developer\n' }),
      );
      const result = await repo.locked('t', async (tx) =>
        tx.push((await tx.squash(MESSAGE, AUTHOR)) ?? ''),
      );
      expect(result).toMatchObject({ ok: false, race: true });
      await expect(remoteHead(fixture)).resolves.toBe(pushed);
    });

    it('is not a race when a hook declines, and the message is the one git gave', async () => {
      const { fixture } = await savedFixture();
      const declined =
        '! [remote rejected] x -> main (pre-receive hook declined)';
      const repo = openRepo({
        ...fixture,
        exec: failing('push', { code: 1, stderr: ` ${declined}\n` }),
      });
      const commit = await headOf(fixture);
      const result = await repo.locked('t', (tx) => tx.push(commit));
      expect(result).toStrictEqual({
        ok: false,
        race: false,
        message: `git push origin ${commit}:refs/heads/main failed (exit 1): ${declined}`,
      });
    });

    it('is not a race for a timeout, which leaves no refusal text', async () => {
      const { fixture } = await savedFixture();
      const repo = openRepo({
        ...fixture,
        exec: failing('push', { killed: true, stderr: '' }),
      });
      const commit = await headOf(fixture);
      await expect(
        repo.locked('t', (tx) => tx.push(commit)),
      ).resolves.toMatchObject({ ok: false, race: false });
    });

    it('hides the credentials of the remote in the message', async () => {
      const { fixture } = await savedFixture();
      const repo = openRepo({
        ...fixture,
        exec: failing('push', {
          code: 128,
          stderr:
            'fatal: unable to access https://user:secret@example.test/r.git\n',
        }),
      });
      const commit = await headOf(fixture);
      const result = await repo.locked('t', (tx) => tx.push(commit));
      expect(result).toMatchObject({ ok: false, race: false });
      expect(JSON.stringify(result)).not.toContain('secret');
    });

    it('refuses a commit that git would read as an option', async () => {
      const { repo } = await savedFixture();
      await expect(
        repo.locked('t', (tx) => tx.push('--force')),
      ).rejects.toThrow('invalid ref: "--force"');
    });
  });

  describe('resetWork', () => {
    it('moves cms/work and the working copy to the commit', async () => {
      const { fixture, repo } = await savedFixture();
      const commit = await repo.locked('t', async (tx) => {
        const made = (await tx.squash(MESSAGE, AUTHOR)) ?? '';
        await tx.push(made);
        await tx.resetWork(made);
        return made;
      });
      await expect(headOf(fixture)).resolves.toBe(commit);
      await expect(
        git(fixture.state.repoDir, ['status', '--porcelain']),
      ).resolves.toBe('');
      await expect(
        readFile(join(fixture.state.siteFolder, 'notes/a.md'), 'utf8'),
      ).resolves.toBe('alpha, saved\n');
      await expect(repo.changedPaths()).resolves.toStrictEqual([]);
    });

    it('moves cms/work to an older commit too: a changeset that turned out empty goes back to its base', async () => {
      const { fixture, repo, seed } = await savedFixture();
      await repo.locked('t', (tx) => tx.resetWork(seed));
      await expect(headOf(fixture)).resolves.toBe(seed);
      await expect(
        readFile(join(fixture.state.siteFolder, 'notes/a.md'), 'utf8'),
      ).resolves.toBe('alpha\n');
    });

    it('refuses when cms/work is not checked out, and moves nothing', async () => {
      const { fixture, repo, seed } = await savedFixture();
      await git(fixture.state.repoDir, ['checkout', '-b', 'other']);
      await expect(
        repo.locked('t', (tx) => tx.resetWork(seed)),
      ).rejects.toThrow(
        'HEAD is on other, not cms/work. A publish needs cms/work checked out.',
      );
      await expect(
        git(fixture.state.repoDir, ['rev-parse', 'cms/work']),
      ).resolves.not.toBe(`${seed}\n`);
    });

    it('refuses a commit that git would read as an option', async () => {
      const { repo } = await savedFixture();
      await expect(
        repo.locked('t', (tx) => tx.resetWork('--hard')),
      ).rejects.toThrow('invalid ref: "--hard"');
    });
  });
});

// A repo with no checkout: its files are only in git, so a name a Windows working copy cannot hold is still a file of
// `main`, the base of `cms/work`. `files` are normal files; `indexed` are the entries that need no working copy.
async function uncheckedFixtureIn(
  root: string,
  files: Record<string, string>,
  indexed: readonly IndexedEntry[],
): Promise<Fixture> {
  const remote = join(root, 'remote.git');
  const seed = join(root, 'seed');
  const repoDir = join(root, 'clone');
  await git(root, ['init', '--bare', remote]);
  await mkdir(seed);
  await git(seed, ['init']);
  await writeFiles(seed, files);
  // After `add --all`: that command would stage the removal of each indexed entry, which has no file in the working copy.
  await git(seed, ['add', '--all']);
  await indexEntries(root, seed, indexed);
  await git(seed, ['commit', '--message', 'seed']);
  await git(seed, ['remote', 'add', 'origin', remote]);
  await git(seed, ['push', 'origin', 'HEAD:main']);
  await git(root, ['clone', '--no-checkout', remote, repoDir]);
  await git(repoDir, ['update-ref', WORK_REF, 'refs/remotes/origin/main']);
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
  return {
    config,
    cmsDir: join(root, '.cms'),
    state: { repoDir, siteFolder: join(repoDir, 'site'), recovered: false },
  };
}

// A git command of a repo: the command name (after the fixed `-c` option), its arguments and its call options.
interface GitCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: ExecOptions;
}

// `realExec`, with each call written to `calls`.
function recording(calls: GitCall[]): ExecFn {
  return (file, args, options) => {
    calls.push({ command: args[2] ?? '', args, options });
    return realExec(file, args, options);
  };
}

function callsOf(calls: readonly GitCall[], command: string): GitCall[] {
  return calls.filter((call) => call.command === command);
}

// Entries of `main` that a Windows working copy cannot hold: a submodule, a symlink, and names with a space, quotes,
// non-ASCII letters, a tab, a newline, a colon or a star. Also a binary blob and a blob with no final newline.
const ODD_ENTRIES: readonly IndexedEntry[] = [
  { mode: '160000', path: 'site/sub', content: Buffer.from('c'.repeat(40)) },
  { mode: '120000', path: 'site/link', content: Buffer.from('notes/a.md') },
  {
    mode: '100644',
    path: 'site/odd/sp ace "q" é\nnl.md',
    content: Buffer.from('space\n'),
  },
  {
    mode: '100644',
    path: 'site/odd/tab\tname:x',
    content: Buffer.from('tab\n'),
  },
  {
    mode: '100644',
    path: 'site/odd/:magic.md',
    content: Buffer.from('magic\n'),
  },
  {
    mode: '100644',
    path: 'site/odd/star*[x].md',
    content: Buffer.from('star\n'),
  },
  {
    mode: '100644',
    path: 'site/bin.dat',
    content: Buffer.from([0x00, 0x0d, 0x0a, 0xff, 0x0a, 0x00]),
  },
  {
    mode: '100644',
    path: 'site/notes/no-newline.md',
    content: Buffer.from('no final newline'),
  },
];

const SITE_FILES = {
  'site/notes/a.md': 'alpha\n',
  'site/notes/b.md': 'beta\n',
  'README.md': 'root\n',
};

// Every path of the odd entries and some that are not there, as site-relative paths.
const PATHS = [
  'notes/a.md',
  'notes/b.md',
  'notes/new.md',
  'notes',
  'sub',
  'link',
  'missing.md',
  'odd/sp ace "q" é\nnl.md',
  'odd/tab\tname:x',
  'odd/:magic.md',
  'odd/star*[x].md',
  'bin.dat',
  'notes/no-newline.md',
];

function warm(
  repo: Repo,
  ref: string,
  paths: readonly string[],
): Promise<void> {
  return repo.warmAt(ref, paths);
}

describe('openRepo: warmAt', () => {
  it('answers each path as showAtBytes does: a file, a file not in the base, a folder, a submodule, a symlink and a missing path', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const reference = repoOf(fixture);
    const base = await reference.mergeBase();
    const expected = await Promise.all(
      PATHS.map((path) => reference.showAtBytes(base, path)),
    );

    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    await warm(repo, await repo.mergeBase(), PATHS);
    const actual = await Promise.all(
      PATHS.map((path) => repo.showAtBytes(base, path)),
    );
    expect(actual).toStrictEqual(expected);

    const at = (path: string) => actual[PATHS.indexOf(path)];
    expect(String(at('notes/a.md'))).toBe('alpha\n');
    expect(at('notes/new.md')).toBeNull();
    expect(at('notes')).toBeNull();
    expect(at('sub')).toBeNull();
    expect(at('missing.md')).toBeNull();
    expect(String(at('link'))).toBe('notes/a.md');
    // One listing and one batch; the reads after them start no git process.
    expect(callsOf(calls, 'ls-tree')).toHaveLength(1);
    expect(callsOf(calls, 'cat-file')).toHaveLength(1);
  });

  it('reads names with a space, quotes, non-ASCII letters, a tab, a newline, a colon or a star as those names', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const repo = repoOf(fixture);
    const base = await repo.mergeBase();
    const names = [
      'odd/sp ace "q" é\nnl.md',
      'odd/tab\tname:x',
      'odd/:magic.md',
      'odd/star*[x].md',
    ];
    await warm(repo, base, names);
    expect(String(await repo.showAtBytes(base, names[0] ?? ''))).toBe(
      'space\n',
    );
    expect(String(await repo.showAtBytes(base, names[1] ?? ''))).toBe('tab\n');
    expect(String(await repo.showAtBytes(base, names[2] ?? ''))).toBe(
      'magic\n',
    );
    expect(String(await repo.showAtBytes(base, names[3] ?? ''))).toBe('star\n');
  });

  it('returns binary content and content with no final newline byte for byte', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const repo = repoOf(fixture);
    const base = await repo.mergeBase();
    await warm(repo, base, ['bin.dat', 'notes/no-newline.md']);
    expect(await repo.showAtBytes(base, 'bin.dat')).toStrictEqual(
      Buffer.from([0x00, 0x0d, 0x0a, 0xff, 0x0a, 0x00]),
    );
    expect(String(await repo.showAtBytes(base, 'notes/no-newline.md'))).toBe(
      'no final newline',
    );
  });

  it('reads the files in batches of half the cap, and a file bigger than a batch alone', async () => {
    const mebibyte = 'x'.repeat(1024 * 1024);
    const files: Record<string, string> = {
      ...SITE_FILES,
      'site/huge': 'y'.repeat(9 * 1024 * 1024),
    };
    const names: string[] = [];
    for (let at = 0; at < 9; at += 1) {
      files[`site/big/f${at}.bin`] = mebibyte;
      names.push(`big/f${at}.bin`);
    }
    names.push('huge');
    const fixture = await uncheckedFixtureIn(await newRoot(), files, []);
    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    const base = await repo.mergeBase();
    await warm(repo, base, names);
    // Nine 1 MiB files make two batches (8 MiB, then 1 MiB). The 9 MiB file is more than the cap has room for after
    // them, so it is read alone, as showAtBytes reads it: one listing and one `cat-file blob` more.
    expect(callsOf(calls, 'ls-tree')).toHaveLength(2);
    expect(callsOf(calls, 'cat-file')).toHaveLength(3);
    expect(String(await repo.showAtBytes(base, 'big/f8.bin'))).toBe(mebibyte);
  });

  it('stops the batches when the cap has no room left, and reads the files past it one by one', async () => {
    const mebibyte = 'x'.repeat(1024 * 1024);
    const files: Record<string, string> = {};
    const names: string[] = [];
    for (let at = 0; at < 17; at += 1) {
      files[`site/big/f${at}.bin`] = mebibyte;
      names.push(`big/f${at}.bin`);
    }
    const fixture = await uncheckedFixtureIn(await newRoot(), files, []);
    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    const base = await repo.mergeBase();
    await warm(repo, base, names);
    // The cap holds 16 MiB: sixteen files go in two batches (8 MiB each). The seventeenth has no room, so no batch
    // reads its bytes for the cap to drop; it is read alone, as showAtBytes reads it.
    const batchReads = callsOf(calls, 'cat-file').filter((call) =>
      call.args.includes('--batch'),
    );
    expect(batchReads).toHaveLength(2);
    expect(String(await repo.showAtBytes(base, 'big/f16.bin'))).toBe(mebibyte);
  });

  it('lists a long list of paths in parts, each after `--`, and answers as showAtBytes does', async () => {
    const fixture = await uncheckedFixtureIn(await newRoot(), SITE_FILES, []);
    // Forty names of about 700 characters take more than one command line's worth of paths, so they are listed in two parts.
    const long = Array.from(
      { length: 40 },
      (_, at) => `long/${'l'.repeat(690)}-${at}.md`,
    );
    const paths = ['notes/a.md', ...long, 'notes/b.md'];
    const plain = repoOf(fixture);
    const base = await plain.mergeBase();
    const expected = await Promise.all(
      paths.map((path) => plain.showAtBytes(base, path)),
    );

    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    // The reads are kept only for the commit the repo has asked for its merge base.
    await repo.mergeBase();
    await warm(repo, base, paths);
    const listings = callsOf(calls, 'ls-tree');
    expect(listings).toHaveLength(2);
    const listed = listings.flatMap((call) => {
      const named = call.args.slice(call.args.indexOf('--') + 1);
      expect(named.length).toBeGreaterThan(0);
      return named;
    });
    expect([...listed].sort()).toStrictEqual(
      paths.map((path) => `site/${path}`).sort(),
    );
    const actual = await Promise.all(
      paths.map((path) => repo.showAtBytes(base, path)),
    );
    expect(actual).toStrictEqual(expected);
    expect(String(actual[0])).toBe('alpha\n');
    expect(String(actual[paths.length - 1])).toBe('beta\n');
  });

  it('keeps the files of the batches that read, and reads again only the batch that failed', async () => {
    const mebibyte = 'x'.repeat(1024 * 1024);
    const files: Record<string, string> = {};
    const names = ['missing.md'];
    for (let at = 0; at < 9; at += 1) {
      files[`site/big/f${at}.bin`] = mebibyte;
      names.push(`big/f${at}.bin`);
    }
    const fixture = await uncheckedFixtureIn(await newRoot(), files, []);
    const calls: GitCall[] = [];
    const record = recording(calls);
    let batches = 0;
    const exec: ExecFn = (file, args, options) => {
      if (args.includes('--batch')) {
        batches += 1;
        if (batches === 2)
          return Promise.reject(
            Object.assign(new Error('Command failed'), {
              code: 128,
              killed: false,
              stdout: Buffer.alloc(0),
              stderr: 'fatal: unexpected EOF\n',
            }),
          );
      }
      return record(file, args, options);
    };
    const repo = openRepo({ ...fixture, exec });
    const base = await repo.mergeBase();
    // The first batch holds eight files and reads; the second holds the ninth and fails.
    await expect(warm(repo, base, names)).rejects.toMatchObject({
      kind: 'failed',
      exitCode: 128,
    });
    const started = calls.length;
    expect(await repo.showAtBytes(base, 'missing.md')).toBeNull();
    for (let at = 0; at < 8; at += 1)
      expect(String(await repo.showAtBytes(base, `big/f${at}.bin`))).toBe(
        mebibyte,
      );
    // The missing path and the first batch are answered from what was kept: no git call.
    expect(calls).toHaveLength(started);
    expect(String(await repo.showAtBytes(base, 'big/f8.bin'))).toBe(mebibyte);
    expect(calls.length).toBeGreaterThan(started);
  });

  it('keeps a file bigger than a batch that was read before a batch failed, and reads that batch again', async () => {
    const files = {
      'site/huge': 'y'.repeat(9 * 1024 * 1024),
      'site/small.bin': 'z'.repeat(1024 * 1024),
    };
    const fixture = await uncheckedFixtureIn(await newRoot(), files, []);
    const calls: GitCall[] = [];
    const record = recording(calls);
    const exec: ExecFn = (file, args, options) => {
      if (args.includes('--batch'))
        return Promise.reject(
          Object.assign(new Error('Command failed'), {
            code: 128,
            killed: false,
            stdout: Buffer.alloc(0),
            stderr: 'fatal: unexpected EOF\n',
          }),
        );
      return record(file, args, options);
    };
    const repo = openRepo({ ...fixture, exec });
    const base = await repo.mergeBase();
    // The huge file is read alone, as its own read, before the one batch (of the small file) fails.
    await expect(
      warm(repo, base, ['missing.md', 'huge', 'small.bin']),
    ).rejects.toMatchObject({ kind: 'failed', exitCode: 128 });
    const started = calls.length;
    expect(await repo.showAtBytes(base, 'missing.md')).toBeNull();
    expect(String(await repo.showAtBytes(base, 'huge'))).toBe(
      'y'.repeat(9 * 1024 * 1024),
    );
    expect(calls).toHaveLength(started);
    expect(String(await repo.showAtBytes(base, 'small.bin'))).toBe(
      'z'.repeat(1024 * 1024),
    );
    expect(calls.length).toBeGreaterThan(started);
  });

  it('fails the call when a batch exits with an error, and reads the files again after', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    let failing = true;
    const exec: ExecFn = (file, args, options) => {
      if (failing && args.includes('--batch'))
        return Promise.reject(
          Object.assign(new Error('Command failed'), {
            code: 128,
            killed: false,
            stdout: Buffer.alloc(0),
            stderr: 'fatal: unexpected EOF\n',
          }),
        );
      return realExec(file, args, options);
    };
    const repo = openRepo({ ...fixture, exec });
    const base = await repo.mergeBase();
    const failed = warm(repo, base, ['notes/a.md', 'notes/b.md']);
    await expect(failed).rejects.toBeInstanceOf(GitError);
    await expect(failed).rejects.toMatchObject({
      kind: 'failed',
      exitCode: 128,
    });
    failing = false;
    expect(String(await repo.showAtBytes(base, 'notes/a.md'))).toBe('alpha\n');
    expect(String(await repo.showAtBytes(base, 'notes/b.md'))).toBe('beta\n');
  });

  it('never answers a partial list: a batch whose output ends early fails the call, and its files are read again', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    let truncated = true;
    const exec: ExecFn = async (file, args, options) => {
      const real = await realExec(file, args, options);
      if (truncated && args.includes('--batch'))
        return { ...real, stdout: (real.stdout as Buffer).subarray(0, 12) };
      return real;
    };
    const repo = openRepo({ ...fixture, exec });
    const base = await repo.mergeBase();
    await expect(
      warm(repo, base, ['notes/a.md', 'notes/b.md']),
    ).rejects.toThrow(
      new GitError(
        'failed',
        'git cat-file --batch printed a reply it cannot read',
      ),
    );
    truncated = false;
    expect(String(await repo.showAtBytes(base, 'notes/a.md'))).toBe('alpha\n');
    expect(String(await repo.showAtBytes(base, 'notes/b.md'))).toBe('beta\n');
  });

  it('shares one listing and one batch between two warms and a read that start together', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    const base = await repo.mergeBase();
    const paths = ['notes/a.md', 'notes/b.md'];
    await Promise.all([
      warm(repo, base, paths),
      warm(repo, base, paths),
      repo.showAtBytes(base, 'notes/a.md'),
    ]);
    expect(callsOf(calls, 'ls-tree')).toHaveLength(1);
    expect(callsOf(calls, 'cat-file')).toHaveLength(1);
    expect(String(await repo.showAtBytes(base, 'notes/b.md'))).toBe('beta\n');
  });

  it('runs its git calls with the arguments and settings of the other calls, and writes the blob names to stdin', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    const base = await repo.mergeBase();
    await warm(repo, base, ['notes/a.md']);
    const [listing] = callsOf(calls, 'ls-tree');
    const [batch] = callsOf(calls, 'cat-file');
    expect(listing?.args).toStrictEqual([
      '-c',
      'protocol.ext.allow=never',
      'ls-tree',
      '-r',
      '-l',
      '-z',
      base,
      '--',
      'site/notes/a.md',
    ]);
    expect(batch?.args).toStrictEqual([
      '-c',
      'protocol.ext.allow=never',
      'cat-file',
      '--batch',
    ]);
    expect(batch?.options.input?.toString()).toMatch(/^[0-9a-f]{40}\n$/);
    for (const call of [listing, batch]) {
      expect(call?.options.timeout).toBe(60_000);
      expect(call?.options.cwd).toBe(fixture.state.repoDir);
      expect(call?.options.env).toMatchObject({
        GIT_LITERAL_PATHSPECS: '1',
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C',
      });
    }
  });

  it('refuses a ref or a path that reads as an option, as showAtBytes does', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const repo = repoOf(fixture);
    const base = await repo.mergeBase();
    await expect(warm(repo, '--output=x', ['notes/a.md'])).rejects.toThrow(
      /invalid ref/,
    );
    await expect(warm(repo, base, ['-n'])).rejects.toThrow(/invalid path/);
  });

  it('reads nothing for a ref that is not the held commit', async () => {
    const fixture = await uncheckedFixtureIn(
      await newRoot(),
      SITE_FILES,
      ODD_ENTRIES,
    );
    const calls: GitCall[] = [];
    const repo = openRepo({ ...fixture, exec: recording(calls) });
    await repo.mergeBase();
    calls.length = 0;
    await warm(repo, WORK, ['notes/a.md']);
    expect(calls).toStrictEqual([]);
  });
});
