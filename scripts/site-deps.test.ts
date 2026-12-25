import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  installArgsOf,
  installedVersionOf,
  isLocalSpec,
  isRegistrySpec,
  npmOf,
  optionsOf,
  planOf,
  realSiteDepsDeps,
  runSiteDeps,
  type SiteDepsDeps,
  type SitePackage,
  selectedOf,
  sitePackagesOf,
} from './site-deps.ts';

/** The deps of one run: no file, every package installed at 1.0.0, npm succeeds. A test overrides the step it checks. */
function depsOf(overrides: Partial<SiteDepsDeps> = {}): SiteDepsDeps {
  return {
    readFile: () => undefined,
    installedVersion: () => '1.0.0',
    npm: () => 0,
    print: () => {},
    ...overrides,
  };
}

/** The deps of a run whose site folder has `text` as its package.json. */
function siteWith(folder: string, text: string): SiteDepsDeps {
  return depsOf({
    readFile: (path) =>
      path === join(folder, 'package.json') ? text : undefined,
  });
}

describe('sitePackagesOf', () => {
  it('lists the dependencies, then the devDependencies, each with its spec', () => {
    expect(
      sitePackagesOf({
        dependencies: { a: '^1.0.0' },
        devDependencies: { b: '~2.0.0' },
      }),
    ).toStrictEqual([
      { name: 'a', spec: '^1.0.0', dev: false },
      { name: 'b', spec: '~2.0.0', dev: true },
    ]);
  });

  it('keeps the dependencies entry when a name is in both tables', () => {
    expect(
      sitePackagesOf({
        dependencies: { a: '^1' },
        devDependencies: { a: '^2' },
      }),
    ).toStrictEqual([{ name: 'a', spec: '^1', dev: false }]);
  });

  it('reads a package.json with no dependency tables as no packages', () => {
    expect(sitePackagesOf({ name: 'site' })).toStrictEqual([]);
  });

  it('keeps a name such as __proto__ as an ordinary package', () => {
    const parsed: unknown = JSON.parse('{"dependencies":{"__proto__":"^1"}}');
    expect(sitePackagesOf(parsed)).toStrictEqual([
      { name: '__proto__', spec: '^1', dev: false },
    ]);
  });

  it('refuses a package.json that is not an object', () => {
    expect(() => sitePackagesOf([])).toThrow(
      new Error('The package.json is not a JSON object.'),
    );
  });

  it('refuses a dependency table that is not an object', () => {
    expect(() => sitePackagesOf({ dependencies: [] })).toThrow(
      new Error('dependencies in the package.json is not an object.'),
    );
  });

  it('refuses a spec that is not a string, and names it', () => {
    expect(() => sitePackagesOf({ devDependencies: { a: 3 } })).toThrow(
      new Error('devDependencies.a in the package.json is not a string.'),
    );
  });
});

