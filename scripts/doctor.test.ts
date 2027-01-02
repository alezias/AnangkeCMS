import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openGitCredential,
  readGitCredential,
} from '../cms-server/src/git/credential.ts';
import {
  bareRepo,
  type GitHost,
  startGitHost,
} from '../cms-server/test/helpers/git-http.ts';
import {
  type CheckResult,
  checkBodyKeys,
  checkConfigInWorkspace,
  checkDeployment,
  checkFixedCollections,
  checkGit,
  checkHost,
  checkMainPackages,
  checkMainPackagesFrom,
  checkNode,
  checkOtherSites,
  checkPackageVersions,
  checkPort,
  checkPush,
  checkRemote,
  checkSiteBody,
  checkSiteFixedCollections,
  checkSitePackages,
  checkSiteSettings,
  checkSiteUser,
  checkSiteVisibility,
  DEFAULT_PORTS,
  type DoctorEffects,
  hostsOf,
  isServerCommand,
  lastBundleCollections,
  lastBundleDocumentCollections,
  MAIN_PACKAGES,
  main,
  portsOf,
  type RunCommand,
  readSiteBody,
  readSiteNames,
  resolvesFrom,
  resolvesInSite,
  runCommand,
  summarize,
} from './doctor.ts';

const exits =
  (
    status: number | null,
    timedOut = false,
    stdout = 'git version 2.47.0\n',
  ): RunCommand =>
  () => ({ status, timedOut, stdout });

describe('checkNode', () => {
  it('passes at or above the engines major', () => {
    expect(checkNode('v26.1.0', '>=26')).toEqual({ level: 'ok' });
  });
  it('fails below it, naming the version', () => {
    const result = checkNode('v24.0.0', '>=26');
    expect(result).toMatchObject({ level: 'fail' });
    expect(JSON.stringify(result)).toContain('v24.0.0');
  });
  it('fails when engines.node is missing', () => {
    expect(checkNode('v26.0.0', undefined)).toMatchObject({ level: 'fail' });
  });
});

describe('checkGit', () => {
  it('passes when git runs', () => {
    expect(checkGit(exits(0))).toEqual({ level: 'ok' });
  });
  it('fails when it does not', () => {
    expect(checkGit(exits(null))).toEqual({
      level: 'fail',
      fix: 'git was not found on PATH. Install git and open a new terminal.',
    });
  });

  const answers = (text: string) => checkGit(exits(0, false, text));

  it.each([
    'git version 2.29.0\n',
    'git version 2.30\n',
    'git version 2.47.0.windows.1\n',
    'git version 2.39.5 (Apple Git-154)\n',
    'git version 3.0.0\n',
  ])('passes %j', (text) => {
    expect(answers(text)).toEqual({ level: 'ok' });
  });

  it.each([
    ['git version 2.28.1\n', '2.28.1'],
    ['git version 1.99.0\n', '1.99.0'],
    ['git version 2.9.5.windows.1\n', '2.9.5.windows.1'],
  ])('fails %j, and names the found and the needed version', (text, found) => {
    expect(answers(text)).toEqual({
      level: 'fail',
      fix: `git 2.29 or newer is needed, this is ${found}. Install a newer git and open a new terminal.`,
    });
  });

  it.each(['', 'hub version 2.14.2\n', 'git version next\n'])(
    'warns when the version cannot be read from %j',
    (text) => {
      expect(answers(text)).toEqual({
        level: 'warn',
        fix: `The version of git could not be read from "${text.trim()}". git 2.29 or newer is needed.`,
      });
    },
  );
});

// A fake main checkout's node_modules: the Astro binary and one file in each package folder.
function healthyPackages(mainRoot: string): void {
  const modules = join(mainRoot, 'node_modules');
  mkdirSync(join(modules, '.bin'), { recursive: true });
  writeFileSync(join(modules, '.bin', 'astro'), 'shim');
  for (const name of MAIN_PACKAGES) {
    mkdirSync(join(modules, name), { recursive: true });
    writeFileSync(join(modules, name, 'package.json'), '{}');
  }
}

describe('checkMainPackages', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  const makeMain = (): string => {
    const folder = mkdtempSync(join(tmpdir(), 'avc-doctor-main-'));
    folders.push(folder);
    return folder;
  };
  const damaged = (mainRoot: string, what: string): object => ({
    level: 'fail',
    fix: `The main checkout's packages are damaged: ${what}. Run \`npm ci\` in the main checkout (${mainRoot}), not in a worktree.`,
  });

  it('passes when the Astro binary exists and every folder holds a file', () => {
    const mainRoot = makeMain();
    healthyPackages(mainRoot);
    expect(checkMainPackages(mainRoot)).toStrictEqual({ level: 'ok' });
  });

  it('passes with the Windows form of the Astro binary', () => {
    const mainRoot = makeMain();
    healthyPackages(mainRoot);
    rmSync(join(mainRoot, 'node_modules', '.bin', 'astro'));
    writeFileSync(join(mainRoot, 'node_modules', '.bin', 'astro.cmd'), 'shim');
    expect(checkMainPackages(mainRoot)).toStrictEqual({ level: 'ok' });
  });

  it('fails when the Astro binary is missing', () => {
    const mainRoot = makeMain();
    healthyPackages(mainRoot);
    rmSync(join(mainRoot, 'node_modules', '.bin', 'astro'));
    expect(checkMainPackages(mainRoot)).toStrictEqual(
      damaged(mainRoot, 'the Astro binary node_modules/.bin/astro is missing'),
    );
  });

  it('fails when a package folder was emptied', () => {
    const mainRoot = makeMain();
    healthyPackages(mainRoot);
    rmSync(join(mainRoot, 'node_modules', 'astro', 'package.json'));
    expect(checkMainPackages(mainRoot)).toStrictEqual(
      damaged(mainRoot, 'node_modules/astro is empty'),
    );
  });

  it('fails when a package folder is missing', () => {
    const mainRoot = makeMain();
    healthyPackages(mainRoot);
    rmSync(join(mainRoot, 'node_modules', '@astrojs', 'react'), {
      recursive: true,
    });
    expect(checkMainPackages(mainRoot)).toStrictEqual(
      damaged(mainRoot, 'node_modules/@astrojs/react is missing'),
    );
  });

  it('names every problem when there is no node_modules at all', () => {
    const mainRoot = makeMain();
    expect(checkMainPackages(mainRoot)).toStrictEqual(
      damaged(
        mainRoot,
        'the Astro binary node_modules/.bin/astro is missing; node_modules/astro is missing; node_modules/@astrojs/react is missing; node_modules/@biomejs/biome is missing; node_modules/vitest is missing',
      ),
    );
  });
});

