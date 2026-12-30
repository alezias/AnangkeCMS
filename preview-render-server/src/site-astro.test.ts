import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  linkSiteAstro,
  resolveAstroFromSite,
  resolveSiteAstro,
  SUPPORTED_ASTRO_RANGE,
} from './site-astro.ts';

interface HookContext {
  parentURL?: string;
  conditions?: string[];
}
type NextResolve = (specifier: string, context: HookContext) => unknown;
type ResolveHook = (
  specifier: string,
  context: HookContext,
  nextResolve: NextResolve,
) => unknown;
interface ResolveHookTable {
  resolve?: ResolveHook;
}

// The tables that resolveAstroFromSite registers are kept here, not registered: a registered hook would also route
// the imports of this test run. The child-process tests below still run the real hook.
const hookState = vi.hoisted(() => ({ tables: [] as ResolveHookTable[] }));
vi.mock('node:module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:module')>();
  return {
    ...actual,
    registerHooks(table: ResolveHookTable) {
      hookState.tables.push(table);
      return { deregister() {} };
    },
  };
});

// A folder per test, in the OS temp folder: no node_modules above it, so a site folder there resolves no astro.
// The real path, because Node gives a module its real address, and the temp folder can sit behind a link (on macOS
// /var is a link to /private/var).
const folders: string[] = [];
function tempFolder(): string {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'site-astro-')),
  );
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0))
    fs.rmSync(folder, { recursive: true, force: true });
});

/** A package.json text for an astro package stub at `version`. */
const astroManifest = (version: string): string =>
  JSON.stringify({ name: 'astro', version, main: 'index.js' });

/** A site folder whose node_modules holds an astro package stub with the given package.json text. */
function siteWithAstro(manifest: string): string {
  const site = tempFolder();
  fs.writeFileSync(path.join(site, 'package.json'), '{"name":"site"}\n');
  const astro = path.join(site, 'node_modules', 'astro');
  fs.mkdirSync(astro, { recursive: true });
  fs.writeFileSync(path.join(astro, 'package.json'), manifest);
  fs.writeFileSync(path.join(astro, 'index.js'), 'export {};\n');
  return site;
}

