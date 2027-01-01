import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  packageVersionWarnings,
  versionDifferences,
} from './package-versions.ts';

const folders: string[] = [];

function tempFolder(): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'package-versions-'));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** Writes a package folder with a package.json that names it and the given version, plus any other manifest fields. */
function writePackage(
  folder: string,
  name: string,
  version: string,
  manifest: Record<string, unknown> = {},
): void {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    JSON.stringify({ name, version, ...manifest }),
  );
}

/** A package like unstorage: its exports name the entry only, so ./package.json is not exported. */
function writeWithoutManifestExport(
  folder: string,
  name: string,
  version: string,
): void {
  writePackage(folder, name, version, {
    exports: { '.': { require: './dist/index.cjs' } },
  });
  fs.mkdirSync(path.join(folder, 'dist'), { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'dist', 'index.cjs'),
    'module.exports = {};',
  );
  // A package.json inside dist that names no package: the lookup must pass over it.
  fs.writeFileSync(
    path.join(folder, 'dist', 'package.json'),
    '{"type":"commonjs"}',
  );
}

/** The site's Astro at site/node_modules/astro, the site's packages beside it, and this workspace's file and packages. */
function layout(root: string) {
  return {
    siteAstro: path.join(root, 'site', 'node_modules', 'astro'),
    siteModules: path.join(root, 'site', 'node_modules'),
    workspaceFile: path.join(root, 'workspace', 'src', 'package-versions.ts'),
    workspaceModules: path.join(root, 'workspace', 'node_modules'),
  };
}

function readVersion(manifestFile: string): string {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as {
    version: string;
  };
  return manifest.version;
}

describe('versionDifferences', () => {
  it('lists a shared package whose versions differ, with both', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual([
      { name: 'vite', site: '8.0.0', workspace: '8.4.2' },
    ]);
  });

  it('lists each differing package in the order of the shared list, and skips the equal ones', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    writePackage(path.join(paths.siteModules, 'shiki'), 'shiki', '4.6.0');
    writePackage(path.join(paths.siteModules, 'zod'), 'zod', '4.5.0');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    writePackage(path.join(paths.workspaceModules, 'shiki'), 'shiki', '4.6.0');
    writePackage(path.join(paths.workspaceModules, 'zod'), 'zod', '4.6.7');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual([
      { name: 'vite', site: '8.0.0', workspace: '8.4.2' },
      { name: 'zod', site: '4.5.0', workspace: '4.6.7' },
    ]);
  });

  it('is empty when the versions are equal', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.4.2');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual(
      [],
    );
  });

  it('compares the hoisted copy when the Astro folder has none of its own', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual([
      { name: 'vite', site: '8.0.0', workspace: '8.4.2' },
    ]);
  });

  it('uses the copy nested in the Astro folder over the hoisted one', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.4.2');
    writePackage(
      path.join(paths.siteAstro, 'node_modules', 'vite'),
      'vite',
      '8.0.0',
    );
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual([
      { name: 'vite', site: '8.0.0', workspace: '8.4.2' },
    ]);
  });

  it('is empty when a shared package is missing on the site side', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual(
      [],
    );
  });

  it('is empty when a shared package is missing on the workspace side', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual(
      [],
    );
  });

  it('reads a package that does not export ./package.json from the manifest above its entry', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writeWithoutManifestExport(
      path.join(paths.siteModules, 'unstorage'),
      'unstorage',
      '1.17.6',
    );
    writeWithoutManifestExport(
      path.join(paths.workspaceModules, 'unstorage'),
      'unstorage',
      '1.16.0',
    );
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual([
      { name: 'unstorage', site: '1.17.6', workspace: '1.16.0' },
    ]);
  });

  it('is empty, and does not throw, when a shared package.json is not JSON', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    fs.mkdirSync(path.join(paths.siteModules, 'vite'), { recursive: true });
    fs.writeFileSync(
      path.join(paths.siteModules, 'vite', 'package.json'),
      '{ not json',
    );
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(versionDifferences(paths.siteAstro, paths.workspaceFile)).toEqual(
      [],
    );
  });

  it("compares with this workspace's own copy when no workspace file is given", () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '0.0.1');
    const workspaceVite = readVersion(
      createRequire(import.meta.url).resolve('vite/package.json'),
    );
    expect(versionDifferences(paths.siteAstro)).toEqual([
      { name: 'vite', site: '0.0.1', workspace: workspaceVite },
    ]);
  });
});

describe('packageVersionWarnings', () => {
  it("names every difference in one line when the bundles do not reach the site's packages", () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    writePackage(path.join(paths.siteModules, 'zod'), 'zod', '4.5.0');
    writePackage(path.join(paths.workspaceModules, 'zod'), 'zod', '4.6.6');
    expect(
      packageVersionWarnings(
        path.join(root, 'site'),
        path.join(root, 'workspace', 'bundles'),
        paths.workspaceFile,
      ),
    ).toEqual([
      "the site's Astro uses other versions than the workspace (in brackets), so the preview can differ from the site's own build: vite 8.0.0 (8.4.2), zod 4.5.0 (4.6.6)",
    ]);
  });

  it("gives no line when the bundles are below the site's own packages, whatever the workspace has", () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.0.0');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(
      packageVersionWarnings(
        path.join(root, 'site', 'repo'),
        path.join(root, 'site', 'bundles'),
        paths.workspaceFile,
      ),
    ).toEqual([]);
  });

  it("gives no line when the site has no Astro of its own, so it resolves the workspace's copy", () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(path.join(paths.workspaceModules, 'astro'), 'astro', '7.4.14');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(
      packageVersionWarnings(
        path.join(root, 'workspace', 'site-app'),
        path.join(root, 'workspace', 'bundles'),
        paths.workspaceFile,
      ),
    ).toEqual([]);
  });

  it('gives no line when the versions are equal', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '8.4.2');
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(
      packageVersionWarnings(
        path.join(root, 'site'),
        path.join(root, 'workspace', 'bundles'),
        paths.workspaceFile,
      ),
    ).toEqual([]);
  });

  it('gives no line when the folder resolves no Astro at all', () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(path.join(paths.workspaceModules, 'vite'), 'vite', '8.4.2');
    expect(
      packageVersionWarnings(
        path.join(root, 'empty'),
        path.join(root, 'workspace', 'bundles'),
        paths.workspaceFile,
      ),
    ).toEqual([]);
  });

  it("compares with this workspace's own copy when no workspace file is given", () => {
    const root = tempFolder();
    const paths = layout(root);
    writePackage(paths.siteAstro, 'astro', '7.4.14');
    writePackage(path.join(paths.siteModules, 'vite'), 'vite', '0.0.1');
    const workspaceVite = readVersion(
      createRequire(import.meta.url).resolve('vite/package.json'),
    );
    expect(packageVersionWarnings(path.join(root, 'site'), root)).toEqual([
      `the site's Astro uses other versions than the workspace (in brackets), so the preview can differ from the site's own build: vite 0.0.1 (${workspaceVite})`,
    ]);
  });
});