describe('checkMainPackagesFrom', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  const git = (cwd: string, args: string[]): void => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (result.status !== 0)
      throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  };
  // A real repository with one commit and a linked worktree next to it.
  const makeRepo = (): { mainRoot: string; worktree: string } => {
    const root = mkdtempSync(join(tmpdir(), 'avc-doctor-repo-'));
    folders.push(root);
    const mainRoot = join(root, 'main');
    mkdirSync(mainRoot);
    git(mainRoot, ['init', '-q', '-b', 'main']);
    git(mainRoot, [
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init',
    ]);
    const worktree = join(root, 'wt');
    git(mainRoot, ['worktree', 'add', '-q', '-b', 'task', worktree]);
    return { mainRoot, worktree };
  };

  it('checks the main checkout when run from a linked worktree, and names main in the fix', () => {
    const { mainRoot, worktree } = makeRepo();
    healthyPackages(worktree);
    // The worktree's own packages are whole; main's are not, and main is what is reported.
    expect(checkMainPackagesFrom(worktree)).toStrictEqual({
      level: 'fail',
      fix: `The main checkout's packages are damaged: the Astro binary node_modules/.bin/astro is missing; node_modules/astro is missing; node_modules/@astrojs/react is missing; node_modules/@biomejs/biome is missing; node_modules/vitest is missing. Run \`npm ci\` in the main checkout (${realpathSync.native(mainRoot)}), not in a worktree.`,
    });
    healthyPackages(mainRoot);
    expect(checkMainPackagesFrom(worktree)).toStrictEqual({ level: 'ok' });
    expect(checkMainPackagesFrom(mainRoot)).toStrictEqual({ level: 'ok' });
  });

  it('skips outside a git checkout', () => {
    const folder = mkdtempSync(join(tmpdir(), 'avc-doctor-plain-'));
    folders.push(folder);
    expect(
      checkMainPackagesFrom(folder, () => {
        throw new Error('not a repository');
      }),
    ).toStrictEqual({
      level: 'skip',
      reason: 'not inside a git checkout, so the main checkout is unknown',
    });
  });

  it('checks the folder the locator names', () => {
    const mainRoot = mkdtempSync(join(tmpdir(), 'avc-doctor-main-'));
    folders.push(mainRoot);
    healthyPackages(mainRoot);
    expect(checkMainPackagesFrom('anywhere', () => mainRoot)).toStrictEqual({
      level: 'ok',
    });
  });
});

describe('checkHost', () => {
  it('passes for loopback addresses', async () => {
    expect(
      await checkHost('cms.localhost', async () => ['127.0.0.1', '::1']),
    ).toEqual({ level: 'ok' });
  });
  it('warns when the name does not resolve, first saying Chrome, Edge, Brave and Firefox need nothing', async () => {
    const lookup = async (): Promise<string[]> => {
      throw new Error('ENOTFOUND');
    };
    expect(await checkHost('cms.localhost', lookup, 'win32')).toStrictEqual({
      level: 'warn',
      fix: 'Chrome, Edge, Brave and Firefox need nothing: they map *.localhost themselves. Safari, curl and other tools may need a hosts entry in C:\\Windows\\System32\\drivers\\etc\\hosts: `127.0.0.1 cms.localhost`',
    });
    expect(await checkHost('cms.localhost', lookup, 'linux')).toStrictEqual({
      level: 'warn',
      fix: 'Chrome, Edge, Brave and Firefox need nothing: they map *.localhost themselves. Safari, curl and other tools may need a hosts entry in /etc/hosts: `127.0.0.1 cms.localhost`',
    });
  });
  it('fails when it resolves to a non-loopback address', async () => {
    expect(
      await checkHost('cms.localhost', async () => ['10.0.0.5']),
    ).toMatchObject({ level: 'fail' });
  });
});

describe('hostsOf', () => {
  it('uses the default names without a config', () => {
    expect(hostsOf(undefined)).toEqual(['cms.localhost', 'preview.localhost']);
  });
  it('uses the origins hosts and skips IPs and plain localhost', () => {
    expect(
      hostsOf({
        origins: {
          cms: 'http://127.0.0.1:4400',
          preview: 'http://localhost:4401',
        },
      }),
    ).toEqual([]);
    expect(
      hostsOf({
        origins: { cms: 'http://a.test:1', preview: 'http://b.test:2' },
      }),
    ).toEqual(['a.test', 'b.test']);
  });
});

describe('summarize', () => {
  it('exits 0 on a warn and counts each level', () => {
    const out = summarize([
      ['a', { level: 'ok' }],
      ['b', { level: 'warn', fix: 'x' }],
    ]);
    expect(out.exitCode).toBe(0);
    expect(out.lines.at(-1)).toBe('1 ok, 1 warn, 0 fail');
  });
  it('exits non-zero on a fail', () => {
    const out = summarize([
      ['b', { level: 'warn', fix: 'x' }],
      ['c', { level: 'fail', fix: 'y' }],
    ]);
    expect(out.exitCode).toBe(1);
    expect(out.lines.at(-1)).toBe('0 ok, 1 warn, 1 fail');
  });
});

describe('checkPort', () => {
  it('passes for a free port', async () => {
    expect(await checkPort(4400, async () => true)).toEqual({ level: 'ok' });
  });
  it('fails for a port in use, naming it', async () => {
    const result = await checkPort(4400, async () => false);
    expect(result).toMatchObject({ level: 'fail' });
    expect(JSON.stringify(result)).toContain('4400');
  });
});

describe('portsOf', () => {
  it('uses the defaults without a config', () => {
    expect(portsOf(undefined)).toEqual(DEFAULT_PORTS);
  });
  it('reads the ports from the origins', () => {
    expect(
      portsOf({
        origins: {
          cms: 'http://cms.localhost:5000',
          preview: 'http://preview.localhost:5001',
        },
      }),
    ).toEqual({ cms: 5000, preview: 5001 });
  });
});

describe('checkConfigInWorkspace', () => {
  it('passes when astro resolves from the config folder', () => {
    expect(
      checkConfigInWorkspace(
        '/ws/cms.config.ts',
        () => '/ws/node_modules/astro',
      ),
    ).toEqual({ level: 'ok' });
  });
  it('fails with the rule when it does not', () => {
    const result = checkConfigInWorkspace('/out/cms.config.ts', () => {
      throw new Error('dependencies-missing: astro cannot be resolved');
    });
    expect(result).toMatchObject({ level: 'fail' });
    expect(JSON.stringify(result)).toContain('dependencies-missing');
  });
});

describe('checkRemote', () => {
  it('passes when ls-remote succeeds', () => {
    expect(checkRemote('git@x:y.git', exits(0))).toEqual({ level: 'ok' });
  });
  it('fails when ls-remote fails', () => {
    expect(checkRemote('git@x:y.git', exits(128))).toMatchObject({
      level: 'fail',
    });
  });
  it('says so on a timeout', () => {
    expect(
      JSON.stringify(checkRemote('git@x:y.git', exits(null, true))),
    ).toContain('timed out');
  });
});

