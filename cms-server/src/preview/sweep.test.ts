import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { Logger } from '../log.ts';
import type { WorktreeLock } from './build-commit.ts';
import { sweepLeftovers } from './sweep.ts';

const SITE = 'demo';

interface LogCall {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
  readonly fields:
    | Record<string, string | number | boolean | string[]>
    | undefined;
}

let root: string;
let cmsDir: string;
let siteRoot: string;
let events: string[];
let logged: LogCall[];

beforeEach(async () => {
  root = await makeTestRoot();
  cmsDir = path.join(root, '.cms');
  siteRoot = path.join(cmsDir, SITE);
  events = [];
  logged = [];
});

afterEach(async () => {
  await removeTestRoot(root);
});

// Writes a file at `parts` under the site folder, with the folders above it.
async function makeFile(
  parts: readonly string[],
  content = 'leftover\n',
): Promise<void> {
  const file = path.join(siteRoot, ...parts);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

// The repo lock of the tests. Every lock and prune is recorded in `events`. `error` makes the prune fail.
function fakeRepo(error?: Error): WorktreeLock {
  return {
    async locked(holder, work) {
      events.push(`lock ${holder}`);
      return work({
        async worktreeAdd() {
          throw new Error('the sweep adds no worktree');
        },
        async worktreePrune() {
          events.push('prune');
          if (error !== undefined) throw error;
        },
      });
    },
  };
}

function recordingLog(): Logger {
  const record =
    (level: LogCall['level']) =>
    (message: string, fields?: LogCall['fields']) => {
      logged.push({ level, message, fields });
    };
  return { info: record('info'), warn: record('warn'), error: record('error') };
}

describe('sweepLeftovers', () => {
  it('deletes a leftover build worktree, then makes git forget it under the lock', async () => {
    await makeFile(['worktrees', 'build-old', 'file.txt']);
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      log: recordingLog(),
    });
    expect(result).toEqual({ worktrees: ['build-old'], bundles: [], temp: [] });
    expect(existsSync(path.join(siteRoot, 'worktrees', 'build-old'))).toBe(
      false,
    );
    expect(events).toEqual(['lock sweep', 'prune']);
  });

  it('removes a stale candidate worktree, named build-<bundleId>, at start-up', async () => {
    const name = 'build-6f1c2a9e-3b7d-4e8f-9a0b-1c2d3e4f5a6b';
    await makeFile(['worktrees', name, 'file.txt']);
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      log: recordingLog(),
    });
    expect(result).toEqual({ worktrees: [name], bundles: [], temp: [] });
    expect(existsSync(path.join(siteRoot, 'worktrees', name))).toBe(false);
    expect(events).toEqual(['lock sweep', 'prune']);
  });

  it('logs why git cannot forget a worktree, whose folder is gone', async () => {
    await makeFile(['worktrees', 'build-crashed', 'file.txt']);
    const log = recordingLog();
    const result = await sweepLeftovers({
      repo: fakeRepo(new Error('not a repository')),
      cmsDir,
      site: SITE,
      log,
    });
    expect(result).toEqual({
      worktrees: ['build-crashed'],
      bundles: [],
      temp: [],
    });
    expect(existsSync(path.join(siteRoot, 'worktrees', 'build-crashed'))).toBe(
      false,
    );
    expect(logged).toEqual([
      {
        level: 'warn',
        message: 'Git could not forget the removed build worktrees',
        fields: { error: 'not a repository' },
      },
    ]);
  });

  it('leaves the other folders of the worktrees folder alone, and takes the build folders in name order', async () => {
    await makeFile(['worktrees', 'keep-me', 'file.txt']);
    await makeFile(['worktrees', 'buildx', 'file.txt']);
    await makeFile(['worktrees', 'build-x', 'file.txt']);
    await makeFile(['worktrees', 'build-a', 'file.txt']);
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      log: recordingLog(),
    });
    expect(result.worktrees).toEqual(['build-a', 'build-x']);
    expect(existsSync(path.join(siteRoot, 'worktrees', 'keep-me'))).toBe(true);
    expect(existsSync(path.join(siteRoot, 'worktrees', 'buildx'))).toBe(true);
    expect(events).toEqual(['lock sweep', 'prune']);
  });

  it('uses the real folder delete and logger when none is given', async () => {
    await makeFile(['worktrees', 'build-plain', 'file.txt']);
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      const result = await sweepLeftovers({
        repo: fakeRepo(new Error('not a repository')),
        cmsDir,
        site: SITE,
      });
      expect(result.worktrees).toEqual(['build-plain']);
      expect(existsSync(path.join(siteRoot, 'worktrees', 'build-plain'))).toBe(
        false,
      );
      expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toMatchObject({
        level: 'warn',
        message: 'Git could not forget the removed build worktrees',
        error: 'not a repository',
      });
    } finally {
      write.mockRestore();
    }
  });

  it('logs a leftover that cannot be deleted, leaves it out of the result, and goes on with the rest', async () => {
    await makeFile(['worktrees', 'build-a', 'file.txt']);
    await makeFile(['worktrees', 'build-stuck', 'file.txt']);
    const log = recordingLog();
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      log,
      deleteFolder: async (folder) => {
        if (folder.endsWith('build-stuck')) throw new Error('access denied');
        await rm(folder, { recursive: true, force: true });
      },
    });
    expect(result.worktrees).toEqual(['build-a']);
    expect(logged).toEqual([
      {
        level: 'warn',
        message: 'Could not delete a leftover entry',
        fields: { entry: 'build-stuck', error: 'access denied' },
      },
    ]);
    expect(events).toEqual(['lock sweep', 'prune']);
  });

  it('removes the bundle folders with no bundle.json and the temporary index files, and keeps the complete bundles', async () => {
    await makeFile(['bundles', 'partial', 'manifest', 'half.json']);
    await makeFile(['bundles', 'done', 'manifest', 'bundle.json'], '{}\n');
    await makeFile(['tmp', 'index-1']);
    await makeFile(['tmp', 'leftover-dir', 'index-2']);
    await makeFile(['tmp', 'zz-index']);
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      log: recordingLog(),
    });
    expect(result).toEqual({
      worktrees: [],
      bundles: ['partial'],
      temp: ['index-1', 'leftover-dir', 'zz-index'],
    });
    expect(await readdir(path.join(siteRoot, 'bundles'))).toEqual(['done']);
    expect(await readdir(path.join(siteRoot, 'tmp'))).toEqual([]);
  });

  it('does nothing on a first start, when the .cms folder does not exist yet', async () => {
    const result = await sweepLeftovers({
      repo: fakeRepo(),
      cmsDir: path.join(root, 'not-yet'),
      site: SITE,
      log: recordingLog(),
    });
    expect(result).toEqual({ worktrees: [], bundles: [], temp: [] });
    expect(events).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('fails when the worktrees path is a file, not a folder', async () => {
    await mkdir(siteRoot, { recursive: true });
    await writeFile(path.join(siteRoot, 'worktrees'), 'not a folder');
    await expect(
      sweepLeftovers({
        repo: fakeRepo(),
        cmsDir,
        site: SITE,
        log: recordingLog(),
      }),
    ).rejects.toMatchObject({ code: 'ENOTDIR' });
  });
});