describe('runSiteDeps keeps an installed package from its own source', () => {
  it.each([
    ['a git repository', 'github:a/b'],
    ['a tarball URL', 'https://example.com/t.tgz'],
    ['an alias', 'npm:other@^1.0.0'],
  ])(
    'installs %s from the spec the site gives, not from the registry by its version',
    (_label, spec) => {
      const folder = resolve('source-site');
      const npm = vi.fn(() => 0);
      const print = vi.fn();
      const text = JSON.stringify({ dependencies: { g: spec, b: '^2' } });
      const deps = {
        ...siteWith(folder, text),
        installedVersion: (name: string) =>
          name === 'g' ? '1.0.0' : undefined,
        npm,
        print,
      };
      expect(runSiteDeps([folder], deps)).toBe(0);
      expect(npm.mock.calls).toStrictEqual([
        [['install', '--no-save', `g@${spec}`, 'b@^2']],
      ]);
      expect(print.mock.calls.at(0)).toStrictEqual([
        `Installing 1 package(s) the workspace lacks, in one npm install --no-save: b@^2. Keeping 1 installed package(s): g@${spec}`,
      ]);
    },
  );

  it('keeps an installed package at its version when the site gives a registry tag', () => {
    const folder = resolve('tag-site');
    const npm = vi.fn(() => 0);
    const text = JSON.stringify({ dependencies: { t: 'latest', b: '^2' } });
    const deps = {
      ...siteWith(folder, text),
      installedVersion: (name: string) => (name === 't' ? '1.0.0' : undefined),
      npm,
      print: () => {},
    };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm.mock.calls).toStrictEqual([
      [['install', '--no-save', 't@1.0.0', 'b@^2']],
    ]);
  });

  it('refuses an installed devDependency with a local path when something lacks, and installs nothing', () => {
    const folder = resolve('local-kept-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1' },
      devDependencies: { d: 'file:../d' },
    });
    const deps = {
      ...siteWith(folder, text),
      installedVersion: (name: string) => (name === 'd' ? '1.0.0' : undefined),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(1);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        'These packages name a local path, which npm would resolve from the repo root: d@file:../d. Install them by hand.',
      ],
    ]);
  });

  it('says nothing is missing when the only installed package with a local path is a devDependency', () => {
    const folder = resolve('local-nothing-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1' },
      devDependencies: { d: 'file:../d' },
    });
    const deps = { ...siteWith(folder, text), npm, print };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        `All 1 packages of ${folder} resolve from the workspace. Nothing to install.`,
      ],
    ]);
  });
});

describe('isRegistrySpec', () => {
  it.each(['^1.2.3', '~6.0.3', '1.0.0', '>=1 <2', 'latest', '*'])(
    'treats the range or tag %s as a registry spec',
    (spec) => {
      expect(isRegistrySpec(spec)).toBe(true);
    },
  );

  it.each([
    'github:a/b',
    'git+https://example.com/a/b.git',
    'git@github.com:u/r.git',
    'owner/repo',
    'https://example.com/t.tgz',
    'npm:other@^1.0.0',
    'file:../x',
    'x.tgz',
  ])('does not treat %s as a registry spec', (spec) => {
    expect(isRegistrySpec(spec)).toBe(false);
  });
});

describe('selectedOf', () => {
  it('selects the dependencies, and the devDependencies only with includeDev', () => {
    const packages: SitePackage[] = [
      { name: 'a', spec: '1', dev: false },
      { name: 'b', spec: '2', dev: true },
    ];
    expect(selectedOf(packages, false)).toStrictEqual([
      { name: 'a', spec: '1', dev: false },
    ]);
    expect(selectedOf(packages, true)).toStrictEqual(packages);
  });
});

describe('planOf', () => {
  const packages: SitePackage[] = [
    { name: 'a', spec: '^1', dev: false },
    { name: 'b', spec: '^2', dev: false },
    { name: 'c', spec: '^3', dev: true },
    { name: 'd', spec: '^4', dev: true },
  ];
  const installed = new Map([
    ['a', '1.5.0'],
    ['c', '3.1.0'],
  ]);
  const installedVersion = (name: string) => installed.get(name);

  it('keeps every installed package at its version, and installs the lacking runtime ones', () => {
    expect(planOf(packages, false, installedVersion)).toStrictEqual({
      lacking: [{ name: 'b', spec: '^2', dev: false }],
      kept: [
        { name: 'a', spec: '1.5.0' },
        { name: 'c', spec: '3.1.0' },
      ],
      install: [
        { name: 'a', spec: '1.5.0' },
        { name: 'b', spec: '^2' },
        { name: 'c', spec: '3.1.0' },
      ],
    });
  });

  it('also installs the lacking devDependencies with includeDev', () => {
    expect(planOf(packages, true, installedVersion)).toStrictEqual({
      lacking: [
        { name: 'b', spec: '^2', dev: false },
        { name: 'd', spec: '^4', dev: true },
      ],
      kept: [
        { name: 'a', spec: '1.5.0' },
        { name: 'c', spec: '3.1.0' },
      ],
      install: [
        { name: 'a', spec: '1.5.0' },
        { name: 'b', spec: '^2' },
        { name: 'c', spec: '3.1.0' },
        { name: 'd', spec: '^4' },
      ],
    });
  });

  it('names an installed package whose spec is not a registry range by that spec', () => {
    expect(
      planOf(
        [{ name: 'g', spec: 'github:a/b', dev: false }],
        false,
        () => '1.0.0',
      ),
    ).toStrictEqual({
      lacking: [],
      kept: [{ name: 'g', spec: 'github:a/b' }],
      install: [{ name: 'g', spec: 'github:a/b' }],
    });
  });

  it('has nothing lacking when every selected package is installed', () => {
    const plan = planOf(
      [{ name: 'a', spec: '^1', dev: false }],
      false,
      () => '1.0.0',
    );
    expect(plan.lacking).toStrictEqual([]);
  });
});