describe('checkSitePackages', () => {
  const pkg = { dependencies: { a: '1' }, devDependencies: { b: '1' } };
  it('passes when every package resolves', () => {
    expect(checkSitePackages(pkg, () => true)).toEqual({ level: 'ok' });
  });
  it('fails naming a missing dependency, and says how to install it', () => {
    expect(checkSitePackages(pkg, (name) => name !== 'a')).toEqual({
      level: 'fail',
      fix: "The site's clone cannot resolve 1 package(s) the site names in dependencies: a. Install them with npm run site:install -- <config file> <site folder>.",
    });
  });
  it('warns naming a missing devDependency, and says how to install it when the build needs it', () => {
    expect(checkSitePackages(pkg, (name) => name !== 'b')).toEqual({
      level: 'warn',
      fix: "The site's clone cannot resolve 1 devDependencies package(s): b. If the build needs them, run npm run site:install -- <config file> <site folder>.",
    });
  });
  it('fails on a missing dependency, and names the missing devDependencies too', () => {
    expect(checkSitePackages(pkg, () => false)).toEqual({
      level: 'fail',
      fix: "The site's clone cannot resolve 1 package(s) the site names in dependencies: a. Install them with npm run site:install -- <config file> <site folder>. The devDependencies b are missing too: the same command installs them.",
    });
  });
});

/** Writes an installed package in `folder`'s node_modules: a package.json with `body`'s fields, and an entry file. */
function writeInstalledPackage(
  folder: string,
  name: string,
  body: Record<string, unknown>,
): void {
  const dir = join(folder, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, version: '1.2.0', ...body }),
  );
  writeFileSync(join(dir, 'index.js'), 'module.exports = {};\n');
}

describe('checkSitePackages on a site clone', () => {
  it('passes when the clone has an import-only package in its node_modules', () => {
    const clone = mkdtempSync(join(tmpdir(), 'doctor-'));
    try {
      writeInstalledPackage(clone, 'import-only', {
        exports: { '.': { import: './index.js' } },
      });
      expect(
        checkSitePackages({ dependencies: { 'import-only': '^1' } }, (name) =>
          resolvesInSite(clone, name),
        ),
      ).toEqual({ level: 'ok' });
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });

  it('still resolves a package that Node finds without a package.json', () => {
    const clone = mkdtempSync(join(tmpdir(), 'doctor-'));
    try {
      const dir = join(clone, 'node_modules', 'no-manifest');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'index.js'), 'module.exports = {};\n');
      expect(resolvesInSite(clone, 'no-manifest')).toBe(true);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });

  it('passes when a folder above the clone has the import-only package', () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-'));
    try {
      writeInstalledPackage(root, 'above-only', {
        exports: { '.': { import: './index.js' } },
      });
      const clone = join(root, 'site', 'repo');
      mkdirSync(clone, { recursive: true });
      expect(resolvesInSite(clone, 'above-only')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails, naming the package and the site:install command, when no folder has it', () => {
    const clone = mkdtempSync(join(tmpdir(), 'doctor-'));
    try {
      expect(
        checkSitePackages({ dependencies: { absent: '^1' } }, (name) =>
          resolvesInSite(clone, name),
        ),
      ).toEqual({
        level: 'fail',
        fix: "The site's clone cannot resolve 1 package(s) the site names in dependencies: absent. Install them with npm run site:install -- <config file> <site folder>.",
      });
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});

describe('checkPackageVersions', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  function writePackageFolder(folder: string, name: string, version: string) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({ name, version }),
    );
  }

  // A clone with its own Astro, whose vite is `siteVite`, and a workspace whose vite is `workspaceVite`.
  function cloneAndWorkspace(siteVite: string, workspaceVite: string) {
    const root = mkdtempSync(join(tmpdir(), 'doctor-versions-'));
    folders.push(root);
    const clone = join(root, 'clone');
    writePackageFolder(join(clone, 'node_modules', 'astro'), 'astro', '7.4.14');
    writePackageFolder(
      join(clone, 'node_modules', 'astro', 'node_modules', 'vite'),
      'vite',
      siteVite,
    );
    writePackageFolder(
      join(root, 'workspace', 'node_modules', 'vite'),
      'vite',
      workspaceVite,
    );
    return {
      clone,
      workspaceFile: join(root, 'workspace', 'src', 'package-versions.ts'),
    };
  }

  it('warns in one line, with the exact text', () => {
    const { clone, workspaceFile } = cloneAndWorkspace('8.0.0', '8.4.2');
    expect(
      checkPackageVersions(clone, dirname(workspaceFile), workspaceFile),
    ).toEqual([
      {
        level: 'warn',
        fix: "the site's Astro uses other versions than the workspace (in brackets), so the preview can differ from the site's own build: vite 8.0.0 (8.4.2)",
      },
    ]);
  });

  it('prints the difference as a WARN line and keeps the exit code at 0', () => {
    const { clone, workspaceFile } = cloneAndWorkspace('8.0.0', '8.4.2');
    const results = checkPackageVersions(
      clone,
      dirname(workspaceFile),
      workspaceFile,
    );
    const out = summarize(
      results.map((result): [string, CheckResult] => [
        'package versions',
        result,
      ]),
    );
    expect(out.exitCode).toBe(0);
    expect(out.lines[0]).toBe(
      "WARN package versions: the site's Astro uses other versions than the workspace (in brackets), so the preview can differ from the site's own build: vite 8.0.0 (8.4.2)",
    );
  });

  it('gives no result when the versions match', () => {
    const { clone, workspaceFile } = cloneAndWorkspace('8.4.2', '8.4.2');
    expect(
      checkPackageVersions(clone, dirname(workspaceFile), workspaceFile),
    ).toEqual([]);
  });

  it('gives no result when the clone resolves no Astro', () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-versions-'));
    folders.push(root);
    expect(
      checkPackageVersions(
        join(root, 'clone'),
        join(root, 'workspace'),
        join(root, 'workspace', 'src', 'x.ts'),
      ),
    ).toEqual([]);
  });
});