/** The error that `run` throws. */
function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('resolveSiteAstro', () => {
  it("resolves the site's own astro, not the workspace's copy", () => {
    const site = siteWithAstro(astroManifest('7.3.1'));
    const workspaceAstro = fs.realpathSync(
      path.dirname(
        createRequire(import.meta.url).resolve('astro/package.json'),
      ),
    );
    const found = resolveSiteAstro(site);
    expect(found).toEqual({
      packageRoot: fs.realpathSync(path.join(site, 'node_modules', 'astro')),
      entry: fs.realpathSync(
        path.join(site, 'node_modules', 'astro', 'index.js'),
      ),
      version: '7.3.1',
    });
    expect(found.packageRoot).not.toBe(workspaceAstro);
  });

  it('resolves the workspace astro for a site folder with no node_modules of its own', () => {
    const workspaceAstro = fs.realpathSync(
      path.dirname(
        createRequire(import.meta.url).resolve('astro/package.json'),
      ),
    );
    const site = path.resolve(
      import.meta.dirname,
      '../test/fixtures/isolation-a',
    );
    expect(resolveSiteAstro(site).packageRoot).toBe(workspaceAstro);
  });

  it('refuses a site with no astro in its folder or above it, naming the folder', () => {
    const folder = tempFolder();
    expect(errorOf(() => resolveSiteAstro(folder))).toMatchObject({
      name: 'SiteAstroError',
      code: 'no-astro',
      message: `No astro is installed for the site at ${folder}: Node finds none in that folder or above it. Install the Astro version the site's package.json names before the preview is built.`,
    });
  });

  it('refuses an astro package whose package.json has no version', () => {
    const site = siteWithAstro('{"name":"astro"}');
    const manifest = fs.realpathSync(
      path.join(site, 'node_modules', 'astro', 'package.json'),
    );
    expect(errorOf(() => resolveSiteAstro(site))).toMatchObject({
      name: 'SiteAstroError',
      code: 'no-astro',
      message: `${manifest} has no version`,
    });
  });

  it('refuses an astro package whose version is not a string, as one with no version', () => {
    const site = siteWithAstro('{"version":7}');
    const manifest = fs.realpathSync(
      path.join(site, 'node_modules', 'astro', 'package.json'),
    );
    expect(errorOf(() => resolveSiteAstro(site))).toMatchObject({
      name: 'SiteAstroError',
      code: 'no-astro',
      message: `${manifest} has no version`,
    });
  });

  it.each([
    ['7.2.9'],
    ['7.3.0'],
    ['6.9.9'],
    ['8.0.0'],
    ['9.0.0'],
    ['7.3'],
    ['7.3.1.1'],
    ['v7.3.1'],
    ['7.3.1+'],
    ['7.3.1-beta.1'],
    ['7.4.0-rc.1'],
    ['8.0.0-beta.1'],
  ])(
    'refuses Astro %s, naming the site version and the supported range',
    (version) => {
      const site = siteWithAstro(astroManifest(version));
      const packageRoot = fs.realpathSync(
        path.join(site, 'node_modules', 'astro'),
      );
      expect(errorOf(() => resolveSiteAstro(site))).toMatchObject({
        name: 'SiteAstroError',
        code: 'unsupported-version',
        message: `The site's Astro is ${version} (${packageRoot}), but the preview supports Astro >=7.3.1 <8.0.0. Install a supported version in the site's folder and build again.`,
      });
    },
  );

  it.each([['7.3.1'], ['7.3.2'], ['7.4.0'], ['7.4.14'], ['7.99.99']])(
    'accepts Astro %s',
    (version) => {
      const site = siteWithAstro(astroManifest(version));
      expect(resolveSiteAstro(site).version).toBe(version);
    },
  );

  it('accepts build metadata on a supported version, and keeps it in the version', () => {
    const site = siteWithAstro(astroManifest('7.3.1+build.5'));
    expect(resolveSiteAstro(site).version).toBe('7.3.1+build.5');
  });

  it('declares the same range as the peer dependency of this package', () => {
    const pkg: { peerDependencies?: Record<string, string> } = JSON.parse(
      fs.readFileSync(
        path.resolve(import.meta.dirname, '../package.json'),
        'utf8',
      ),
    );
    expect(SUPPORTED_ASTRO_RANGE).toBe('>=7.3.1 <8.0.0');
    expect(pkg.peerDependencies).toEqual({ astro: SUPPORTED_ASTRO_RANGE });
  });
});

