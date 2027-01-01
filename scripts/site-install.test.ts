import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installedHash } from '../cms-server/src/preview/installed-packages.ts';
import {
  type InstallDeps,
  installOptions,
  localPackages,
  npmArguments,
  npmEnvironment,
  npmrcSecrets,
  realInstallDeps,
  runSiteInstall,
  withoutSecrets,
} from './site-install.ts';

const USAGE =
  'Usage: npm run site:install -- <config file> <site folder> [--allow-scripts], or npm run site:install -- <site folder> --to <folder> [--allow-scripts]';
const LOCK = '{"lockfileVersion":3,"packages":{}}';

let root: string;
let site: string;
let target: string;
let printed: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'site-install-'));
  site = join(root, 'site');
  target = join(root, 'target');
  printed = [];
  // The repository of the site: no folder above it is asked for a lockfile.
  mkdirSync(join(site, '.git'), { recursive: true });
  inSite('package.json', '{"type":"commonjs","dependencies":{"astro":"^7"}}');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function inSite(file: string, text: string): void {
  writeFileSync(join(site, file), text);
}

/** A run of npm: what it was given, and the files that were in the folder it ran in. */
interface NpmRun {
  args: readonly string[];
  files: Record<string, string>;
}

/** An npm that installs one package, `version`, prints `lines` and ends with `code`. */
function fakeNpm(version: string, code = 0, lines: string[] = []) {
  const runs: NpmRun[] = [];
  const npm: InstallDeps['npm'] = async (args, folder, print) => {
    runs.push({
      args,
      files: Object.fromEntries(
        readdirSync(folder).map((name) => [
          name,
          readFileSync(join(folder, name), 'utf8'),
        ]),
      ),
    });
    mkdirSync(join(folder, 'node_modules', 'astro'), { recursive: true });
    writeFileSync(join(folder, 'node_modules', 'astro', 'version'), version);
    for (const line of lines) print(line);
    return code;
  };
  return { npm, runs };
}

function depsWith(more: Partial<InstallDeps> = {}): InstallDeps {
  return {
    npm: fakeNpm('1').npm,
    rename: renameSync,
    print: (line) => printed.push(line),
    env: {},
    ...more,
  };
}

const installedVersion = () =>
  readFileSync(join(target, 'node_modules', 'astro', 'version'), 'utf8');
const installTo = (deps: InstallDeps, ...more: string[]) =>
  runSiteInstall([site, '--to', target, ...more], deps);

describe('installOptions', () => {
  it('reads the two forms', () => {
    expect(installOptions(['cms.config.ts', '../site'])).toStrictEqual({
      siteFolder: '../site',
      config: 'cms.config.ts',
      to: undefined,
      allowScripts: false,
    });
    expect(
      installOptions(['../site', '--to', '/app', '--allow-scripts']),
    ).toStrictEqual({
      siteFolder: '../site',
      config: undefined,
      to: '/app',
      allowScripts: true,
    });
  });

  it.each([
    [[]],
    [['site']],
    [['a', 'b', 'c']],
    [['cms.config.ts', 'site', '--to', '/app']],
    [['site', '--to']],
    [['site', '--to=']],
    [['cms.config.ts', '']],
    [['a', 'b', '--dev']],
  ])('has no answer for %j', (argv) => {
    expect(installOptions(argv)).toBeUndefined();
  });
});

