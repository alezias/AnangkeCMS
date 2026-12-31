import { execFileSync } from 'node:child_process';
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { readInside, UnsafeFileError, writeTimeInside } from './read-inside.ts';

const POSIX = process.platform !== 'win32';
const FILE = path.join('manifest', 'bundle.json');

let root: string;
let bundle: string;

beforeEach(async () => {
  root = await makeTestRoot();
  bundle = path.join(root, 'bundle');
  await mkdir(path.join(bundle, 'manifest'), { recursive: true });
});

afterEach(async () => {
  await removeTestRoot(root);
});

const refusal = (reason: string) => new UnsafeFileError(FILE, reason);

describe('readInside', () => {
  it('reads a file up to the limit, and refuses one over it', async () => {
    await writeFile(path.join(bundle, FILE), 'héllo');
    expect((await readInside(bundle, FILE, 6)).toString('utf8')).toBe('héllo');
    await expect(readInside(bundle, FILE, 5)).rejects.toThrow(
      refusal('is larger than 5 bytes'),
    );
  });

  it('reads an empty file', async () => {
    await writeFile(path.join(bundle, FILE), '');
    expect(await readInside(bundle, FILE, 0)).toStrictEqual(Buffer.alloc(0));
  });

  it('rejects with the error of the system for a missing file', async () => {
    await expect(readInside(bundle, FILE, 10)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('refuses a file in a folder that is a link, also to one inside the bundle', async () => {
    await writeFile(path.join(bundle, FILE), 'x');
    await symlink(
      path.join(bundle, 'manifest'),
      path.join(bundle, 'other'),
      'junction',
    );
    const file = path.join('other', 'bundle.json');
    await expect(readInside(bundle, file, 10)).rejects.toThrow(
      new UnsafeFileError(file, 'is reached through a link'),
    );
  });

  it('reads through a link above the folder, which is not the site’s', async () => {
    await writeFile(path.join(bundle, FILE), 'x');
    const link = path.join(root, 'link');
    await symlink(bundle, link, 'junction');
    expect((await readInside(link, FILE, 10)).toString()).toBe('x');
  });

  it.runIf(POSIX)('refuses a folder', async () => {
    await mkdir(path.join(bundle, FILE));
    await expect(readInside(bundle, FILE, 10)).rejects.toThrow(
      refusal('is not a file'),
    );
  });

  it.runIf(POSIX)('refuses a file that is a link', async () => {
    const secret = path.join(root, 'secrets.json');
    await writeFile(secret, 'secret');
    await symlink(secret, path.join(bundle, FILE));
    await expect(readInside(bundle, FILE, 10)).rejects.toThrow(
      refusal('is a link'),
    );
  });

  it.runIf(POSIX)(
    'refuses a named pipe, and does not wait for a writer',
    async () => {
      execFileSync('mkfifo', [path.join(bundle, FILE)]);
      await expect(readInside(bundle, FILE, 10)).rejects.toThrow(
        refusal('is not a file'),
      );
    },
  );
});

describe('writeTimeInside', () => {
  it('gives the time of the last write in ms', async () => {
    const file = path.join(bundle, FILE);
    await writeFile(file, 'x');
    await utimes(file, 1_700_000_000, 1_700_000_000);
    expect(await writeTimeInside(bundle, FILE)).toBe(1_700_000_000_000);
  });

  it('refuses a linked folder too', async () => {
    await writeFile(path.join(bundle, FILE), 'x');
    await symlink(
      path.join(bundle, 'manifest'),
      path.join(bundle, 'other'),
      'junction',
    );
    await expect(
      writeTimeInside(bundle, path.join('other', 'bundle.json')),
    ).rejects.toBeInstanceOf(UnsafeFileError);
  });
});