describe('the pre-release override of resolveSiteAstro', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** The message that resolveSiteAstro gives for `version` at `site`, when it refuses the version. */
  function refusedMessage(site: string, version: string): string {
    const packageRoot = fs.realpathSync(
      path.join(site, 'node_modules', 'astro'),
    );
    return `The site's Astro is ${version} (${packageRoot}), but the preview supports Astro >=7.3.1 <8.0.0. Install a supported version in the site's folder and build again.`;
  }

  /** Runs `run` with stderr captured: the value it returns or the error it throws, and the text written to stderr. */
  function captureStderr(run: () => unknown): {
    outcome: unknown;
    written: string[];
  } {
    const written: string[] = [];
    const spy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        written.push(String(chunk));
        return true;
      });
    let outcome: unknown;
    try {
      outcome = run();
    } catch (error) {
      outcome = error;
    } finally {
      spy.mockRestore();
    }
    return { outcome, written };
  }

  it('refuses a pre-release when the override is unset, with the range message, and writes nothing', () => {
    vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', undefined);
    const site = siteWithAstro(astroManifest('7.4.4-beta.0'));
    const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
    expect(outcome).toMatchObject({
      name: 'SiteAstroError',
      code: 'unsupported-version',
      message: refusedMessage(site, '7.4.4-beta.0'),
    });
    expect(written).toEqual([]);
  });

  it.each(['true', '0', '', 'yes', ' 1'])(
    'refuses a pre-release when the override is %j, which is not 1, and writes nothing',
    (value) => {
      vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', value);
      const site = siteWithAstro(astroManifest('7.4.4-beta.0'));
      const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
      expect(outcome).toMatchObject({
        name: 'SiteAstroError',
        code: 'unsupported-version',
        message: refusedMessage(site, '7.4.4-beta.0'),
      });
      expect(written).toEqual([]);
    },
  );

  it('accepts an in-range pre-release when the override is 1, and writes the one warning line', () => {
    vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', '1');
    const site = siteWithAstro(astroManifest('7.4.4-beta.0'));
    const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
    expect(outcome).toMatchObject({ version: '7.4.4-beta.0' });
    expect(written).toEqual([
      'Astro 7.4.4-beta.0 is a pre-release, accepted because PREVIEW_ALLOW_PRERELEASE_ASTRO=1 (canary only).\n',
    ]);
  });

  it('accepts a supported release with no pre-release tag when the override is 1, and writes nothing', () => {
    vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', '1');
    const site = siteWithAstro(astroManifest('7.3.1'));
    const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
    expect(outcome).toMatchObject({ version: '7.3.1' });
    expect(written).toEqual([]);
  });

  it.each([
    '7.3.0-beta.1',
    '8.0.0-beta.1',
    '7.4.0-',
    '7.4.0-beta_1',
    '7.4-beta.1',
  ])(
    'refuses %s when the override is 1, because the override relaxes only the pre-release tag, and writes nothing',
    (version) => {
      vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', '1');
      const site = siteWithAstro(astroManifest(version));
      const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
      expect(outcome).toMatchObject({
        name: 'SiteAstroError',
        code: 'unsupported-version',
        message: refusedMessage(site, version),
      });
      expect(written).toEqual([]);
    },
  );

  it('refuses a pre-release with build metadata when the override is unset', () => {
    vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', undefined);
    const site = siteWithAstro(astroManifest('7.4.0-beta.1+build.5'));
    const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
    expect(outcome).toMatchObject({
      name: 'SiteAstroError',
      code: 'unsupported-version',
      message: refusedMessage(site, '7.4.0-beta.1+build.5'),
    });
    expect(written).toEqual([]);
  });

  it('accepts a pre-release with build metadata when the override is 1, keeps the metadata in the version, and names it in the warning', () => {
    vi.stubEnv('PREVIEW_ALLOW_PRERELEASE_ASTRO', '1');
    const site = siteWithAstro(astroManifest('7.4.0-beta.1+build.5'));
    const { outcome, written } = captureStderr(() => resolveSiteAstro(site));
    expect(outcome).toMatchObject({ version: '7.4.0-beta.1+build.5' });
    expect(written).toEqual([
      'Astro 7.4.0-beta.1+build.5 is a pre-release, accepted because PREVIEW_ALLOW_PRERELEASE_ASTRO=1 (canary only).\n',
    ]);
  });
});

