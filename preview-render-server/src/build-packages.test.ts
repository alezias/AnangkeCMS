import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cmsPackages } from './build-packages.ts';

const MARKDOWN = '@astrojs/markdown-remark';

let root: string;
let site: string;

beforeEach(() => {
  // The real path: on macOS and on some Windows machines the temp folder is reached through another name.
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'build-packages-')),
  );
  site = path.join(root, 'site', 'repo');
  fs.mkdirSync(site, { recursive: true });
  for (const name of ['renderer', 'contract'])
    fs.mkdirSync(path.join(root, 'cms', name, 'src', 'overlay'), {
      recursive: true,
    });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Writes a package with an `index.js`, an `index.cjs` for `require` and a `server.js`, and returns its folder. */
function writePackage(nodeModules: string, name: string): string {
  const folder = path.join(nodeModules, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    JSON.stringify({
      name,
      exports: {
        '.': { require: './index.cjs', import: './index.js' },
        './server.js': './server.js',
      },
    }),
  );
  for (const file of ['index.js', 'index.cjs', 'server.js'])
    fs.writeFileSync(path.join(folder, file), '');
  return folder;
}

const cmsModules = () => path.join(root, 'cms', 'node_modules');
const siteModules = () => path.join(root, 'site', 'node_modules');
const siteAstro = () => path.join(siteModules(), 'astro');
const sources = () =>
  ['renderer', 'contract'].map((name) => path.join(root, 'cms', name, 'src'));
const ofRenderer = () =>
  path.join(root, 'cms', 'renderer', 'src', 'overlay', 'markdown.ts');
const ofContract = () => path.join(root, 'cms', 'contract', 'src', 'json.ts');

const plugin = () => cmsPackages(site, siteAstro(), sources());

/** What the plugin answers, called as Vite calls it. */
function answer(made: Plugin, source: string, importer?: string): unknown {
  const hook = made.resolveId;
  if (typeof hook !== 'function') throw new Error('resolveId is no function');
  return hook.call({} as never, source, importer, {} as never);
}

/** The answer for a copy in `folder`: outside the bundle, by its address. */
const at = (folder: string, file = 'index.js') => ({
  id: pathToFileURL(path.join(folder, file)).href,
  external: true,
});
const compiledIn = (folder: string, file: string) =>
  path.join(folder, file).replaceAll('\\', '/');

describe('an import of the CMS', () => {
  it("gets the CMS's copy, whether the site has another one or none", () => {
    const ours = writePackage(cmsModules(), 'zod');
    for (const importer of [ofRenderer(), ofContract(), `${ofContract()}?v=1`])
      expect(answer(plugin(), 'zod', importer)).toEqual(at(ours));
    writePackage(siteModules(), 'zod');
    expect(answer(plugin(), 'zod', ofContract())).toEqual(at(ours));
    expect(answer(plugin(), 'zod/server.js', ofContract())).toEqual(
      at(ours, 'server.js'),
    );
  });

  it('gets the copy beside its importer first', () => {
    writePackage(cmsModules(), 'zod');
    const nested = writePackage(
      path.join(root, 'cms', 'contract', 'node_modules'),
      'zod',
    );
    expect(answer(plugin(), 'zod', ofContract())).toEqual(at(nested));
  });

  it('is left alone when it is no installed package, or is astro', () => {
    writePackage(cmsModules(), 'astro');
    writePackage(siteModules(), 'astro');
    const contract = path.join(root, 'cms', 'contract');
    fs.writeFileSync(
      path.join(contract, 'package.json'),
      '{"name":"contract","exports":"./src/json.js"}',
    );
    fs.writeFileSync(path.join(contract, 'src', 'json.js'), '');
    fs.symlinkSync(contract, path.join(cmsModules(), 'contract'), 'junction');
    for (const source of [
      'astro',
      'astro/server.js',
      'contract',
      './json.ts',
      'node:fs',
      'fs',
      'virtual:preview-site',
      'not-installed',
    ])
      expect(answer(plugin(), source, ofRenderer())).toBeUndefined();
  });

  it('is left alone when the site resolves the same copy', () => {
    writePackage(path.join(root, 'node_modules'), 'zod');
    expect(answer(plugin(), 'zod', ofContract())).toBeUndefined();
  });

  it('is not an import of the site, of a package or of a folder beside the source', () => {
    writePackage(cmsModules(), 'zod');
    writePackage(siteModules(), 'zod');
    for (const importer of [
      undefined,
      path.join(site, 'src', 'pages', 'index.astro'),
      path.join(siteAstro(), 'dist', 'index.js'),
      path.join(root, 'cms', 'contract', 'src-other', 'json.ts'),
    ])
      expect(answer(plugin(), 'zod', importer)).toBeUndefined();
  });
});

