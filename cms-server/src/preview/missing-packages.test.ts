import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { missingPackages } from './missing-packages.ts';

let root: string;
let site: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'missing-packages-'));
  site = path.join(root, 'clone', 'site');
  await mkdir(site, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function install(folder: string, name: string): Promise<void> {
  const packageDir = path.join(folder, 'node_modules', name);
  await mkdir(packageDir, { recursive: true });
  await writeFile(path.join(packageDir, 'package.json'), '{}');
}

const manifest = (content: string) =>
  writeFile(path.join(site, 'package.json'), content);

describe('missingPackages', () => {
  it('names the packages of both tables that no node_modules at or above the site holds', async () => {
    await manifest(
      JSON.stringify({
        dependencies: { here: '1', 'above-it': '1', gone: '1' },
        devDependencies: { '@types/gone': '1', '@types/here': '1', gone: '1' },
        peerDependencies: { peer: '1' },
      }),
    );
    await install(site, 'here');
    await install(site, '@types/here');
    await install(root, 'above-it');
    expect(await missingPackages(site)).toStrictEqual(['gone', '@types/gone']);
  });

  it.each(['not json', '[]', 'null', '{"dependencies":[]}'])(
    'is empty for a package.json that names no package: %s',
    async (content) => {
      await manifest(content);
      expect(await missingPackages(site)).toStrictEqual([]);
    },
  );

  it('is empty when the site has no package.json', async () => {
    expect(await missingPackages(site)).toStrictEqual([]);
  });
});