describe('installArgsOf', () => {
  it('makes one no-save install with every package as name@spec', () => {
    expect(
      installArgsOf([
        { name: '@astrojs/rss', spec: '^4.0.0' },
        { name: 'limax', spec: '~3.1.0' },
      ]),
    ).toStrictEqual([
      'install',
      '--no-save',
      '@astrojs/rss@^4.0.0',
      'limax@~3.1.0',
    ]);
  });
});

describe('runSiteDeps', () => {
  it('prints the usage and stops when no folder is given', () => {
    const print = vi.fn();
    expect(runSiteDeps([], depsOf({ print }))).toBe(1);
    expect(print.mock.calls).toStrictEqual([
      ['Usage: npm run site:deps -- <site folder> [--dev]'],
    ]);
  });

  it('says when the folder has no package.json, and names the folder', () => {
    const folder = resolve('no-site');
    const print = vi.fn();
    expect(runSiteDeps([folder], depsOf({ print }))).toBe(1);
    expect(print.mock.calls).toStrictEqual([
      [
        `No package.json in ${folder}. Usage: npm run site:deps -- <site folder> [--dev]`,
      ],
    ]);
  });

  it('says when the package.json is not valid JSON', () => {
    const folder = resolve('broken-site');
    const print = vi.fn();
    expect(runSiteDeps([folder], depsOf({ readFile: () => '{', print }))).toBe(
      1,
    );
    expect(print.mock.calls).toStrictEqual([
      [`${join(folder, 'package.json')} is not valid JSON.`],
    ]);
  });

  it('refuses a package with a local path, and installs nothing', () => {
    const folder = resolve('local-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const deps = {
      ...siteWith(folder, '{"dependencies":{"x":"file:../x"}}'),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(1);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        'These packages name a local path, which npm would resolve from the repo root: x@file:../x. Install them by hand.',
      ],
    ]);
  });

  it('installs the missing runtime packages in one npm call, and keeps the installed one at its version', () => {
    const folder = resolve('astro-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1', b: '^2' },
      devDependencies: { c: '^3' },
    });
    const deps = {
      ...siteWith(folder, text),
      installedVersion: (name: string) => (name === 'a' ? '1.5.0' : undefined),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm.mock.calls).toStrictEqual([
      [['install', '--no-save', 'a@1.5.0', 'b@^2']],
    ]);
    expect(print.mock.calls).toStrictEqual([
      [
        'Installing 1 package(s) the workspace lacks, in one npm install --no-save: b@^2. Keeping 1 installed package(s): a@1.5.0',
      ],
      [
        'Installed 1 package(s). npm ci removes them: run this command again after an npm ci.',
      ],
    ]);
  });

  it('installs the devDependencies too with --dev, and lists no kept package when none is installed', () => {
    const folder = resolve('dev-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1' },
      devDependencies: { c: '^3' },
    });
    const deps = {
      ...siteWith(folder, text),
      installedVersion: () => undefined,
      npm,
      print,
    };
    expect(runSiteDeps([folder, '--dev'], deps)).toBe(0);
    expect(npm.mock.calls).toStrictEqual([
      [['install', '--no-save', 'a@^1', 'c@^3']],
    ]);
    expect(print.mock.calls).toStrictEqual([
      [
        'Installing 2 package(s) the workspace lacks, in one npm install --no-save: a@^1, c@^3',
      ],
      [
        'Installed 2 package(s). npm ci removes them: run this command again after an npm ci.',
      ],
    ]);
  });

  it('keeps an installed devDependency in the install, though the run leaves it out', () => {
    const folder = resolve('keep-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1' },
      devDependencies: { d: '^3' },
    });
    const installed = new Map([['d', '3.0.0']]);
    const deps = {
      ...siteWith(folder, text),
      installedVersion: (name: string) => installed.get(name),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm.mock.calls).toStrictEqual([
      [['install', '--no-save', 'a@^1', 'd@3.0.0']],
    ]);
    expect(print.mock.calls.at(0)).toStrictEqual([
      'Installing 1 package(s) the workspace lacks, in one npm install --no-save: a@^1. Keeping 1 installed package(s): d@3.0.0',
    ]);
  });

  it('says nothing is missing by default when only a devDependency lacks, and does not refuse its local path', () => {
    const folder = resolve('dev-missing-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const text = JSON.stringify({
      dependencies: { a: '^1' },
      devDependencies: { d: 'file:../d' },
    });
    const deps = {
      ...siteWith(folder, text),
      installedVersion: (name: string) => (name === 'a' ? '1.0.0' : undefined),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        `All 1 packages of ${folder} resolve from the workspace. Nothing to install.`,
      ],
    ]);
  });

  it('refuses a flag it does not know, and installs nothing', () => {
    const folder = resolve('flag-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const deps = {
      ...siteWith(folder, '{"dependencies":{"a":"^1"}}'),
      installedVersion: () => undefined,
      npm,
      print,
    };
    expect(runSiteDeps([folder, '--all'], deps)).toBe(1);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      ['Usage: npm run site:deps -- <site folder> [--dev]'],
    ]);
  });

  it('says that nothing is missing when every package resolves, and installs nothing', () => {
    const folder = resolve('full-site');
    const npm = vi.fn(() => 0);
    const print = vi.fn();
    const deps = {
      ...siteWith(folder, '{"dependencies":{"typescript":"^6"}}'),
      npm,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(0);
    expect(npm).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        `All 1 packages of ${folder} resolve from the workspace. Nothing to install.`,
      ],
    ]);
  });

  it('returns the exit code of a failed install', () => {
    const folder = resolve('failing-site');
    const print = vi.fn();
    const deps = {
      ...siteWith(folder, '{"dependencies":{"a":"^1"}}'),
      installedVersion: () => undefined,
      npm: () => 7,
      print,
    };
    expect(runSiteDeps([folder], deps)).toBe(7);
    expect(print.mock.calls.at(-1)).toStrictEqual([
      'npm install failed with exit code 7. Read the lines above.',
    ]);
  });
});

