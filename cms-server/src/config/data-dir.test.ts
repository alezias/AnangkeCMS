import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDataDir } from './data-dir.ts';

const TMP_ROOT = fileURLToPath(new URL('../../.test-tmp/', import.meta.url));

let dir: string;
beforeEach(async () => {
  await mkdir(TMP_ROOT, { recursive: true });
  dir = await mkdtemp(join(TMP_ROOT, 'data-dir-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('checkDataDir', () => {
  it('passes a writable folder and writes nothing into it', async () => {
    expect(checkDataDir(dir)).toBe('ok');
    expect(await readdir(dir)).toEqual([]);
  });

  it('reports a folder that does not exist, and does not create it', () => {
    const path = join(dir, 'nothing');
    expect(checkDataDir(path)).toBe('missing');
    expect(existsSync(path)).toBe(false);
  });

  it('reports a file, and a path through a file', async () => {
    const file = join(dir, 'file');
    await writeFile(file, '');
    expect(checkDataDir(file)).toBe('not-folder');
    // ENOTDIR on POSIX, ENOENT on Windows.
    expect(checkDataDir(join(file, 'below'))).toBe('missing');
  });

  it('reports a folder the user may not write into', () => {
    const access = () => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    expect(checkDataDir(dir, access)).toBe('not-writable');
  });
});
