import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changedFiles,
  isNoCommit,
  parsePushedRefs,
  testsOfPush,
} from './push-tests.ts';

const NONE = '0'.repeat(40);

const all = () => true;

describe('parsePushedRefs', () => {
  it('reads the lines of git, and no line of an empty input', () => {
    expect(
      parsePushedRefs(
        'refs/heads/a 111 refs/heads/b 222\nHEAD 333 refs/heads/c 000\n',
      ),
    ).toEqual([
      { localSha: '111', remoteRef: 'refs/heads/b', remoteSha: '222' },
      { localSha: '333', remoteRef: 'refs/heads/c', remoteSha: '000' },
    ]);
    expect(parsePushedRefs('')).toEqual([]);
  });

  it('knows the id of no commit', () => {
    expect(['0000', '0100'].map(isNoCommit)).toEqual([true, false]);
  });
});

describe('testsOfPush', () => {
  it('takes the test next to a changed cms-server source, once', () => {
    expect(
      testsOfPush(
        ['cms-server/src/save/undo.ts', 'cms-server/src/save/undo.test.ts'],
        all,
      ).server,
    ).toEqual(['cms-server/src/save/undo.test.ts']);
  });

  it('gives the other packages every changed code file, a deleted one too', () => {
    expect(
      testsOfPush(
        [
          'cms-editor/src/b.tsx',
          'cms-contract/src/deleted.ts',
          'preview-render-server/test/fixtures/plain-page.astro',
          'cms-editor/src/ui/shell.css',
          'cms-editor/logo.png',
        ],
        (file) => !file.includes('deleted'),
      ),
    ).toEqual({
      related: [
        'cms-contract/src/deleted.ts',
        'cms-editor/src/b.tsx',
        'cms-editor/src/ui/shell.css',
        'preview-render-server/test/fixtures/plain-page.astro',
      ],
      server: [],
    });
  });

  it('leaves out documentation, the end-to-end tests and the browser tests', () => {
    expect(
      testsOfPush(
        [
          'docs/a.md',
          'cms-server/test/e2e/a.test.ts',
          'cms-server/test/browser/b.browser.test.ts',
          'preview-render-server/test/c.e2e.test.ts',
        ],
        all,
      ),
    ).toEqual({ related: [], server: [] });
  });

  it('runs no missing test', () => {
    expect(
      testsOfPush(['cms-server/src/main.ts'], (file) => !file.includes('test'))
        .server,
    ).toEqual([]);
  });
});

describe('changedFiles', () => {
  let root: string;

  const git = (args: readonly string[]): string | undefined => {
    try {
      return execFileSync(
        'git',
        [
          '-c',
          'user.name=t',
          '-c',
          'user.email=t@example.com',
          '-c',
          'commit.gpgsign=false',
          '-c',
          'core.hooksPath=',
          ...args,
        ],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
    } catch {
      return undefined;
    }
  };

  /** Writes the files (null deletes one), commits, and returns the commit. */
  const commit = (files: Record<string, string | null>): string => {
    for (const [name, text] of Object.entries(files))
      if (text === null) rmSync(join(root, name));
      else writeFileSync(join(root, name), text);
    git(['add', '-A']);
    git(['commit', '-qm', 'x']);
    return git(['rev-parse', 'HEAD']) ?? '';
  };

  const mainIsHere = () =>
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);

  /** `main` moves on by one file, and the branch merges it. */
  const mergeMain = (files: Record<string, string>): void => {
    git(['checkout', '-q', '--detach', 'origin/main']);
    commit(files);
    mainIsHere();
    git(['checkout', '-q', 'task']);
    git(['merge', '-q', '--no-edit', 'origin/main']);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'push-tests-'));
    git(['init', '-q', '-b', 'task']);
    commit({ 'main.ts': '1', 'other.ts': '1' });
    mainIsHere();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('gives every file of a branch the remote does not have, or has at an unknown commit', () => {
    commit({ 'a.ts': '1', 'main.ts': '2' });
    expect(changedFiles(git, [NONE])).toEqual(['a.ts', 'main.ts']);
    expect(changedFiles(git, ['1'.repeat(40)])).toEqual(['a.ts', 'main.ts']);
  });

  it('gives only what is new since the last push', () => {
    const pushed = commit({ 'a.ts': '1' });
    commit({ 'b.ts': '1' });
    expect(changedFiles(git, [pushed])).toEqual(['b.ts']);
    expect(changedFiles(git, [pushed, NONE])).toEqual(['a.ts', 'b.ts']);
  });

  it('leaves out what a merge of main brings', () => {
    const pushed = commit({ 'a.ts': '1' });
    mergeMain({ 'other.ts': '2' });
    expect(changedFiles(git, [pushed])).toEqual([]);
    commit({ 'a.ts': '2' });
    expect(changedFiles(git, [pushed])).toEqual(['a.ts']);
  });

  it('gives a file the branch added and pushed, when it is deleted or renamed', () => {
    const pushed = commit({ 'a.ts': 'the same text', 'b.ts': '1' });
    commit({ 'a.ts': null, 'c.ts': 'the same text' });
    expect(changedFiles(git, [pushed])).toEqual(['a.ts', 'c.ts']);
    mergeMain({ 'other.ts': '2' });
    expect(changedFiles(git, [pushed])).toEqual(['a.ts', 'c.ts']);
  });

  it('gives a file of main that the branch changed, pushed and puts back', () => {
    const pushed = commit({ 'main.ts': '2' });
    commit({ 'main.ts': '1' });
    expect(changedFiles(git, [pushed])).toEqual(['main.ts']);
  });

  it('knows nothing without a merge base', () => {
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    expect(changedFiles(git, [NONE])).toBeUndefined();
  });
});