describe('localPackages', () => {
  it('names the packages of package.json that come from a path', () => {
    expect(
      localPackages(
        {
          dependencies: { a: 'file:../a', astro: '^7.0.0', b: 'link:../b' },
          devDependencies: { c: 'workspace:*', d: 'github:o/r' },
          optionalDependencies: { __proto__x: './e' },
          peerDependencies: { f: 'file:../f' },
        },
        undefined,
      ),
    ).toStrictEqual([
      'a (file:../a)',
      'b (link:../b)',
      'c (workspace:*)',
      '__proto__x (./e)',
    ]);
  });

  it('names those that only the lockfile has, each once', () => {
    expect(
      localPackages(
        { dependencies: { a: 'file:../a' } },
        {
          packages: {
            '': { name: 'site' },
            'packages/ui': { version: '1.0.0' },
            'node_modules/a': { resolved: '../a', link: true },
            'node_modules/@s/ui': { resolved: 'packages/ui', link: true },
            'node_modules/x/node_modules/y': { resolved: 'file:y.tgz' },
            'node_modules/astro': {
              resolved: 'https://registry.npmjs.org/astro/-/astro-7.3.1.tgz',
            },
            'node_modules/odd': null,
          },
        },
      ),
    ).toStrictEqual(['a (file:../a)', '@s/ui (packages/ui)', 'y (file:y.tgz)']);
  });

  it.each([{}, { dependencies: [] }, { dependencies: { a: 1 } }])(
    'is empty for %j',
    (manifest) => {
      expect(localPackages(manifest, { packages: [] })).toStrictEqual([]);
    },
  );
});

describe('npmArguments', () => {
  it('runs npm ci with the development packages and without scripts', () => {
    expect(npmArguments('/f', true, false)).toStrictEqual([
      'ci',
      '--prefix',
      '/f',
      '--include=dev',
      '--ignore-scripts',
      '--install-strategy=hoisted',
      '--dry-run=false',
      '--global=false',
      '--no-audit',
      '--no-fund',
    ]);
  });

  it('runs npm install without a lockfile, and allows scripts when asked', () => {
    const args = npmArguments('/f', false, true);
    expect(args[0]).toBe('install');
    expect(args).toContain('--no-ignore-scripts');
    expect(args).not.toContain('--ignore-scripts');
  });
});

describe('npmEnvironment', () => {
  it("leaves out what npm run adds for this repository, and keeps the user's settings", () => {
    const kept = {
      PATH: '/bin',
      npm_execpath: '/npm-cli.js',
      NPM_CONFIG_REGISTRY: 'https://r.example',
      npm_config_cache: '/cache',
    };
    expect(
      npmEnvironment({
        ...kept,
        npm_config_legacy_peer_deps: 'true',
        npm_config_local_prefix: '/repo',
        npm_package_json: '/repo/package.json',
        npm_lifecycle_event: 'site:install',
      }),
    ).toStrictEqual(kept);
  });
});

describe('npmrcSecrets', () => {
  it('finds the values that sign in, longest first', () => {
    const text = [
      '# _authToken=comment',
      '; _authToken=comment',
      'registry=https://r.example/',
      'legacy-peer-deps=true',
      '//r.example/:_authToken = "abc-1"',
      '//r.example/:always-auth=true',
      '_password=pw\r',
      '//s.example/:_authToken=${TOKEN}',
      '//t.example/:_authToken=${ABSENT?}',
      'proxy=http://me:hunter2@proxy.example:80/',
      'email=',
      'no-value',
    ].join('\n');
    expect(npmrcSecrets(text, { TOKEN: 'from-the-environment' })).toStrictEqual(
      [
        'from-the-environment',
        '${ABSENT?}',
        'me:hunter2',
        '${TOKEN}',
        'hunter2',
        'abc-1',
        'pw',
      ],
    );
  });
});

describe('withoutSecrets', () => {
  it('hides every place a secret is in, and nothing without one', () => {
    expect(withoutSecrets('a tok b tok-long', ['tok-long', 'tok'])).toBe(
      'a *** b ***',
    );
    expect(withoutSecrets('a tok', [])).toBe('a tok');
  });
});