describe('resolvesFrom (the site clone)', () => {
  it('finds a package in the clone and fails on a missing one', () => {
    const clone = mkdtempSync(join(tmpdir(), 'doctor-'));
    try {
      const pkg = join(clone, 'node_modules', 'local-only-pkg');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, 'package.json'), '{"name":"local-only-pkg"}');
      expect(resolvesFrom(clone, 'local-only-pkg')).toBe(true);
      expect(resolvesFrom(clone, 'definitely-not-installed-pkg')).toBe(false);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});

describe('summarize with a skip', () => {
  it('prints the skip, counts it and keeps the exit code at 0', () => {
    const out = summarize([['remote', { level: 'skip', reason: 'no config' }]]);
    expect(out.exitCode).toBe(0);
    expect(out.lines[0]).toBe('skip remote: no config');
    expect(out.lines.at(-1)).toContain('1 skip');
  });
});

describe('checkBodyKeys', () => {
  it('passes when the site config has no body setting', () => {
    expect(checkBodyKeys(undefined, ['posts'])).toEqual({ level: 'ok' });
  });
  it('passes when every body key is a collection', () => {
    expect(
      checkBodyKeys({ posts: 'hidden', authors: 'shown' }, [
        'posts',
        'authors',
      ]),
    ).toEqual({ level: 'ok' });
  });
  it('fails naming only the unknown collections in order', () => {
    expect(
      checkBodyKeys({ missing: 'hidden', posts: 'shown', other: 'hidden' }, [
        'posts',
      ]),
    ).toEqual({
      level: 'fail',
      fix: "The site config's body names collections the last bundle does not have: missing, other. Remove those names from body or rebuild the preview after adding the collections.",
    });
  });
  it('treats prototype keys as ordinary user keys', () => {
    const body = Object.fromEntries([
      ['__proto__', 'hidden'],
      ['constructor', 'shown'],
      ['toString', 'hidden'],
    ]);
    expect(checkBodyKeys(body, ['posts'])).toEqual({
      level: 'fail',
      fix: "The site config's body names collections the last bundle does not have: __proto__, constructor, toString. Remove those names from body or rebuild the preview after adding the collections.",
    });
    expect(
      checkBodyKeys(body, ['__proto__', 'constructor', 'toString']),
    ).toEqual({ level: 'ok' });
  });
});

describe('readSiteBody', () => {
  it('reads body from the default export of a real site config file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      const file = join(dir, 'site.config.mjs');
      writeFileSync(
        file,
        "export default { body: { posts: 'hidden', authors: 'shown' } };\n",
      );
      expect(await readSiteBody(file)).toEqual({
        posts: 'hidden',
        authors: 'shown',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('returns undefined when body is missing or not an object', async () => {
    const load = async (value: unknown): Promise<unknown> => value;
    expect(
      await readSiteBody('x', () => load({ default: {} })),
    ).toBeUndefined();
    expect(
      await readSiteBody('x', () =>
        load({ default: { body: { posts: 'hidden' } } }),
      ),
    ).toEqual({ posts: 'hidden' });
    expect(
      await readSiteBody('x', () => load({ default: { body: ['posts'] } })),
    ).toBeUndefined();
    expect(
      await readSiteBody('x', () => load({ default: { body: null } })),
    ).toBeUndefined();
    expect(await readSiteBody('x', () => load({}))).toBeUndefined();
  });
});

function writeBundle(
  root: string,
  site: string,
  bundleId: string,
  schema: string,
): void {
  const manifest = join(root, '.cms', site, 'bundles', bundleId, 'manifest');
  mkdirSync(manifest, { recursive: true });
  writeFileSync(join(manifest, 'schema.json'), schema);
}

function writeState(
  root: string,
  site: string,
  current: string | null,
  lastGood: string | null = current,
): void {
  const dir = join(root, '.cms', site);
  mkdirSync(dir, { recursive: true });
  const entry = (bundleId: string) => ({
    bundleId,
    baseCommit: 'c'.repeat(40),
  });
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({
      current: current === null ? null : entry(current),
      lastGood: lastGood === null ? null : entry(lastGood),
      protocolAttempts: {},
    }),
  );
}

describe('lastBundleCollections', () => {
  it('reads the collection names from the current bundle schema.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-schema-'));
    try {
      writeBundle(
        root,
        'demo',
        'b1',
        '{"posts":{"loader":{"kind":"glob","pattern":"*.md"}},"authors":{}}',
      );
      writeState(root, 'demo', 'b1');
      expect(await lastBundleCollections(join(root, '.cms'), 'demo')).toEqual([
        'posts',
        'authors',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('falls back to lastGood when current is null', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-schema-'));
    try {
      writeBundle(root, 'demo', 'b2', '{"pages":{}}');
      writeState(root, 'demo', null, 'b2');
      expect(await lastBundleCollections(join(root, '.cms'), 'demo')).toEqual([
        'pages',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('is undefined without a state, and null when the bundle has no schema.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-schema-'));
    try {
      expect(
        await lastBundleCollections(join(root, '.cms'), 'demo'),
      ).toBeUndefined();
      writeState(root, 'demo', 'b1');
      mkdirSync(join(root, '.cms', 'demo', 'bundles', 'b1', 'manifest'), {
        recursive: true,
      });
      expect(
        await lastBundleCollections(join(root, '.cms'), 'demo'),
      ).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('checkSiteBody', () => {
  it('passes when the body keys match the last bundle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"posts":{}}');
      writeState(root, 'demo', 'b1');
      writeFileSync(
        join(root, 'site.config.mjs'),
        "export default { body: { posts: 'hidden' } };\n",
      );
      expect(
        await checkSiteBody(join(root, 'cms.config.ts'), {
          site: 'demo',
          previewSiteConfig: 'site.config.mjs',
        }),
      ).toEqual({ level: 'ok' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('fails naming an unknown body key', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"posts":{}}');
      writeState(root, 'demo', 'b1');
      writeFileSync(
        join(root, 'site.config.mjs'),
        "export default { body: { missing: 'shown' } };\n",
      );
      expect(
        await checkSiteBody(join(root, 'cms.config.ts'), {
          site: 'demo',
          previewSiteConfig: 'site.config.mjs',
        }),
      ).toEqual({
        level: 'fail',
        fix: "The site config's body names collections the last bundle does not have: missing. Remove those names from body or rebuild the preview after adding the collections.",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('skips when there is no bundle yet', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      expect(
        await checkSiteBody(join(root, 'cms.config.ts'), {
          site: 'demo',
          previewSiteConfig: 'site.config.mjs',
        }),
      ).toEqual({
        level: 'skip',
        reason: 'no bundle yet: it is made on the first build',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('skips when the last bundle has no schema.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      writeState(root, 'demo', 'b1');
      mkdirSync(join(root, '.cms', 'demo', 'bundles', 'b1', 'manifest'), {
        recursive: true,
      });
      expect(
        await checkSiteBody(join(root, 'cms.config.ts'), {
          site: 'demo',
          previewSiteConfig: 'site.config.mjs',
        }),
      ).toEqual({
        level: 'skip',
        reason: 'the last bundle has no schema.json',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('fails when the site config does not load', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-body-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"posts":{}}');
      writeState(root, 'demo', 'b1');
      const result = await checkSiteBody(join(root, 'cms.config.ts'), {
        site: 'demo',
        previewSiteConfig: 'missing.config.mjs',
      });
      expect(result).toMatchObject({ level: 'fail' });
      expect(JSON.stringify(result)).toContain('missing.config.mjs');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

function writeDocuments(
  root: string,
  site: string,
  bundleId: string,
  keys: readonly string[],
): void {
  const documents = keys.map((key) => ({
    key,
    format: 'json',
    buildTime: false,
    revision: 'r',
  }));
  writeFileSync(
    join(root, '.cms', site, 'bundles', bundleId, 'manifest', 'documents.json'),
    JSON.stringify(documents),
  );
}

describe('lastBundleDocumentCollections', () => {
  it('lists the collections that hold a document, and is undefined without a bundle or a documents.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-docs-'));
    try {
      expect(
        await lastBundleDocumentCollections(join(root, '.cms'), 'demo'),
      ).toBeUndefined();
      writeBundle(root, 'demo', 'b1', '{}');
      writeState(root, 'demo', 'b1');
      expect(
        await lastBundleDocumentCollections(join(root, '.cms'), 'demo'),
      ).toBeUndefined();
      writeDocuments(root, 'demo', 'b1', ['pages/home', 'pages/a/b', 'blog/x']);
      expect(
        await lastBundleDocumentCollections(join(root, '.cms'), 'demo'),
      ).toEqual(new Set(['pages', 'blog']));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('readSiteNames', () => {
  const load = (value: unknown) => async () => ({ default: value });

  it('reads the strings of the setting, and nothing else', async () => {
    expect(
      await readSiteNames(
        'x',
        'fixedCollections',
        load({ fixedCollections: ['a', 3, 'b'] }),
      ),
    ).toEqual(['a', 'b']);
  });

  it('is undefined when the setting is missing or not an array', async () => {
    expect(
      await readSiteNames('x', 'fixedCollections', load({})),
    ).toBeUndefined();
    expect(
      await readSiteNames(
        'x',
        'fixedCollections',
        load({ fixedCollections: 'a' }),
      ),
    ).toBeUndefined();
    expect(
      await readSiteNames('x', 'fixedCollections', async () => ({})),
    ).toBeUndefined();
    expect(
      await readSiteNames(
        'x',
        'fixedCollections',
        load({ readOnlyCollections: ['a'] }),
      ),
    ).toBeUndefined();
  });

  it('reads the setting that is asked for from a real file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-names-'));
    try {
      const file = join(dir, 'site.config.mjs');
      writeFileSync(
        file,
        "export default { fixedCollections: ['pages'], readOnlyCollections: ['fx'] };\n",
      );
      expect(await readSiteNames(file, 'fixedCollections')).toEqual(['pages']);
      expect(await readSiteNames(file, 'readOnlyCollections')).toEqual(['fx']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkFixedCollections', () => {
  const all = ['pages', 'settings', 'blog'];
  const docs = new Set(all);

  it('passes with no setting, an empty one, or names that are fine', () => {
    expect(checkFixedCollections(undefined, undefined, all, docs)).toEqual({
      level: 'ok',
    });
    expect(checkFixedCollections([], ['pages'], all, docs)).toEqual({
      level: 'ok',
    });
    expect(
      checkFixedCollections(['pages', 'settings'], ['blog'], all, docs),
    ).toEqual({
      level: 'ok',
    });
  });

  it('fails naming every collection the bundle does not have', () => {
    expect(
      checkFixedCollections(['pages', 'nope', 'gone'], undefined, all, docs),
    ).toEqual({
      level: 'fail',
      fix: "The site config's fixedCollections names collections the last bundle does not have: nope, gone. Remove those names from fixedCollections or rebuild the preview after adding the collections.",
    });
  });

  it('treats a prototype name as unknown', () => {
    expect(
      checkFixedCollections(['__proto__', 'constructor'], undefined, all, docs),
    ).toMatchObject({ level: 'fail' });
  });

  it('warns that a collection that is read-only too gains nothing', () => {
    expect(
      checkFixedCollections(['pages', 'blog'], ['pages'], all, docs),
    ).toEqual({
      level: 'warn',
      fix: 'fixedCollections lists pages, also in readOnlyCollections: already read-only; fixed adds nothing.',
    });
  });

  it('warns about a collection with no documents', () => {
    expect(
      checkFixedCollections(
        ['pages', 'settings'],
        undefined,
        all,
        new Set(['pages']),
      ),
    ).toEqual({
      level: 'warn',
      fix: 'fixedCollections lists settings: no documents in the last bundle, so there is nothing to protect.',
    });
  });

  it('does not call a read-only collection empty, and joins both warnings', () => {
    expect(
      checkFixedCollections(['pages', 'settings'], ['pages'], all, new Set()),
    ).toEqual({
      level: 'warn',
      fix: 'fixedCollections lists pages, also in readOnlyCollections: already read-only; fixed adds nothing. fixedCollections lists settings: no documents in the last bundle, so there is nothing to protect.',
    });
  });
});

describe('checkSiteFixedCollections', () => {
  const config = { site: 'demo', previewSiteConfig: 'site.config.mjs' };

  it('reads the site config and the last bundle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-fixed-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"pages":{},"settings":{},"fx":{}}');
      writeDocuments(root, 'demo', 'b1', ['pages/home']);
      writeState(root, 'demo', 'b1');
      writeFileSync(
        join(root, 'site.config.mjs'),
        "export default { fixedCollections: ['pages', 'settings', 'fx'], readOnlyCollections: ['fx'] };\n",
      );
      expect(
        await checkSiteFixedCollections(join(root, 'cms.config.ts'), config),
      ).toEqual({
        level: 'warn',
        fix: 'fixedCollections lists fx, also in readOnlyCollections: already read-only; fixed adds nothing. fixedCollections lists settings: no documents in the last bundle, so there is nothing to protect.',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails for a name that is no collection', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-fixed-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"pages":{}}');
      writeDocuments(root, 'demo', 'b1', ['pages/home']);
      writeState(root, 'demo', 'b1');
      writeFileSync(
        join(root, 'site.config.mjs'),
        "export default { fixedCollections: ['nope'] };\n",
      );
      expect(
        await checkSiteFixedCollections(join(root, 'cms.config.ts'), config),
      ).toMatchObject({ level: 'fail' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips without a bundle, and without a schema.json or documents.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-fixed-'));
    try {
      expect(
        await checkSiteFixedCollections(join(root, 'cms.config.ts'), config),
      ).toEqual({
        level: 'skip',
        reason: 'no bundle yet: it is made on the first build',
      });
      writeState(root, 'demo', 'b1');
      mkdirSync(join(root, '.cms', 'demo', 'bundles', 'b1', 'manifest'), {
        recursive: true,
      });
      const none = {
        level: 'skip',
        reason: 'the last bundle has no schema.json or documents.json',
      };
      expect(
        await checkSiteFixedCollections(join(root, 'cms.config.ts'), config),
      ).toEqual(none);
      writeBundle(root, 'demo', 'b1', '{}');
      expect(
        await checkSiteFixedCollections(join(root, 'cms.config.ts'), config),
      ).toEqual(none);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when the site config does not load, or a manifest is unreadable', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-fixed-'));
    try {
      writeBundle(root, 'demo', 'b1', '{"pages":{}}');
      writeDocuments(root, 'demo', 'b1', ['pages/home']);
      writeState(root, 'demo', 'b1');
      const missing = await checkSiteFixedCollections(
        join(root, 'cms.config.ts'),
        {
          ...config,
          previewSiteConfig: 'missing.config.mjs',
        },
      );
      expect(missing).toMatchObject({ level: 'fail' });
      expect(JSON.stringify(missing)).toContain('missing.config.mjs');
      writeFileSync(
        join(
          root,
          '.cms',
          'demo',
          'bundles',
          'b1',
          'manifest',
          'documents.json',
        ),
        'not json',
      );
      const broken = await checkSiteFixedCollections(
        join(root, 'cms.config.ts'),
        config,
      );
      expect(broken).toMatchObject({ level: 'fail' });
      expect(JSON.stringify(broken)).toContain('The last bundle');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const HOSTED_URLS = {
  CMS_PUBLIC_URL: 'https://cms.example.com',
  PREVIEW_PUBLIC_URL: 'https://cms-preview.example.com',
};

describe('the line of a failed remote', () => {
  const line = (remote: string, variable?: string): string =>
    JSON.stringify(checkRemote(remote, exits(128), variable));

  it.each([
    '"https://u:hunter2@example.com/o/r.git"',
    ' https://u:hunter2@example.com/o/r.git',
    'git::https://u:hunter2@example.com/o/r.git',
    'https:/u:hunter2@example.com/o/r.git',
    'u:hunter2@github.com:o/r.git',
    'https://u:12/hunter2@example.com/o/r.git',
  ])('names the config file and prints nothing of %j', (remote) => {
    expect(line(remote)).toContain(
      'git ls-remote of the remote in cms.config.ts failed.',
    );
    expect(line(remote)).not.toContain('hunter2');
    expect(line(remote, 'SITE_REPO')).toContain(
      'git ls-remote of SITE_REPO failed.',
    );
    expect(line(remote, 'SITE_REPO')).not.toContain('hunter2');
  });

  it('never prints the value of a variable, also on a timeout', () => {
    const result = checkRemote(
      'https://example.com/o/r.git',
      exits(null, true),
      'SITE_REPO',
    );
    expect(result).toEqual({
      level: 'fail',
      fix: 'git ls-remote of SITE_REPO timed out. Check the network and the remote URL.',
    });
  });
});

describe('isServerCommand', () => {
  it.each([
    'node\0cms-server/src/main.ts\0../cms.config.ts\0',
    'node\0/cms/cms-server/src/main.ts\0cms.config.ts\0',
  ])('is true for the server (%j)', (line) => {
    expect(isServerCommand(line)).toBe(true);
  });

  it.each([
    'node\0/cms/old-cms-server/src/main.ts\0',
    'node\0/cms/cms-server/src/main.ts.bak\0',
    'node\0/cms/cms-server/src/run.ts\0',
    'cat\0-n\0/cms/cms-server/src/main.ts\0',
    'node\0',
    '',
  ])('is false for another process (%j)', (line) => {
    expect(isServerCommand(line)).toBe(false);
  });
});

describe('checkSiteUser', () => {
  const NAME = "the site's code runs as its own user";
  const NONE = 'CapAmb:\t0000000000000000\n';
  const THREE = 'CapAmb:\t00000000000000e0\n';

  it('says nothing where no second user is named, and reads no process', () => {
    const statuses = vi.fn(() => [THREE]);
    expect(checkSiteUser({}, statuses)).toEqual([]);
    expect(statuses).not.toHaveBeenCalled();
  });

  it('passes when this process or a running server may switch to it', () => {
    expect(
      checkSiteUser({ CMS_SITE_USER: 'site' }, () => [NONE, THREE]),
    ).toEqual([[NAME, { level: 'ok' }]]);
  });

  it('warns when the name is empty, whatever the server may do', () => {
    expect(checkSiteUser({ CMS_SITE_USER: '' }, () => [THREE])).toMatchObject([
      [NAME, { level: 'warn' }],
    ]);
  });

  it('warns when none may', () => {
    expect(checkSiteUser({ CMS_SITE_USER: 'site' }, () => [NONE, ''])).toEqual([
      [
        NAME,
        {
          level: 'warn',
          fix: 'it runs as the user of the server, so it can read the git credential and the saved secrets. Leave CMS_SITE_USER as the image sets it, start the container as root, without --user, and leave it the KILL, SETGID, SETPCAP and SETUID capabilities: the start then drops root by itself.',
        },
      ],
    ]);
  });
});

describe('checkDeployment', () => {
  it('says nothing on a machine that sets no deployment variable', () => {
    expect(checkDeployment({ hosted: false, ignored: [] })).toEqual([]);
  });

  it('warns about the variables that are ignored', () => {
    expect(
      checkDeployment({ hosted: false, ignored: ['SITE_ID', 'PORT'] }),
    ).toEqual([
      [
        'deployment',
        {
          level: 'warn',
          fix: 'SITE_ID, PORT set but ignored: they count only when CMS_PUBLIC_URL or PREVIEW_PUBLIC_URL is set.',
        },
      ],
    ]);
  });
});

describe('checkOtherSites', () => {
  it('passes with only the clone of this site, or no .cms folder yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-sites-'));
    try {
      expect(checkOtherSites(join(dir, 'none'), 'demo')).toEqual({
        level: 'ok',
      });
      mkdirSync(join(dir, 'demo', 'repo'), { recursive: true });
      mkdirSync(join(dir, 'other'));
      expect(checkOtherSites(dir, 'demo')).toEqual({ level: 'ok' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails with one line when .cms is a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-sites-'));
    try {
      const file = join(dir, '.cms');
      writeFileSync(file, '');
      const result = checkOtherSites(file, 'demo');
      expect(result).toMatchObject({ level: 'fail' });
      expect(JSON.stringify(result)).toContain('could not be read as a folder');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('warns about the clone that a changed SITE_ID leaves behind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-sites-'));
    try {
      mkdirSync(join(dir, 'old', 'repo'), { recursive: true });
      expect(checkOtherSites(dir, 'demo')).toEqual({
        level: 'warn',
        fix: `${dir} also holds the clone of old, which the site name demo does not use. A changed SITE_ID leaves the old clone and the browser drafts behind: publish or copy its saves before you delete it.`,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('main', () => {
  // Inside the workspace, so the config file loads as it does for a user.
  const TMP_ROOT = fileURLToPath(new URL('../.test-tmp/', import.meta.url));

  async function doctor(
    fileConfig: object,
    given: Partial<DoctorEffects>,
  ): Promise<{ lines: string[]; code: number; effects: DoctorEffects }> {
    mkdirSync(TMP_ROOT, { recursive: true });
    const root = mkdtempSync(join(TMP_ROOT, 'doctor-main-'));
    const effects: DoctorEffects = {
      env: {},
      run: vi.fn(exits(0)),
      resolveHost: vi.fn(() => Promise.resolve(['127.0.0.1'])),
      isPortFree: vi.fn(() => Promise.resolve(true)),
      checkDataDir: vi.fn(() => 'ok' as const),
      serverStatuses: vi.fn(() => []),
      ...given,
    };
    const printed: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: string) => {
      printed.push(line);
    });
    try {
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ engines: { node: '>=26' } }),
      );
      writeFileSync(
        join(root, 'cms.config.ts'),
        `export default ${JSON.stringify(fileConfig)};\n`,
      );
      const code = await main([], root, effects);
      return { lines: printed, code, effects };
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  }

  const FILE = {
    site: 'demo',
    remote: 'https://user:hunter2@example.com/site.git',
    previewSiteConfig: 'site.config.ts',
    origins: {
      cms: 'http://cms.localhost:4400',
      preview: 'http://preview.localhost:4401',
    },
  };

  it('checks the loopback names and ports of the config outside hosted mode', async () => {
    const { lines, effects } = await doctor(FILE, {});
    expect(lines).toContain('ok   cms.localhost');
    expect(lines).toContain('ok   port 4400 (cms)');
    expect(lines.join('\n')).not.toContain('deployment');
    expect(effects.checkDataDir).not.toHaveBeenCalled();
  });

  it('prints what is set in hosted mode, and checks PORT and the port of the preview node', async () => {
    const isPortFree = vi.fn(() => Promise.resolve(false));
    const { lines, effects } = await doctor(
      { site: 'demo', previewSiteConfig: 'site.config.ts' },
      {
        env: {
          ...HOSTED_URLS,
          PORT: '8080',
          SITE_REPO: 'git@example.com:owner/site.git',
          DATA_DIR: join(TMP_ROOT, 'doctor-data'),
        },
        isPortFree,
      },
    );
    expect(lines).toContain(
      'ok   deployment variables set: CMS_PUBLIC_URL, PREVIEW_PUBLIC_URL, SITE_REPO, DATA_DIR, PORT',
    );
    expect(lines).toContain(
      'WARN hosted mode: there is no sign-in yet: anyone who can reach the server can edit and publish.',
    );
    expect(lines).toContain(
      'FAIL port 8080 (cms): Port 8080 is in use. Stop the program that holds it, or set PORT to a free port.',
    );
    expect(lines).toContain(
      'FAIL port 4401 (preview): Port 4401 is in use. Stop the program that holds it, or free it: the port of the preview node is fixed.',
    );
    expect(lines).toContain('ok   remote');
    expect(lines).toContain('ok   site name');
    expect(effects.resolveHost).not.toHaveBeenCalled();
    expect(isPortFree.mock.calls).toEqual([[8080], [4401]]);
  });

  it('does not warn about a missing sign-in when the server has one', async () => {
    const env = { ...HOSTED_URLS, AUTH_MODE: 'link' };
    const { lines } = await doctor(FILE, { env });
    expect(lines.join('\n')).toContain('deployment variables set');
    expect(lines.join('\n')).not.toContain('there is no sign-in yet');
  });

  it("says whether the site's code runs as its own user, only in hosted mode in the image", async () => {
    const env = { ...HOSTED_URLS, CMS_SITE_USER: 'site' };
    const inImage = await doctor(FILE, {
      env,
      serverStatuses: () => ['CapAmb:\t00000000000000e0\n'],
    });
    expect(inImage.lines).toContain(
      "ok   the site's code runs as its own user",
    );
    const elsewhere = await doctor(FILE, { env: HOSTED_URLS });
    const local = await doctor(FILE, { env: { CMS_SITE_USER: 'site' } });
    for (const { lines } of [elsewhere, local])
      expect(lines.join('\n')).not.toContain('its own user');
  });

  it('fails on a password in the remote of the config file in hosted mode only', async () => {
    const line =
      'FAIL deployment: remote must have no password in its address: set GIT_TOKEN instead';
    expect((await doctor(FILE, { env: HOSTED_URLS })).lines).toContain(line);
    expect((await doctor(FILE, {})).lines).not.toContain(line);
    const refused = await doctor(FILE, {
      env: { ...HOSTED_URLS, SITE_REPO: 'https://u:hunter3@example.com/r' },
    });
    expect(refused.lines).toContain(
      'FAIL deployment: SITE_REPO must have no password in its address: set GIT_TOKEN instead',
    );
    expect(refused.lines).not.toContain(line);
  });

  it('fails on a user name in the remote of the config file without GIT_TOKEN, and does not print it', async () => {
    const file = { ...FILE, remote: 'https://hunter2@example.com/site.git' };
    const { lines } = await doctor(file, { env: HOSTED_URLS });
    expect(lines).toContain(
      'FAIL deployment: remote must have no user name in its address when GIT_TOKEN is not set: a user name can be a token, so set GIT_TOKEN instead',
    );
    expect(lines.join('\n')).not.toContain('hunter2');
    const withToken = await doctor(file, {
      env: { ...HOSTED_URLS, GIT_TOKEN: 'a-token-1' },
    });
    expect(withToken.lines.join('\n')).not.toContain('no user name');
  });

  it('prints each problem, skips what needs a good DATA_DIR, and prints no credentials', async () => {
    const { lines, code } = await doctor(
      { ...FILE, media: { folder: '' } },
      {
        env: { ...HOSTED_URLS, SITE_ID: 'Demo', PORT: 'x' },
        checkDataDir: () => 'missing',
      },
    );
    expect(code).toBe(1);
    expect(lines).toContain(
      'FAIL deployment: SITE_ID must be lower-case letters, digits and hyphens, starting with a letter or digit',
    );
    expect(lines).toContain(
      'FAIL deployment: DATA_DIR /data does not exist. Mount the volume there: the CMS never creates DATA_DIR',
    );
    expect(
      lines.some((line) => line.startsWith('FAIL config: media.folder: ')),
    ).toBe(true);
    expect(lines.some((line) => line.includes('port x'))).toBe(false);
    expect(lines.join('\n')).not.toContain('hunter2');
  });

  it('names SITE_REPO, not its value, when the remote of the variable fails', async () => {
    const { lines } = await doctor(FILE, {
      env: {
        ...HOSTED_URLS,
        SITE_REPO: 'u:hunter3@github.com:o/r.git',
      },
      run: exits(128),
    });
    expect(lines.join('\n')).toContain('git ls-remote of SITE_REPO failed.');
    expect(lines.join('\n')).not.toContain('hunter3');
  });

  it('skips the checks of the state folder when DATA_DIR is not usable', async () => {
    const { lines } = await doctor(FILE, {
      env: HOSTED_URLS,
      checkDataDir: () => 'not-writable',
      run: exits(128),
    });
    expect(lines).toContain('skip site packages: DATA_DIR is not usable');
    expect(lines.join('\n')).toContain(
      'git ls-remote https://example.com/site.git failed.',
    );
    expect(lines.join('\n')).not.toContain('hunter2');
  });
});

describe('checkSiteVisibility', () => {
  const field = '{"type":"object","properties":{"draft":{"type":"boolean"}}}';

  async function check(
    schema: string | undefined,
    collections: Record<string, { permalink?: string }> = {},
  ) {
    const root = mkdtempSync(join(tmpdir(), 'doctor-visibility-'));
    try {
      if (schema !== undefined) {
        writeBundle(root, 'demo', 'b1', schema);
        writeState(root, 'demo', 'b1');
      }
      return await checkSiteVisibility(join(root, 'cms.config.ts'), {
        site: 'demo',
        collections,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const entry = (extra = '', schema = field) =>
    `{"loader":{"kind":"glob","pattern":"*.md"},"schema":${schema}${extra}}`;

  it('warns naming each collection with the field, no entry and no permalink', async () => {
    expect(
      await check(`{"notes":${entry()},"cards":${entry()}}`, { cards: {} }),
    ).toEqual({
      level: 'warn',
      fix: `The editor offers "Show on the site" for notes, cards, by the draft field, and no permalink gives these documents a page of their own. Check that the site's pages leave out a document with draft: true; if they do not, set visibility to 'none' or 'always' for the collection in the site config.`,
    });
  });

  it('passes a collection with a permalink, a config entry, a fixed mark, no field or read-only', async () => {
    const noField = '{"type":"object","properties":{}}';
    expect(
      await check(
        `{"posts":${entry()},"named":${entry(',"visibility":{"field":"draft","hiddenWhen":true}')},"off":${entry(',"visibility":"none"')},"kept":${entry(',"fixed":true')},"plain":${entry('', noField)},"locked":${entry(',"readOnly":true')}}`,
        { posts: { permalink: '/posts/{id}' } },
      ),
    ).toEqual({ level: 'ok' });
  });

  it('skips when there is no bundle yet', async () => {
    expect(await check(undefined)).toEqual({
      level: 'skip',
      reason: 'no bundle yet: it is made on the first build',
    });
  });

  it('fails when the schema.json cannot be read', async () => {
    expect((await check('not json')).level).toBe('fail');
  });
});

describe('a git credential', { timeout: 60_000 }, () => {
  const TOKEN = 'made-up-token-0123456789';
  let folder: string;
  const hosts: GitHost[] = [];

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'doctor-credential-'));
    writeFileSync(join(folder, 'gitconfig'), '');
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(folder, 'gitconfig'));
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(hosts.splice(0).map((host) => host.stop()));
    rmSync(folder, { recursive: true, force: true });
  });

  it.each([
    [false, 'ok'],
    [true, 'fail'],
  ])(
    'asks a real push without writing (read-only host: %s)',
    async (readOnly, level) => {
      const bare = await bareRepo(folder);
      const host = await startGitHost(folder, TOKEN, { readOnly });
      hosts.push(host);
      const { spec } = readGitCredential({ GIT_TOKEN: TOKEN }, host.url);
      if (spec === undefined) throw new Error('no credential');
      const credential = openGitCredential(spec);
      expect(
        checkRemote(host.url, runCommand, undefined, undefined, credential),
      ).toEqual({ level: 'ok' });
      const result = checkPush(host.url, runCommand, credential);
      expect(result.level).toBe(level);
      expect(JSON.stringify(result)).not.toContain(TOKEN);
      const refs = execFileSync(
        'git',
        ['for-each-ref', '--format=%(refname)'],
        {
          cwd: bare,
          encoding: 'utf8',
        },
      );
      expect(refs.trim()).toBe('refs/heads/main');
    },
  );

  it('checks the push of a hosted install, and never names the token', async () => {
    const run = vi.fn<RunCommand>((_command, args) => ({
      status: args.includes('push') ? 1 : 0,
      timedOut: false,
      stdout: 'git version 2.47.0',
    }));
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(
      join(folder, 'cms.config.ts'),
      "export default { site: 'demo', remote: 'https://git.example.com/a.git', previewSiteConfig: 'site.config.ts' };\n",
    );
    const exitCode = await main([], folder, {
      env: {
        CMS_PUBLIC_URL: 'https://cms.example.com',
        PREVIEW_PUBLIC_URL: 'https://cms-preview.example.com',
        GIT_TOKEN: TOKEN,
      },
      run,
      resolveHost: async () => [],
      isPortFree: async () => true,
      checkDataDir: () => 'ok',
    });
    vi.restoreAllMocks();
    expect(exitCode).toBe(1);
    expect(lines.join('\n')).toContain(
      'FAIL push: git push --dry-run failed. Check that the deploy key or token has write access',
    );
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(JSON.stringify(run.mock.calls.map((call) => call[1]))).not.toContain(
      TOKEN,
    );
    // No git process of the credential's checks inherits the raw variables.
    const reaching = run.mock.calls.filter(([, args]) =>
      ['ls-remote', 'init', 'commit', 'push'].some((word) =>
        args.includes(word),
      ),
    );
    expect(reaching).toHaveLength(4);
    for (const [, , , env] of reaching) {
      expect(env).toHaveProperty('GIT_TOKEN', undefined);
      expect(env).toHaveProperty('GIT_SSH_KEY', undefined);
    }
  });
});

describe('checkSiteSettings', () => {
  async function check(
    settings: string | undefined,
    collections: Record<string, { label?: string; permalink?: string }> = {},
    built = true,
  ) {
    const root = mkdtempSync(join(tmpdir(), 'doctor-settings-'));
    try {
      if (built) {
        writeBundle(root, 'demo', 'b1', '{}');
        writeState(root, 'demo', 'b1');
      }
      if (settings !== undefined)
        writeFileSync(
          join(root, '.cms/demo/bundles/b1/manifest/settings.json'),
          settings,
        );
      return await checkSiteSettings(join(root, 'cms.config.ts'), {
        site: 'demo',
        collections,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('skips before the first build', async () => {
    expect(await check(undefined, {}, false)).toEqual([
      { level: 'skip', reason: 'no bundle yet: it is made on the first build' },
    ]);
  });

  it('is ok for a site without the file, and for one with nothing to say', async () => {
    expect(await check(undefined)).toEqual([{ level: 'ok' }]);
    expect(await check('{"settings":{},"warnings":[]}')).toEqual([
      { level: 'ok' },
    ]);
  });

  it("warns for each of the build's warnings, then for each setting cms.config.ts wins", async () => {
    const results = await check(
      '{"settings":{"collections":{"post":{"label":"A"}}},"warnings":["anangke.json: one","anangke.json: two"]}',
      { post: { label: 'Posts' } },
    );
    expect(results).toEqual([
      { level: 'warn', fix: 'anangke.json: one' },
      { level: 'warn', fix: 'anangke.json: two' },
      {
        level: 'warn',
        fix: 'anangke.json: collections.post.label is also set in cms.config.ts, which wins',
      },
    ]);
  });

  it('warns, and does not fail, on a manifest file that cannot be read', async () => {
    const results = await check('{');
    expect(results).toEqual([
      {
        level: 'warn',
        fix: "The last bundle's settings.json could not be read: settings.json: is not valid JSON. Rebuild the preview.",
      },
    ]);
  });
});

describe('checkSiteVisibility with a settings file', () => {
  it("counts a permalink the site's settings file gives", async () => {
    const root = mkdtempSync(join(tmpdir(), 'doctor-settings-'));
    try {
      writeBundle(
        root,
        'demo',
        'b1',
        '{"notes":{"loader":{"kind":"glob","pattern":"*.md"},"schema":{"type":"object","properties":{"draft":{"type":"boolean"}}}}}',
      );
      writeState(root, 'demo', 'b1');
      const run = () =>
        checkSiteVisibility(join(root, 'cms.config.ts'), {
          site: 'demo',
          collections: {},
        });
      expect(await run()).toMatchObject({ level: 'warn' });
      writeFileSync(
        join(root, '.cms/demo/bundles/b1/manifest/settings.json'),
        '{"settings":{"collections":{"notes":{"permalink":"/n/{id}"}}},"warnings":[]}',
      );
      expect(await run()).toEqual({ level: 'ok' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
