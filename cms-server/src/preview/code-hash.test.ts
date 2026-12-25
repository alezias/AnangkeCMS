import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codeHashOf } from './code-hash.ts';

const made: string[] = [];

afterEach(async () => {
  for (const dir of made.splice(0))
    await rm(dir, { recursive: true, force: true });
});

const PACKAGE = 'package.json';
const RENDERER = 'preview-render-server/src/client/bridge.ts';

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
}

/** A workspace with one file in each place the hash reads. */
async function workspace(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'code-hash-'));
  made.push(root);
  await put(root, PACKAGE, '{"version":"1.0.0"}');
  await put(root, 'package-lock.json', '{\n"lockfileVersion": 3\n}\n');
  await put(root, RENDERER, 'one\ntwo\n');
  await put(root, 'preview-protocol/src/index.ts', 'protocol');
  await put(root, 'preview-contract/src/index.ts', 'contract');
  await put(root, 'cms-contract/src/index.ts', 'cms');
  return root;
}

describe('codeHashOf', () => {
  it('is the same for the same files in two places', async () => {
    const hash = await codeHashOf(await workspace());
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await codeHashOf(await workspace())).toBe(hash);
  });

  it.each([
    [PACKAGE, '{"version":"1.0.1"}'],
    ['package-lock.json', '{}'],
    [RENDERER, 'one\ntwo\nthree\n'],
    ['preview-protocol/src/index.ts', 'protocol 2'],
    ['preview-contract/src/index.ts', 'contract 2'],
    ['cms-contract/src/index.ts', 'cms 2'],
    ['preview-render-server/src/new.astro', ''],
    ['preview-render-server/src/test.ts', 'no test file'],
  ])('changes with %s', async (file, text) => {
    const root = await workspace();
    const before = await codeHashOf(root);
    await put(root, file, text);
    expect(await codeHashOf(root)).not.toBe(before);
  });

  it('changes when a file is renamed', async () => {
    const root = await workspace();
    const before = await codeHashOf(root);
    await rename(
      path.join(root, RENDERER),
      path.join(root, 'preview-render-server/src/client/other.ts'),
    );
    expect(await codeHashOf(root)).not.toBe(before);
  });

  it.each([
    ['CRLF line endings', RENDERER, 'one\r\ntwo\r\n'],
    [
      'CRLF in the lockfile',
      'package-lock.json',
      '{\r\n"lockfileVersion": 3\r\n}\r\n',
    ],
    ['the rest of package.json', PACKAGE, '{"name":"x","version":"1.0.0"}'],
    ['a test file', 'preview-render-server/src/client/bridge.test.ts', 't'],
    ['a test component', 'cms-contract/src/a.test.tsx', 't'],
    ['a hidden file', 'preview-render-server/src/.DS_Store', 'x'],
    ['the editor', 'cms-editor/src/app.tsx', 'x'],
    ['the server', 'cms-server/src/run.ts', 'x'],
    ['the docs', 'docs/cms-server.md', 'x'],
  ])('does not change with %s', async (_name, file, text) => {
    const root = await workspace();
    const before = await codeHashOf(root);
    await put(root, file, text);
    expect(await codeHashOf(root)).toBe(before);
  });

  it('does not change with the time of a file', async () => {
    const root = await workspace();
    const before = await codeHashOf(root);
    await utimes(path.join(root, RENDERER), new Date(0), new Date(0));
    expect(await codeHashOf(root)).toBe(before);
  });

  it.each([
    PACKAGE,
    'package-lock.json',
    'preview-render-server',
    'cms-contract/src',
  ])('leaves out a missing %s', async (missing) => {
    const root = await workspace();
    const before = await codeHashOf(root);
    await rm(path.join(root, missing), { recursive: true });
    const after = await codeHashOf(root);
    expect(after).toMatch(/^[0-9a-f]{64}$/);
    expect(after).not.toBe(before);
  });

  it('rejects when a file is there and cannot be read', async () => {
    const root = await workspace();
    await rm(path.join(root, 'package-lock.json'));
    await mkdir(path.join(root, 'package-lock.json'));
    await expect(codeHashOf(root)).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('rejects when a source folder is not a folder', async () => {
    const root = await workspace();
    await rm(path.join(root, 'cms-contract/src'), { recursive: true });
    await put(root, 'cms-contract/src', 'x');
    await expect(codeHashOf(root)).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('hashes this workspace when no folder is given', async () => {
    const workspaceRoot = path.resolve(import.meta.dirname, '../../..');
    await expect(
      readFile(path.join(workspaceRoot, 'package-lock.json'), 'utf8'),
    ).resolves.toContain('anangkecms');
    expect(await codeHashOf()).toBe(await codeHashOf(workspaceRoot));
  });
});