describe('the Node adapter', () => {
  it("is the CMS's for every importer, and is compiled in", () => {
    const ours = writePackage(cmsModules(), '@astrojs/node');
    writePackage(siteModules(), '@astrojs/node');
    for (const importer of [undefined, path.join(site, 'astro.config.mjs')]) {
      expect(answer(plugin(), '@astrojs/node', importer)).toBe(
        compiledIn(ours, 'index.js'),
      );
      expect(answer(plugin(), '@astrojs/node/server.js', importer)).toBe(
        compiledIn(ours, 'server.js'),
      );
    }
  });

  it("has its own dependencies from the CMS, and the site's astro", () => {
    const adapter = writePackage(cmsModules(), '@astrojs/node');
    const ours = writePackage(cmsModules(), 'send');
    writePackage(siteModules(), 'send');
    writePackage(siteModules(), 'astro');
    const importer = path.join(adapter, 'server.js');
    expect(answer(plugin(), 'send', importer)).toEqual(at(ours));
    expect(answer(plugin(), 'astro/server.js', importer)).toBeUndefined();
    const beside = writePackage(cmsModules(), '@astrojs/node-other');
    expect(
      answer(plugin(), 'send', path.join(beside, 'index.js')),
    ).toBeUndefined();
  });
});

describe('the renderer of Markdown drafts', () => {
  it("is the copy of the site, then of the site's Astro, then the CMS's", () => {
    const ours = writePackage(cmsModules(), MARKDOWN);
    fs.mkdirSync(siteAstro(), { recursive: true });
    expect(answer(plugin(), MARKDOWN, ofRenderer())).toEqual(at(ours));
    const nested = writePackage(
      path.join(siteAstro(), 'node_modules'),
      MARKDOWN,
    );
    expect(answer(plugin(), MARKDOWN, ofRenderer())).toEqual(at(nested));
    writePackage(siteModules(), MARKDOWN);
    // Left alone: the bundle finds the site's copy by itself.
    expect(answer(plugin(), MARKDOWN, ofRenderer())).toBeUndefined();
  });

  it('is not given to Astro or to the site', () => {
    writePackage(cmsModules(), MARKDOWN);
    for (const importer of [
      path.join(siteAstro(), 'dist', 'core', 'config', 'validate.js'),
      path.join(site, 'astro.config.mjs'),
    ])
      expect(answer(plugin(), MARKDOWN, importer)).toBeUndefined();
  });
});

describe('cmsPackages', () => {
  it("knows this workspace's own source folders", () => {
    const made = cmsPackages(site, siteAstro());
    const workspace = path.resolve(import.meta.dirname, '../..');
    for (const name of [
      'preview-render-server',
      'preview-contract',
      'preview-protocol',
      'cms-contract',
    ])
      expect(
        answer(made, 'zod', path.join(workspace, name, 'src', 'x.ts')),
      ).toEqual({
        id: expect.stringMatching(
          /^file:\/\/\/.*\/node_modules\/zod\/index\.js$/,
        ),
        external: true,
      });
  });

  it('answers only in the environments of the server', () => {
    const { applyToEnvironment } = plugin();
    const applies = (consumer: string) =>
      applyToEnvironment?.({ config: { consumer } } as never);
    expect([applies('server'), applies('client')]).toEqual([true, false]);
  });
});