describe('linkSiteAstro', () => {
  it("makes the bundle's own astro imports resolve to the site's package", () => {
    const { packageRoot } = resolveSiteAstro(
      siteWithAstro(astroManifest('7.3.1')),
    );
    const outDir = tempFolder();
    linkSiteAstro(outDir, packageRoot);
    // The server entry sits in server/, and resolves astro from the bundle's node_modules.
    const fromEntry = createRequire(path.join(outDir, 'server', 'entry.mjs'));
    expect(fromEntry.resolve('astro/package.json')).toBe(
      path.join(packageRoot, 'package.json'),
    );
  });

  it('creates the bundle folder and its node_modules when neither exists yet', () => {
    const { packageRoot } = resolveSiteAstro(
      siteWithAstro(astroManifest('7.3.1')),
    );
    const outDir = path.join(tempFolder(), 'bundles', 'next');
    linkSiteAstro(outDir, packageRoot);
    expect(fs.realpathSync(path.join(outDir, 'node_modules', 'astro'))).toBe(
      fs.realpathSync(packageRoot),
    );
  });

  it("leaves the site's astro in place when the bundle is deleted", () => {
    const { packageRoot } = resolveSiteAstro(
      siteWithAstro(astroManifest('7.3.1')),
    );
    const outDir = tempFolder();
    linkSiteAstro(outDir, packageRoot);
    fs.rmSync(outDir, { recursive: true, force: true });
    expect(fs.existsSync(path.join(packageRoot, 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(packageRoot, 'package.json'))).toBe(true);
  });
});

describe('resolveAstroFromSite', () => {
  // A site whose astro package exports `./errors` with a marker, so an import of `astro/errors` shows which copy ran.
  function siteWithMarker(marker: string): string {
    const site = siteWithAstro(
      JSON.stringify({
        name: 'astro',
        version: '7.3.1',
        exports: {
          './package.json': './package.json',
          './errors': './errors.js',
        },
      }),
    );
    fs.writeFileSync(
      path.join(site, 'node_modules', 'astro', 'errors.js'),
      `export const marker = ${JSON.stringify(marker)};\n`,
    );
    return site;
  }

  /** A module in `folder` that imports `astro/errors` and exports the marker it finds. */
  function importerIn(folder: string): string {
    const file = path.join(folder, 'index.mjs');
    fs.writeFileSync(
      file,
      "import { marker } from 'astro/errors';\nexport { marker };\n",
    );
    return pathToFileURL(file).href;
  }

  /**
   * Imports `target` in a fresh Node process, after registering the hook for `adapter` (when `register` is set) and
   * deregistering it again (when `deregister` is set). Vitest loads modules itself, so the hook is tested in Node.
   * Returns the marker the import saw, or the error code it failed with.
   */
  function importInNode(
    target: string,
    options: {
      site: string;
      adapter: string;
      register: boolean;
      deregister?: boolean;
    },
  ): { marker?: string; code?: string } {
    const script = `
      const { resolveAstroFromSite } = await import(process.env.SITE_ASTRO);
      const hook = process.env.REGISTER === '1'
        ? resolveAstroFromSite(process.env.SITE, process.env.ADAPTER)
        : undefined;
      if (process.env.DEREGISTER === '1') hook.deregister();
      try {
        const loaded = await import(process.env.TARGET);
        console.log(JSON.stringify({ marker: loaded.marker }));
      } catch (error) {
        console.log(JSON.stringify({ code: error.code }));
      }
    `;
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          SITE_ASTRO: pathToFileURL(
            path.join(import.meta.dirname, 'site-astro.ts'),
          ).href,
          SITE: options.site,
          ADAPTER: options.adapter,
          TARGET: target,
          REGISTER: options.register ? '1' : '0',
          DEREGISTER: options.deregister ? '1' : '0',
        },
      },
    );
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout.trim()) as {
      marker?: string;
      code?: string;
    };
  }

  it("resolves the astro imports of the modules in the package folder from the site's folder", () => {
    const site = siteWithMarker('site');
    const adapter = tempFolder();
    const url = importerIn(adapter);
    expect(importInNode(url, { site, adapter, register: true })).toEqual({
      marker: 'site',
    });
  });

  it('leaves the astro imports of modules outside the package folder as they were', () => {
    const site = siteWithMarker('site');
    const adapter = tempFolder();
    const url = importerIn(tempFolder());
    expect(importInNode(url, { site, adapter, register: true })).toEqual({
      code: 'ERR_MODULE_NOT_FOUND',
    });
  });

  it('stops routing once the handle is deregistered', () => {
    const site = siteWithMarker('site');
    const adapter = tempFolder();
    const url = importerIn(adapter);
    expect(
      importInNode(url, { site, adapter, register: true, deregister: true }),
    ).toEqual({ code: 'ERR_MODULE_NOT_FOUND' });
  });
});