describe('site:install', () => {
  it('prints its usage for a command line it cannot read', async () => {
    expect(await runSiteInstall([], depsWith())).toBe(1);
    expect(printed).toStrictEqual([USAGE]);
  });

  it("installs from the site's own files, and brings only node_modules to the target", async () => {
    inSite('package-lock.json', LOCK);
    inSite('.npmrc', 'legacy-peer-deps=true\n');
    inSite('other.txt', 'not copied');
    const { npm, runs } = fakeNpm('7.3.1');
    expect(await installTo(depsWith({ npm }))).toBe(0);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.args[0]).toBe('ci');
    expect(runs[0]?.files).toStrictEqual({
      'package.json': JSON.stringify(
        { type: 'commonjs', dependencies: { astro: '^7' } },
        null,
        2,
      ),
      'package-lock.json': LOCK,
      '.npmrc': 'legacy-peer-deps=true\n',
    });
    // No package.json: this site's would make a config file beside it a CommonJS module.
    expect(readdirSync(target)).toStrictEqual(['node_modules']);
    expect(installedVersion()).toBe('7.3.1');
    expect(
      JSON.parse(
        readFileSync(
          join(target, 'node_modules', '.site-packages.json'),
          'utf8',
        ),
      ),
    ).toStrictEqual({
      source: 'package-lock.json',
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(printed).toStrictEqual([
      `Installing the packages of ${site} into ${join(target, 'node_modules')}`,
      `Installed the site's packages in ${join(target, 'node_modules')}. Start the CMS again to use them.`,
    ]);
  });

  it("puts them in the CMS's folder of the site that a config names", async () => {
    inSite('package-lock.json', LOCK);
    const config = join(root, 'cms.config.mjs');
    writeFileSync(
      config,
      `export default { site: 'my-site', remote: 'https://h.example/r.git', previewSiteConfig: 's.ts',
        origins: { cms: 'http://cms.localhost:4400', preview: 'http://preview.localhost:4401' } };`,
    );
    expect(await runSiteInstall([config, site], depsWith())).toBe(0);
    expect(readdirSync(join(root, '.cms', 'my-site'))).toStrictEqual([
      'node_modules',
    ]);
  });

  it('says so when there is no config file', async () => {
    const config = join(root, 'absent.ts');
    expect(await runSiteInstall([config, site], depsWith())).toBe(1);
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain(`There is no config file at ${config}`);
  });

  it('warns and installs from the ranges when the site has no npm lockfile', async () => {
    inSite('pnpm-lock.yaml', '');
    const { npm, runs } = fakeNpm('1');
    expect(await installTo(depsWith({ npm }))).toBe(0);
    expect(runs[0]?.args[0]).toBe('install');
    expect(printed[0]).toBe(
      "Warning: the site has no package-lock.json, so the packages are installed from the ranges in package.json. Their versions can differ from those of the site's own build.",
    );
    expect(
      JSON.parse(
        readFileSync(
          join(target, 'node_modules', '.site-packages.json'),
          'utf8',
        ),
      ).source,
    ).toBe('package.json');
  });

  it('refuses a local path, and names it', async () => {
    inSite('package.json', '{"dependencies":{"ui":"file:../ui"}}');
    const { npm, runs } = fakeNpm('1');
    expect(await installTo(depsWith({ npm }))).toBe(1);
    expect(printed).toStrictEqual([
      'These packages of the site come from a local path, which this command does not install: ui (file:../ui). Nothing was installed.',
    ]);
    expect(runs).toStrictEqual([]);
    expect(existsSync(target)).toBe(false);
  });

  it('refuses a site whose lockfile is in a folder above it, up to its repository', async () => {
    const app = join(site, 'apps', 'web');
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'package.json'), '{}');
    const run = () => runSiteInstall([app, '--to', target], depsWith());
    // Above the repository: another project's.
    writeFileSync(join(root, 'package-lock.json'), LOCK);
    expect(await run()).toBe(0);
    printed = [];
    inSite('package-lock.json', LOCK);
    expect(await run()).toBe(1);
    expect(printed).toStrictEqual([
      `The site has no lockfile of its own, and one is in a folder above it: ${join(site, 'package-lock.json')}. This command installs only a site with its own lockfile. Nothing was installed.`,
    ]);
  });

  it.each([
    'npm-shrinkwrap.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lock',
    'bun.lockb',
  ])(
    'refuses a site below a %s, and takes one that has its own',
    async (name) => {
      const app = join(site, 'web');
      mkdirSync(app);
      writeFileSync(join(app, 'package.json'), '{}');
      inSite(name, '');
      const run = () => runSiteInstall([app, '--to', target], depsWith());
      expect(await run()).toBe(1);
      expect(printed).toStrictEqual([
        `The site has no lockfile of its own, and one is in a folder above it: ${join(site, name)}. This command installs only a site with its own lockfile. Nothing was installed.`,
      ]);
      writeFileSync(join(app, 'yarn.lock'), '');
      expect(await run()).toBe(0);
      expect(printed[1]).toContain(
        'Warning: the site has no package-lock.json',
      );
    },
  );

  it.each([
    [['ui'], undefined, 1],
    [{ packages: ['ui'] }, undefined, 1],
    [[], undefined, 0],
    [['ui'], LOCK, 0],
  ])(
    'with "workspaces" %j and the lockfile %s, ends with %i',
    async (workspaces, lockfile, code) => {
      inSite('package.json', JSON.stringify({ workspaces }));
      if (lockfile !== undefined) inSite('package-lock.json', lockfile);
      expect(await installTo(depsWith())).toBe(code);
      if (code === 0) return;
      expect(printed).toStrictEqual([
        'The site\'s package.json has "workspaces": packages in other folders, which this command does not install. Nothing was installed.',
      ]);
    },
  );

  it("leaves the site's own scripts out, also with --allow-scripts, and names those of an install", async () => {
    const scripts = {
      build: 'astro build',
      prepare: 'husky',
      postinstall: 'node tools/after-install.js',
      preinstall: 'node tools/check.js',
    };
    inSite('package.json', JSON.stringify({ name: 'site', scripts }));
    const { npm, runs } = fakeNpm('1');
    expect(await installTo(depsWith({ npm }), '--allow-scripts')).toBe(0);
    expect(JSON.parse(runs[0]?.files['package.json'] ?? '')).toStrictEqual({
      name: 'site',
    });
    expect(printed.at(-2)).toBe(
      "The site's own install scripts were not run: preinstall, postinstall.",
    );
    inSite('package.json', '{"scripts":{"prepare":"husky"}}');
    printed = [];
    expect(await installTo(depsWith())).toBe(0);
    expect(printed.join('\n')).not.toContain('scripts');
  });

  it('records what npm installed: another version is another install, and the same versions are not', async () => {
    const hashOf = async (version: string) => {
      const npm: InstallDeps['npm'] = async (_args, folder) => {
        const astro = join(folder, 'node_modules', 'astro');
        mkdirSync(astro, { recursive: true });
        writeFileSync(join(astro, 'package.json'), '{}');
        writeFileSync(
          join(folder, 'node_modules', '.package-lock.json'),
          JSON.stringify({ packages: { 'node_modules/astro': { version } } }),
        );
        return 0;
      };
      expect(await installTo(depsWith({ npm }))).toBe(0);
      return installedHash(target);
    };
    // The site's package.json is the same each time.
    const first = await hashOf('7.3.1');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashOf('7.3.1')).toBe(first);
    expect(await hashOf('7.3.2')).not.toBe(first);
  });

  it('fails when npm ends well and installed nothing, unless the site names no package', async () => {
    await installTo(depsWith({ npm: fakeNpm('old').npm }));
    printed = [];
    const npm = () => Promise.resolve(0);
    expect(await installTo(depsWith({ npm }))).toBe(1);
    expect(printed.at(-1)).toBe(
      'npm ended without an error but installed no package, and nothing was changed. Read the lines above, and check the settings of npm.',
    );
    expect(installedVersion()).toBe('old');
    inSite('package.json', '{"dependencies":{}}');
    expect(await installTo(depsWith({ npm }))).toBe(0);
  });

  it('deletes what killed installs left, but only after an install that worked', async () => {
    const left = join(target, '.site-install-abc');
    mkdirSync(join(left, 'old'), { recursive: true });
    await installTo(depsWith({ npm: fakeNpm('1', 1).npm }));
    expect(readdirSync(target)).toStrictEqual(['.site-install-abc']);
    await installTo(depsWith());
    expect(readdirSync(target)).toStrictEqual(['node_modules']);
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)(
    'on %s deletes the copy of the .npmrc and ends',
    async (signal, code) => {
      inSite('.npmrc', '//r.example/:_authToken=s3cret-token\n');
      const before = process.listenerCount(signal);
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation(() => undefined as never);
      try {
        const npm: InstallDeps['npm'] = async (_args, folder) => {
          expect(existsSync(join(folder, '.npmrc'))).toBe(true);
          process.emit(signal, signal);
          expect(existsSync(join(folder, '.npmrc'))).toBe(false);
          expect(exit).toHaveBeenCalledExactlyOnceWith(code);
          return 1;
        };
        expect(await installTo(depsWith({ npm }))).toBe(1);
        expect(process.listenerCount(signal)).toBe(before);
      } finally {
        exit.mockRestore();
      }
    },
  );

  it.each([
    ['not json', 'is not valid JSON.'],
    ['[]', 'is not a JSON object.'],
  ])('refuses a package.json that holds %s', async (text, problem) => {
    inSite('package.json', text);
    expect(await installTo(depsWith())).toBe(1);
    expect(printed).toStrictEqual([`${join(site, 'package.json')} ${problem}`]);
  });

  it('refuses a folder with no package.json', async () => {
    rmSync(join(site, 'package.json'));
    expect(await installTo(depsWith())).toBe(1);
    expect(printed).toStrictEqual([`No package.json in ${site}. ${USAGE}`]);
  });

  it('keeps the old packages when the install fails, and names --allow-scripts', async () => {
    inSite('package-lock.json', LOCK);
    await installTo(depsWith({ npm: fakeNpm('old').npm }));
    printed = [];
    expect(await installTo(depsWith({ npm: fakeNpm('new', 7).npm }))).toBe(7);
    expect(installedVersion()).toBe('old');
    expect(readdirSync(target)).toStrictEqual(['node_modules']);
    expect(printed.at(-1)).toBe(
      'The install failed with exit code 7, and nothing was changed. Read the lines above. Install scripts are off: if a package needs its own, run the command again with --allow-scripts.',
    );
    await installTo(
      depsWith({ npm: fakeNpm('new', 7).npm }),
      '--allow-scripts',
    );
    expect(printed.at(-1)).toBe(
      'The install failed with exit code 7, and nothing was changed. Read the lines above.',
    );
  });

  it('replaces the old packages, and leaves nothing of them', async () => {
    await installTo(depsWith({ npm: fakeNpm('old').npm }));
    writeFileSync(join(target, 'node_modules', 'left-over'), '');
    expect(await installTo(depsWith({ npm: fakeNpm('new').npm }))).toBe(0);
    expect(installedVersion()).toBe('new');
    expect(existsSync(join(target, 'node_modules', 'left-over'))).toBe(false);
    expect(readdirSync(target)).toStrictEqual(['node_modules']);
  });

  it('has the old packages back when the new ones cannot take their place', async () => {
    await installTo(depsWith({ npm: fakeNpm('old').npm }));
    printed = [];
    const nodeModules = join(target, 'node_modules');
    const rename = (from: string, to: string): void => {
      if (to === nodeModules && !from.endsWith('old')) throw new Error('EPERM');
      renameSync(from, to);
    };
    expect(await installTo(depsWith({ npm: fakeNpm('new').npm, rename }))).toBe(
      1,
    );
    expect(installedVersion()).toBe('old');
    expect(readdirSync(target)).toStrictEqual(['node_modules']);
    expect(printed.at(-1)).toBe(
      `The new packages could not take the place of ${nodeModules} (EPERM). Stop the CMS, which can hold the old ones open, and run the command again.`,
    );
  });

  it('does not delete the old packages when they cannot be put back, and says where they are', async () => {
    await installTo(depsWith({ npm: fakeNpm('old').npm }));
    printed = [];
    const nodeModules = join(target, 'node_modules');
    const rename = (from: string, to: string): void => {
      if (to === nodeModules) throw new Error('EPERM');
      renameSync(from, to);
    };
    expect(await installTo(depsWith({ rename }))).toBe(1);
    const [staging = ''] = readdirSync(target);
    const old = join(target, staging, 'old');
    expect(readFileSync(join(old, 'astro', 'version'), 'utf8')).toBe('old');
    expect(printed).toContain(
      `The old packages are in ${old}: move that folder back to ${nodeModules}, or run the command again.`,
    );
  });

  it('does not replace a node_modules that it did not make, or a link to one', async () => {
    const nodeModules = join(target, 'node_modules');
    mkdirSync(nodeModules, { recursive: true });
    writeFileSync(join(nodeModules, 'mine'), '');
    const refusal = `${nodeModules} was not made by this command, so it is not replaced. Name another folder, or remove it first.`;
    expect(await installTo(depsWith())).toBe(1);
    expect(printed).toStrictEqual([refusal]);
    expect(readdirSync(nodeModules)).toStrictEqual(['mine']);

    rmSync(nodeModules, { recursive: true });
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, '.site-packages.json'), '{}');
    symlinkSync(elsewhere, nodeModules, 'junction');
    expect(await installTo(depsWith())).toBe(1);
    expect(printed.at(-1)).toBe(refusal);
  });

  it.each([0, 1])(
    'prints no token of the .npmrc and keeps no copy of it, when npm ends with %i',
    async (code) => {
      inSite('package-lock.json', LOCK);
      inSite(
        '.npmrc',
        '//r.example/:_authToken=s3cret-token\n//q.example/:_authToken=${NPM_TOKEN}\n',
      );
      const { npm } = fakeNpm('1', code, [
        'npm error 401 s3cret-token',
        'npm error env-token, s3cret-token',
      ]);
      await installTo(depsWith({ npm, env: { NPM_TOKEN: 'env-token' } }));
      expect(printed.slice(1, 3)).toStrictEqual([
        'npm error 401 ***',
        'npm error ***, ***',
      ]);
      expect(printed.join('\n')).not.toMatch(/s3cret|env-token/);
      expect(readdirSync(target)).toStrictEqual(
        code === 0 ? ['node_modules'] : [],
      );
    },
  );
});