/** The packages the fixture workspace can install: a version, and whether the package has only an `import` export. */
const FIXTURE_PACKAGES = new Map([
  ['import-only', { version: '1.2.0', importOnly: true }],
  ['cjs-only', { version: '2.0.0', importOnly: false }],
]);

/**
 * A fake `npm install --no-save` for `workspace`: like npm, it leaves in node_modules only the packages the command
 * names, so every other package is pruned. Each named package is written at its fixture version.
 */
function pruningNpmOf(workspace: string): (args: string[]) => number {
  return (args) => {
    rmSync(join(workspace, 'node_modules'), { recursive: true, force: true });
    for (const spec of args.slice(2)) {
      const name = spec.slice(0, spec.lastIndexOf('@'));
      const fixture = FIXTURE_PACKAGES.get(name);
      if (fixture === undefined) throw new Error(`no fixture for ${name}`);
      const folder = join(workspace, 'node_modules', name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'index.js'), 'module.exports = {};\n');
      const entry = fixture.importOnly
        ? { exports: { '.': { import: './index.js' } } }
        : { main: './index.js' };
      writeFileSync(
        join(folder, 'package.json'),
        JSON.stringify({ name, version: fixture.version, ...entry }),
      );
    }
    return 0;
  };
}

describe('two runs on one workspace', () => {
  it('keeps the packages the first run installed, import-only ones included', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'avc-site-deps-ws-'));
    const folder = resolve('two-runs-site');
    try {
      const npm = vi.fn(pruningNpmOf(workspace));
      const deps = {
        ...siteWith(
          folder,
          '{"dependencies":{"import-only":"^1.0.0","cjs-only":"^2.0.0"}}',
        ),
        installedVersion: (name: string) => installedVersionOf(workspace, name),
        npm,
      };
      expect(runSiteDeps([folder], deps)).toBe(0);
      expect(runSiteDeps([folder], deps)).toBe(0);
      expect(npm).toHaveBeenCalledTimes(1);
      expect(
        existsSync(join(workspace, 'node_modules', 'cjs-only', 'package.json')),
      ).toBe(true);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

/** Runs `body` with a new empty folder as the workspace, and removes the folder afterwards. */
function inWorkspace(body: (workspace: string) => void): void {
  const workspace = mkdtempSync(join(tmpdir(), 'avc-site-deps-ws-'));
  try {
    body(workspace);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** Writes `text` as the package.json of `name` in the workspace's node_modules. */
function writeInstalled(workspace: string, name: string, text: string): void {
  const folder = join(workspace, 'node_modules', ...name.split('/'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), text);
}

describe('installedVersionOf', () => {
  it('reads the version of a package whose exports have only an import condition', () => {
    inWorkspace((workspace) => {
      writeInstalled(
        workspace,
        'import-only',
        '{"name":"import-only","version":"1.2.0","exports":{".":{"import":"./index.js"}}}',
      );
      expect(installedVersionOf(workspace, 'import-only')).toBe('1.2.0');
    });
  });

  it('reads a scoped package from its folder', () => {
    inWorkspace((workspace) => {
      writeInstalled(workspace, '@scope/pkg', '{"version":"3.0.0"}');
      expect(installedVersionOf(workspace, '@scope/pkg')).toBe('3.0.0');
    });
  });

  it('is undefined when the workspace has no folder for the package', () => {
    inWorkspace((workspace) => {
      expect(installedVersionOf(workspace, 'absent')).toBeUndefined();
    });
  });

  it.each(['{"name":"x"}', '{"version":3}', 'null', '{'])(
    'is undefined when the package.json is %s',
    (text) => {
      inWorkspace((workspace) => {
        writeInstalled(workspace, 'x', text);
        expect(installedVersionOf(workspace, 'x')).toBeUndefined();
      });
    },
  );
});

describe('optionsOf', () => {
  it('reads the folder, and --dev when it is given, in either order', () => {
    expect(optionsOf(['site'])).toStrictEqual({
      folder: 'site',
      includeDev: false,
    });
    expect(optionsOf(['site', '--dev'])).toStrictEqual({
      folder: 'site',
      includeDev: true,
    });
    expect(optionsOf(['--dev', 'site'])).toStrictEqual({
      folder: 'site',
      includeDev: true,
    });
  });

  it.each([[[]], [['--dev']], [['a', 'b']], [['site', '--all']]])(
    'refuses %j: no folder, two folders, or a flag it does not know',
    (argv) => {
      expect(optionsOf(argv)).toBeUndefined();
    },
  );
});

describe('isLocalSpec', () => {
  it.each([
    'file:../x',
    'link:../x',
    'workspace:*',
    './x',
    '../x',
    '..',
    '/abs/x',
    '~/x',
    'C:\\x',
    'c:/x',
    '\\\\host\\share\\x',
    'x.tgz',
    'x.tar',
    '.x',
    'vendor/widgets/card',
    'vendor\\card',
    'vendor/my package',
    'a/b/',
    'file:///tmp/fixture.tgz',
    'file://../fixture',
    'file:///C:/vendor/pkg',
    'git+file:///repo/x',
    'C:vendor',
    '@scope/pkg',
  ])('treats %s as local, as npm does', (spec) => {
    expect(isLocalSpec(spec)).toBe(true);
  });

  it.each([
    '^1.2.3',
    '~6.0.3',
    '~1',
    '~ 1.2',
    '~1.x || ~2',
    'latest',
    'npm:other@^1.0.0',
    'npm:@scope/pkg',
    'NPM:@scope/pkg@1',
    'git+https:example.com/owner/repo',
    'git+https://example.com/a/b.git#v1',
    'git+ssh://git@example.com/a/b.git',
    'git@github.com:u/r.git',
    'github:a/b',
    'github:example/demo.tgz',
    'gitlab:u/r',
    'bitbucket:u/r',
    'gist:abc',
    'a/b',
    'user/repo#semver:^1',
    'dist/x.tar.gz',
    'vendor/x.tgz',
    'https://example.com/x.tgz',
    'http://example.com/x.tar.gz',
  ])('does not treat %s as local, as npm does', (spec) => {
    expect(isLocalSpec(spec)).toBe(false);
  });
});

describe('installArgsOf with remote specs', () => {
  it('keeps a git spec and a tarball URL each as one argument', () => {
    expect(
      installArgsOf([
        { name: 'a', spec: 'git+https://example.com/a/b.git#v1 && calc' },
        { name: 'b', spec: 'https://example.com/b.tgz' },
      ]),
    ).toStrictEqual([
      'install',
      '--no-save',
      'a@git+https://example.com/a/b.git#v1 && calc',
      'b@https://example.com/b.tgz',
    ]);
  });
});

describe('npmOf', () => {
  it('runs the npm CLI under this Node with the arguments as an argv array and no shell', () => {
    const run = vi.fn(() => ({ status: 0 }));
    const code = npmOf(
      ['install', '--no-save', 'a@1; calc'],
      { npm_execpath: '/path/to/npm-cli.js' },
      run as never,
    );
    expect(code).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      process.execPath,
      ['/path/to/npm-cli.js', 'install', '--no-save', 'a@1; calc'],
      expect.objectContaining({ stdio: 'inherit', windowsHide: true }),
    );
    expect(run.mock.calls[0]?.[2]).not.toHaveProperty('shell');
  });

  it('returns 1 when npm was ended by a signal', () => {
    const run = vi.fn(() => ({ status: null }));
    expect(
      npmOf(['install'], { npm_execpath: '/path/to/npm-cli.js' }, run as never),
    ).toBe(1);
  });

  it('runs nothing and says to use npm run when the npm CLI cannot be located', () => {
    const run = vi.fn();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(npmOf(['install', 'a@1'], {}, run as never)).toBe(1);
      expect(run).not.toHaveBeenCalled();
      expect(log.mock.calls).toStrictEqual([
        [
          'Run this command through npm: npm run site:deps -- <site folder> [--dev]',
        ],
      ]);
    } finally {
      log.mockRestore();
    }
  });
});

describe('realSiteDepsDeps', () => {
  it('reads a file that exists, and reports a missing one as undefined', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-site-deps-'));
    try {
      const file = join(dir, 'package.json');
      expect(realSiteDepsDeps.readFile(file)).toBeUndefined();
      writeFileSync(file, '{"name":"site"}');
      expect(realSiteDepsDeps.readFile(file)).toBe('{"name":"site"}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the installed version of a package the repo root has, and undefined for one it lacks', () => {
    const manifest = resolve(
      import.meta.dirname,
      '..',
      'node_modules',
      'typescript',
      'package.json',
    );
    const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as {
      version: string;
    };
    expect(realSiteDepsDeps.installedVersion('typescript')).toBe(version);
    expect(
      realSiteDepsDeps.installedVersion('no-such-package-for-avc-tests'),
    ).toBeUndefined();
  });
});
