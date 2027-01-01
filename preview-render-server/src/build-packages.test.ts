import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cmsAdapter, draftMarkdown } from './build-packages.ts';

let root: string;
let site: string;
let cmsFile: string;

beforeEach(() => {
  // The real path: on macOS and on some Windows machines the temp folder is reached through another name.
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'build-packages-')),
  );
  site = path.join(root, 'site', 'repo');
  cmsFile = path.join(root, 'cms', 'src', 'build-packages.ts');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Writes a package with an `index.js` and a `server.js`, and returns its folder. */
function writePackage(nodeModules: string, name: string): string {
  const folder = path.join(nodeModules, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    JSON.stringify({
      name,
      exports: {
        '.': './index.js',
        './server.js': './server.js',
        './package.json': './package.json',
      },
    }),
  );
  fs.writeFileSync(path.join(folder, 'index.js'), '');
  fs.writeFileSync(path.join(folder, 'server.js'), '');
  return folder;
}

const cmsModules = () => path.join(root, 'cms', 'node_modules');
const siteModules = () => path.join(root, 'site', 'node_modules');

/** What the plugin answers, called as Vite calls it. */
function answer(plugin: Plugin, source: string, importer?: string): unknown {
  const hook = plugin.resolveId;
  if (typeof hook !== 'function') throw new Error('resolveId is no function');
  return hook.call({} as never, source, importer, {} as never);
}

describe('cmsAdapter', () => {
  it("answers the adapter's files from the CMS, also when the site has an adapter of its own", () => {
    const ours = writePackage(cmsModules(), '@astrojs/node');
    const plugin = cmsAdapter(site, cmsFile);
    const files = {
      '@astrojs/node': path.join(ours, 'index.js'),
      '@astrojs/node/server.js': path.join(ours, 'server.js'),
    };
    for (const [source, file] of Object.entries(files))
      expect(answer(plugin, source)).toBe(file);
    writePackage(siteModules(), '@astrojs/node');
    for (const [source, file] of Object.entries(files))
      expect(answer(plugin, source)).toBe(file);
  });

  it("answers the adapter's own dependencies from the CMS, and leaves astro to the site", () => {
    const adapter = writePackage(cmsModules(), '@astrojs/node');
    const helpers = writePackage(cmsModules(), '@astrojs/internal-helpers');
    writePackage(siteModules(), '@astrojs/internal-helpers');
    writePackage(cmsModules(), 'astro');
    writePackage(siteModules(), 'astro');
    const plugin = cmsAdapter(site, cmsFile);
    const importer = path.join(adapter, 'server.js');
    const helper = '@astrojs/internal-helpers/server.js';
    const file = path.join(helpers, 'server.js');
    expect(answer(plugin, helper, importer)).toBe(file);
    expect(answer(plugin, helper, `${importer}?v=1`)).toBe(file);
    for (const source of [
      'astro',
      'astro/server.js',
      './index.js',
      'node:fs',
      'fs',
      'virtual:astro-node:config',
      'not-installed',
    ])
      expect(answer(plugin, source, importer)).toBeUndefined();
  });

  it('leaves every import of another module alone', () => {
    writePackage(cmsModules(), '@astrojs/node');
    writePackage(cmsModules(), '@astrojs/internal-helpers');
    const beside = writePackage(cmsModules(), '@astrojs/node-other');
    const plugin = cmsAdapter(site, cmsFile);
    const source = '@astrojs/internal-helpers';
    expect(answer(plugin, source)).toBeUndefined();
    expect(
      answer(plugin, source, path.join(beside, 'index.js')),
    ).toBeUndefined();
    expect(answer(plugin, '@astrojs/node-other')).toBeUndefined();
  });

  it('leaves the imports alone when the site resolves the same copies', () => {
    const adapter = writePackage(
      path.join(root, 'node_modules'),
      '@astrojs/node',
    );
    writePackage(path.join(root, 'node_modules'), 'send');
    const plugin = cmsAdapter(site, cmsFile);
    expect(answer(plugin, '@astrojs/node/server.js')).toBeUndefined();
    expect(
      answer(plugin, 'send', path.join(adapter, 'server.js')),
    ).toBeUndefined();
  });

  it("finds this workspace's adapter when no file of the CMS is given", () => {
    expect(answer(cmsAdapter(site), '@astrojs/node/server.js')).toMatch(
      /[\\/]node_modules[\\/]@astrojs[\\/]node[\\/]dist[\\/]server\.js$/,
    );
  });
});

describe('draftMarkdown', () => {
  const NAME = '@astrojs/markdown-remark';
  const source = () => path.join(root, 'cms', 'src');
  const renderer = () => path.join(source(), 'overlay', 'markdown.ts');
  const siteAstro = () => path.join(siteModules(), 'astro');
  const plugin = () => draftMarkdown(site, siteAstro(), source());
  /** The answer for a copy in `folder`: outside the bundle, by its address. */
  const at = (folder: string) => ({
    id: pathToFileURL(path.join(folder, 'index.js')).href,
    external: true,
  });

  it("gives the CMS's copy when neither the site nor its Astro has one", () => {
    const ours = writePackage(cmsModules(), NAME);
    expect(answer(plugin(), NAME, renderer())).toEqual(at(ours));
  });

  it("gives the copy of the site's Astro before the CMS's", () => {
    writePackage(cmsModules(), NAME);
    const nested = writePackage(path.join(siteAstro(), 'node_modules'), NAME);
    expect(answer(plugin(), NAME, renderer())).toEqual(at(nested));
  });

  it("leaves the import alone when the site has a copy, so the bundle finds the site's", () => {
    writePackage(cmsModules(), NAME);
    writePackage(path.join(siteAstro(), 'node_modules'), NAME);
    writePackage(siteModules(), NAME);
    expect(answer(plugin(), NAME, renderer())).toBeUndefined();
  });

  it("answers no import of Astro, of the site or of a folder beside the CMS's source", () => {
    writePackage(cmsModules(), NAME);
    for (const importer of [
      undefined,
      path.join(siteAstro(), 'dist', 'core', 'config', 'validate.js'),
      path.join(site, 'astro.config.mjs'),
      path.join(root, 'cms', 'src-other', 'markdown.ts'),
    ])
      expect(answer(plugin(), NAME, importer)).toBeUndefined();
  });

  it('answers no other package, and nothing when no copy is installed', () => {
    expect(answer(plugin(), NAME, renderer())).toBeUndefined();
    writePackage(cmsModules(), NAME);
    writePackage(cmsModules(), `${NAME}-other`);
    for (const specifier of [`${NAME}-other`, `${NAME}/server.js`])
      expect(answer(plugin(), specifier, renderer())).toBeUndefined();
  });

  it("finds this workspace's copy when no source folder is given", () => {
    const importer = path.join(import.meta.dirname, 'overlay', 'markdown.ts');
    expect(answer(draftMarkdown(site, siteAstro()), NAME, importer)).toEqual({
      id: expect.stringMatching(
        /^file:\/\/\/.*\/node_modules\/@astrojs\/markdown-remark\/dist\/index\.js$/,
      ),
      external: true,
    });
  });
});