describe('the real npm run', () => {
  /** Runs the real effect with a script in the place of npm's own. */
  async function runWith(script: string | undefined) {
    const cli = join(root, 'npm-cli.cjs');
    if (script !== undefined) writeFileSync(cli, script);
    vi.stubEnv('npm_execpath', script === undefined ? undefined : cli);
    vi.stubEnv('npm_config_legacy_peer_deps', 'true');
    try {
      const lines: string[] = [];
      const code = await realInstallDeps.npm(['ci', 'a b'], site, (line) =>
        lines.push(line),
      );
      return { code, lines: lines.sort() };
    } finally {
      vi.unstubAllEnvs();
    }
  }

  it('gives npm the arguments and the folder, and passes on each line and the exit code', async () => {
    const result = await runWith(
      `console.log(JSON.stringify(process.argv.slice(2)));
       console.error('in ' + require('node:path').basename(process.cwd()));
       console.log('peer ' + process.env.npm_config_legacy_peer_deps);
       process.exitCode = 3;`,
    );
    expect(result).toStrictEqual({
      code: 3,
      lines: ['["ci","a b"]', 'in site', 'peer undefined'],
    });
  });

  it('says to use npm run when it cannot find npm', async () => {
    expect(await runWith(undefined)).toStrictEqual({
      code: 1,
      lines: ['Run this command through npm: npm run site:install'],
    });
  });
});

describe('site:deps', () => {
  it('says that site:install replaces it', () => {
    const script = join(dirname(import.meta.filename), 'site-deps.ts');
    const { stdout } = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
    });
    expect(stdout.split(/\r?\n/)[0]).toBe(
      "site:deps goes away in the next version. site:install replaces it: it installs the site's own packages, from its own lockfile, beside the CMS's. See docs/own-site.md.",
    );
  });
});
