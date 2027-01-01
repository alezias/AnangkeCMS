import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  INSTALLED_FILE,
  type Installed,
  installedHash,
  packageChangeText,
  packagesChanged,
  packagesHashOf,
  sourceHash,
} from './installed-packages.ts';

let root: string;
let worktree: string;
let site: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'installed-packages-'));
  worktree = path.join(root, 'worktrees', 'build-1');
  site = path.join(worktree, 'site');
  await mkdir(site, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// The site's packages in a folder above the worktree, as the command installs them.
async function installed(record: Installed | string | undefined) {
  const nodeModules = path.join(root, 'node_modules');
  await mkdir(path.join(nodeModules, 'astro'), { recursive: true });
  await writeFile(
    path.join(nodeModules, 'astro', 'package.json'),
    '{"name":"astro"}',
  );
  if (record !== undefined)
    await writeFile(
      path.join(nodeModules, INSTALLED_FILE),
      typeof record === 'string' ? record : JSON.stringify(record),
    );
}

const inSite = (file: string, text: string | Buffer) =>
  writeFile(path.join(site, file), text);
const hashOf = (text: string) => sourceHash(Buffer.from(text));

describe('sourceHash', () => {
  it('is the sha256 of the text', () => {
    expect(hashOf('{"a":"é"}\n')).toBe(
      createHash('sha256').update('{"a":"é"}\n').digest('hex'),
    );
  });

  it('is the same for the line endings of Windows, and for nothing else', () => {
    expect(hashOf('{\r\n}\r\n')).toBe(hashOf('{\n}\n'));
    expect(hashOf('{\r}\n')).not.toBe(hashOf('{\n}\n'));
  });
});

describe('installedHash', () => {
  it('is the recorded hash, seen from a folder below that need not exist', async () => {
    const bundles = path.join(root, 'bundles');
    expect(await installedHash(bundles)).toBeUndefined();
    await installed(undefined);
    expect(await installedHash(bundles)).toBeUndefined();
    await installed({ source: 'package-lock.json', hash: 'abc' });
    expect(await installedHash(bundles)).toBe('abc');
  });

  it('is the hash of the packages when one is recorded', async () => {
    await installed({ source: 'package.json', hash: 'abc', packages: 'def' });
    expect(await installedHash(root)).toBe('def');
  });
});

describe('packagesHashOf', () => {
  const lock = (version: string, name = 'site') =>
    JSON.stringify({ name, packages: { 'node_modules/a': { version } } });

  it('changes with an installed version, and with nothing outside the packages', () => {
    const hash = packagesHashOf(lock('1.0.0'));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(packagesHashOf(lock('1.0.0', 'renamed'))).toBe(hash);
    expect(packagesHashOf(lock('1.0.1'))).not.toBe(hash);
  });

  it.each(['nope', '{}', '{"packages":[]}'])('has none for %s', (text) => {
    expect(packagesHashOf(text)).toBeUndefined();
  });
});

describe('packagesChanged', () => {
  it('is false for the lockfile that was installed, and true for another', async () => {
    await installed({ source: 'package-lock.json', hash: hashOf('{"v":1}') });
    await inSite('package.json', '{}');
    await inSite('package-lock.json', '{"v":1}');
    expect(await packagesChanged(worktree, 'site')).toBe(false);
    await inSite('package-lock.json', '{"v":2}');
    expect(await packagesChanged(worktree, 'site')).toBe(true);
  });

  it('compares the package.json when the site has no lockfile', async () => {
    await installed({ source: 'package.json', hash: hashOf('{"v":1}') });
    await inSite('package.json', '{"v":1}');
    expect(await packagesChanged(worktree, 'site')).toBe(false);
    await inSite('package.json', '{"v":2}');
    expect(await packagesChanged(worktree, 'site')).toBe(true);
  });

  it('is true for a site that gained a lockfile, even one with the same text', async () => {
    await installed({ source: 'package.json', hash: hashOf('{}') });
    await inSite('package.json', '{}');
    await inSite('package-lock.json', '{}');
    expect(await packagesChanged(worktree, 'site')).toBe(true);
  });

  it.each([
    ['no file', undefined],
    ['text that is not JSON', 'nope'],
    ['no hash', '{"source":"package.json"}'],
    ['another source', '{"source":"yarn.lock","hash":"x"}'],
    [
      'a file over the limit',
      `{"source":"package.json","hash":"x"}`.padEnd(64 * 1024 + 1),
    ],
  ])(
    'is false when the packages are not marked as installed: %s',
    async (_name, record) => {
      await installed(record);
      await inSite('package.json', '{}');
      expect(await packagesChanged(worktree, 'site')).toBe(false);
    },
  );

  it('is false when the site has neither file', async () => {
    await installed({ source: 'package.json', hash: 'x' });
    expect(await packagesChanged(worktree, 'site')).toBe(false);
  });

  it('follows no link to a lockfile', async () => {
    await installed({ source: 'package.json', hash: hashOf('{}') });
    await inSite('package.json', '{}');
    const outside = path.join(root, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'package-lock.json'), '{}');
    // A folder link needs no extra rights on Windows.
    await symlink(outside, path.join(worktree, 'linked'), 'junction');
    await writeFile(path.join(outside, 'package.json'), '{"v":2}');
    expect(await packagesChanged(worktree, 'linked')).toBe(false);
    expect(await packagesChanged(worktree, 'site')).toBe(false);
  });
});

describe('packageChangeText', () => {
  it('names a deploy in hosted mode, and the command with the config on a computer', () => {
    expect(packageChangeText(true, '/app/cms.config.ts')).toBe(
      "The site's packages have changed since they were installed. Deploy again, so that the image installs them.",
    );
    expect(packageChangeText(false, '/work/cms.config.ts')).toBe(
      'The site\'s packages have changed since they were installed. Stop the CMS, run npm run site:install -- "/work/cms.config.ts" <site folder>, and start it again.',
    );
  });
});