describe('the resolve hook of resolveAstroFromSite', () => {
  /** A site folder, a package folder for the hook, and the URLs the tests import from. */
  function hookSetup() {
    const site = tempFolder();
    const packageDir = tempFolder();
    return {
      site,
      packageDir,
      inside: pathToFileURL(path.join(packageDir, 'adapter.mjs')).href,
      siteManifest: pathToFileURL(path.join(site, 'package.json')).href,
    };
  }

  /** The resolve function that `resolveAstroFromSite` registers for this site and package folder. */
  function resolveHookFor(site: string, packageDir: string): ResolveHook {
    hookState.tables.splice(0);
    resolveAstroFromSite(site, packageDir);
    const table = hookState.tables[0];
    if (table?.resolve === undefined)
      throw new Error('resolveAstroFromSite registered no resolve hook');
    return table.resolve;
  }

  /** Runs `specifier` through `resolve`: the result it returns, and the calls it made to the next resolver. */
  function resolveThrough(
    resolve: ResolveHook,
    specifier: string,
    context: HookContext,
  ) {
    const calls: Array<{ specifier: string; context: HookContext }> = [];
    const result = resolve(specifier, context, (next, nextContext) => {
      calls.push({ specifier: next, context: nextContext });
      return { url: next };
    });
    return { result, calls };
  }

  it('returns the handle of the hook it registers', () => {
    const { site, packageDir } = hookSetup();
    expect(resolveAstroFromSite(site, packageDir)).toEqual({
      deregister: expect.any(Function),
    });
  });

  it.each(['astro', 'astro/errors', 'astro/package.json'])(
    "sends the import %s from the package folder to the site's package.json, and keeps the rest of its context",
    (specifier) => {
      const { site, packageDir, inside, siteManifest } = hookSetup();
      const resolve = resolveHookFor(site, packageDir);
      expect(
        resolveThrough(resolve, specifier, {
          conditions: ['node', 'import'],
          parentURL: inside,
        }),
      ).toEqual({
        result: { url: specifier },
        calls: [
          {
            specifier,
            context: {
              conditions: ['node', 'import'],
              parentURL: siteManifest,
            },
          },
        ],
      });
    },
  );

  it.each(['react', '@astrojs/node', 'astro-helpers', './helper.mjs'])(
    'leaves the import %s from the package folder as it was',
    (specifier) => {
      const { site, packageDir, inside } = hookSetup();
      const resolve = resolveHookFor(site, packageDir);
      expect(
        resolveThrough(resolve, specifier, { parentURL: inside }).calls,
      ).toEqual([{ specifier, context: { parentURL: inside } }]);
    },
  );

  it('leaves an astro import from outside the package folder as it was, also from a folder that only starts the same', () => {
    const { site, packageDir } = hookSetup();
    const resolve = resolveHookFor(site, packageDir);
    for (const parentURL of [
      pathToFileURL(path.join(tempFolder(), 'other.mjs')).href,
      pathToFileURL(path.join(`${packageDir}-sibling`, 'other.mjs')).href,
    ]) {
      expect(
        resolveThrough(resolve, 'astro/errors', { parentURL }).calls,
      ).toEqual([{ specifier: 'astro/errors', context: { parentURL } }]);
    }
  });

  it('passes an astro import with no parent URL on as it was', () => {
    const { site, packageDir } = hookSetup();
    const resolve = resolveHookFor(site, packageDir);
    expect(
      resolveThrough(resolve, 'astro/errors', { conditions: [] }).calls,
    ).toEqual([{ specifier: 'astro/errors', context: { conditions: [] } }]);
  });
});
