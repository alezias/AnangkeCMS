import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askOn,
  type CmsHandle,
  type DemoDeps,
  type DemoPaths,
  type DemoSettings,
  demoEnv,
  demoPathsOf,
  main,
  type ResetDeps,
  realDemoDeps,
  realResetDeps,
  resetDemo,
  runDemo,
  waitForEditor,
} from './demo.ts';

const EXAMPLE = [
  '// Copy this to cms.config.ts.',
  'export default {',
  "  site: 'sample-site',",
  "  remote: 'https://github.com/OWNER/REPO.git',",
  '  origins: {',
  "    cms: 'http://cms.localhost:4400',",
  '  },',
  '};',
  '',
].join('\n');

/** What a demo config of `repo-root` holds, with `overrides` over it. */
function settingsOfDemo(overrides: Partial<DemoSettings> = {}): DemoSettings {
  return {
    site: 'demo',
    remote: pathToFileURL(demoPathsOf(resolve('repo-root')).remoteDir).href,
    cmsOrigin: 'http://cms.localhost:4400',
    ...overrides,
  };
}

/** The origin of a clone of the demo's remote, and of a clone of another remote. */
const DEMO_ORIGIN = 'file:///repo-root/.dev/demo-remote.git';
const OTHER_ORIGIN = 'https://github.com/OWNER/REPO.git';

/** The reset's deps with every demo file present, a clone of the demo's remote, and nothing else in `.cms`. */
function resetDepsOf(overrides: Partial<ResetDeps> = {}): ResetDeps {
  return {
    exists: () => true,
    entries: () => [],
    cloneOrigin: () => DEMO_ORIGIN,
    ask: async () => 'y',
    rename: () => {},
    remove: () => {},
    print: () => {},
    ...overrides,
  };
}

/** The deps of one run, every step succeeding. A test overrides the step it checks. */
function depsOf(overrides: Partial<DemoDeps> = {}): DemoDeps {
  return {
    doctor: () => 0,
    seedRemote: () => {},
    exists: () => false,
    readFile: () => EXAMPLE,
    writeFile: () => {},
    buildEditor: () => 0,
    settingsOf: async () => settingsOfDemo(),
    startCms: () => ({ stopped: Promise.resolve(0) }),
    waitForEditor: async () => true,
    print: () => {},
    ...overrides,
  };
}

describe('demoPathsOf', () => {
  it('names the files of the demo under the root, and the config of the own site', () => {
    const root = resolve('repo-root');
    expect(demoPathsOf(root)).toStrictEqual({
      remoteDir: join(root, '.dev', 'demo-remote.git'),
      siteDir: join(root, 'sample-site'),
      config: join(root, 'cms.demo.config.ts'),
      example: join(root, 'cms.config.example.ts'),
      stateDir: join(root, '.cms', 'demo'),
      ownConfig: join(root, 'cms.config.ts'),
    });
  });
});

describe('demoEnv', () => {
  it.each([
    'CMS_PUBLIC_URL',
    'PREVIEW_PUBLIC_URL',
    'SITE_REPO',
    'SITE_BRANCH',
    'SITE_ID',
    'DATA_DIR',
    'PORT',
    'site_repo',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'git_dir',
  ])('leaves out %s', (name) => {
    expect(demoEnv({ [name]: 'x', PATH: '/bin' })).toStrictEqual({
      PATH: '/bin',
    });
  });

  it('keeps every other variable', () => {
    const env = { SITE_REPOS: 'a', PREVIEW_TOKEN_SECRET: 'b' };
    expect(demoEnv(env)).toStrictEqual(env);
  });
});

describe('runDemo', () => {
  it('stops before any other step when doctor fails, and says to run the demo again', async () => {
    const seedRemote = vi.fn();
    const buildEditor = vi.fn(() => 0);
    const print = vi.fn();
    const paths = demoPathsOf(resolve('repo-root'));
    const code = await runDemo(
      paths,
      depsOf({
        exists: (path) => path === paths.remoteDir,
        doctor: () => 1,
        seedRemote,
        buildEditor,
        print,
      }),
    );
    expect(code).toBe(1);
    expect(seedRemote).not.toHaveBeenCalled();
    expect(buildEditor).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        'The checks above failed. Fix each FAIL line, then run npm run demo again.',
      ],
    ]);
  });

  it('runs doctor on the demo config and starts the CMS, both without the deployment variables', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const doctor = vi.fn(() => 0);
    const startCms = vi.fn(() => ({ stopped: Promise.resolve(0) }));
    await runDemo(paths, depsOf({ doctor, startCms }), {
      SITE_REPO: 'https://github.com/OWNER/REPO.git',
      HOME: '/home',
    });
    expect(doctor.mock.calls).toStrictEqual([
      [paths.config, { HOME: '/home' }],
    ]);
    expect(startCms.mock.calls).toStrictEqual([
      [paths.config, { HOME: '/home' }],
    ]);
  });

  it('seeds the remote from the sample site, then writes its own config for it, under the site demo', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const seedRemote = vi.fn();
    const writeFile = vi.fn();
    await runDemo(paths, depsOf({ seedRemote, writeFile }));
    expect(seedRemote.mock.calls).toStrictEqual([
      [paths.remoteDir, paths.siteDir],
    ]);
    const remote = JSON.stringify(pathToFileURL(paths.remoteDir).href);
    expect(writeFile.mock.calls).toStrictEqual([
      [
        paths.config,
        [
          '// Written by `npm run demo`, and read only by it. `npm run demo:reset` deletes it.',
          '// Keep `site` and `remote` as they are: the demo does not start on any other.',
          'export default {',
          '  site: "demo",',
          `  remote: ${remote},`,
          '  origins: {',
          "    cms: 'http://cms.localhost:4400',",
          '  },',
          '};',
          '',
        ].join('\n'),
      ],
    ]);
  });

  it('keeps an existing demo config, and says so', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const writeFile = vi.fn();
    const print = vi.fn();
    await runDemo(
      paths,
      depsOf({ exists: (path) => path === paths.config, writeFile, print }),
    );
    expect(writeFile).not.toHaveBeenCalled();
    expect(print.mock.calls[0]).toStrictEqual([`Kept ${paths.config}.`]);
  });

  it('says it does not use an existing cms.config.ts, and never writes it', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const writeFile = vi.fn();
    const print = vi.fn();
    await runDemo(
      paths,
      depsOf({ exists: (path) => path === paths.ownConfig, writeFile, print }),
    );
    expect(writeFile.mock.calls.map(([path]) => path)).toStrictEqual([
      paths.config,
    ]);
    expect(print.mock.calls[0]).toStrictEqual([
      `The demo does not use ${paths.ownConfig}; npm start opens the site it names.`,
    ]);
  });

  it.each([
    ['another site', { site: 'sample-site' }],
    ['another remote', { remote: 'https://github.com/OWNER/REPO.git' }],
  ])('does not start on a config that names %s', async (_case, settings) => {
    const paths = demoPathsOf(resolve('repo-root'));
    const buildEditor = vi.fn(() => 0);
    const startCms = vi.fn(() => ({ stopped: Promise.resolve(0) }));
    const print = vi.fn();
    const code = await runDemo(
      paths,
      depsOf({
        settingsOf: async () => settingsOfDemo(settings),
        buildEditor,
        startCms,
        print,
      }),
    );
    expect(code).toBe(1);
    expect(buildEditor).not.toHaveBeenCalled();
    expect(startCms).not.toHaveBeenCalled();
    expect(print.mock.calls.at(-1)).toStrictEqual([
      `${paths.config} must name the site "demo" and the remote ${pathToFileURL(paths.remoteDir).href}, so the demo does not start. Run npm run demo:reset, then npm run demo.`,
    ]);
  });

  it('stops before the CMS starts when the editor does not build', async () => {
    const startCms = vi.fn(() => ({ stopped: Promise.resolve(0) }));
    const code = await runDemo(
      demoPathsOf(resolve('repo-root')),
      depsOf({ buildEditor: () => 2, startCms }),
    );
    expect(code).toBe(1);
    expect(startCms).not.toHaveBeenCalled();
  });

  it('starts the CMS on its config, prints the editor URL, and returns the exit code of the CMS', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const startCms = vi.fn(() => ({ stopped: Promise.resolve(5) }));
    const print = vi.fn();
    const code = await runDemo(paths, depsOf({ startCms, print }));
    expect(startCms.mock.calls).toStrictEqual([
      [paths.config, demoEnv(process.env)],
    ]);
    expect(print.mock.calls.at(-1)).toStrictEqual([
      'Editor: http://cms.localhost:4400/  (press Ctrl+C to stop the CMS)',
    ]);
    expect(code).toBe(5);
  });

  it('says the editor did not answer, and returns the exit code of the CMS', async () => {
    const print = vi.fn();
    const code = await runDemo(
      demoPathsOf(resolve('repo-root')),
      depsOf({
        waitForEditor: async () => false,
        startCms: () => ({ stopped: Promise.resolve(3) }),
        print,
      }),
    );
    expect(code).toBe(3);
    expect(print.mock.calls.at(-1)).toStrictEqual([
      'The editor did not answer at http://cms.localhost:4400/. Read the messages above for the reason.',
    ]);
  });

  it('reads the settings from the config file it is about to start', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const settingsOf = vi.fn(async () => settingsOfDemo());
    await runDemo(paths, depsOf({ settingsOf }));
    expect(settingsOf.mock.calls).toStrictEqual([[paths.config]]);
  });

  it('makes the remote before doctor runs, when it is missing and no clone is there', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const calls: string[] = [];
    await runDemo(
      paths,
      depsOf({
        exists: (path) => path === paths.config,
        seedRemote: (remoteDir) => {
          calls.push(`seed ${remoteDir}`);
        },
        doctor: () => {
          calls.push('doctor');
          return 0;
        },
      }),
    );
    expect(calls).toStrictEqual([`seed ${paths.remoteDir}`, 'doctor']);
  });

  it('leaves an existing remote alone', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const seedRemote = vi.fn();
    await runDemo(
      paths,
      depsOf({ exists: (path) => path === paths.remoteDir, seedRemote }),
    );
    expect(seedRemote).not.toHaveBeenCalled();
  });

  it('makes the remote when the state folder has no clone in it', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const seedRemote = vi.fn();
    await runDemo(
      paths,
      depsOf({
        exists: (path) => path === join(paths.stateDir, 'repo'),
        seedRemote,
      }),
    );
    expect(seedRemote.mock.calls).toStrictEqual([
      [paths.remoteDir, paths.siteDir],
    ]);
  });

  it.each([
    ['with its config', true],
    ['without its config', false],
  ])(
    'stops and says to run the reset when the remote is missing and a clone is there, %s',
    async (_case, hasConfig) => {
      const paths = demoPathsOf(resolve('repo-root'));
      const clone = join(paths.stateDir, 'repo', '.git');
      const seedRemote = vi.fn();
      const doctor = vi.fn(() => 0);
      const writeFile = vi.fn();
      const buildEditor = vi.fn(() => 0);
      const startCms = vi.fn(() => ({ stopped: Promise.resolve(0) }));
      const print = vi.fn();
      const code = await runDemo(
        paths,
        depsOf({
          exists: (path) =>
            path === clone ||
            path === paths.ownConfig ||
            (hasConfig && path === paths.config),
          seedRemote,
          doctor,
          writeFile,
          buildEditor,
          startCms,
          print,
        }),
      );
      expect(code).toBe(1);
      expect(seedRemote).not.toHaveBeenCalled();
      expect(doctor).not.toHaveBeenCalled();
      expect(writeFile).not.toHaveBeenCalled();
      expect(buildEditor).not.toHaveBeenCalled();
      expect(startCms).not.toHaveBeenCalled();
      expect(print.mock.calls).toStrictEqual([
        [
          `${paths.remoteDir} is missing, but the clone in ${join(paths.stateDir, 'repo')} is still there. A new remote shares no history with that clone, so the demo does not make one. Run npm run demo:reset, then npm run demo.`,
        ],
      ]);
    },
  );

  it('says the remote could not be made, and stops before doctor runs, when making it fails', async () => {
    const paths = demoPathsOf(resolve('repo-root'));
    const doctor = vi.fn(() => 0);
    const writeFile = vi.fn();
    const print = vi.fn();
    const code = await runDemo(
      paths,
      depsOf({
        seedRemote: () => {
          throw new Error('spawn git ENOENT');
        },
        doctor,
        writeFile,
        print,
      }),
    );
    expect(code).toBe(1);
    expect(doctor).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        `The demo's remote could not be made at ${paths.remoteDir}: spawn git ENOENT. Fix the problem, then run npm run demo again.`,
      ],
    ]);
  });
});

describe('resetDemo', () => {
  const root = () => resolve('repo-root');
  /** The name the state folder gets when a reset renames it, `name` in the folder that holds the state. */
  const removingOf = (paths: DemoPaths, name = '.demo-removing-1') =>
    join(dirname(paths.stateDir), name);

  it('renames the state, asks, then deletes it with the remote and the config, in that order', async () => {
    const paths = demoPathsOf(root());
    const order: string[] = [];
    const rename = vi.fn(() => {
      order.push('rename');
    });
    const remove = vi.fn((path: string) => {
      order.push(`remove ${path}`);
    });
    const print = vi.fn();
    const ask = vi.fn(async () => {
      order.push('ask');
      return ' Yes ';
    });
    const code = await resetDemo(
      paths,
      resetDepsOf({ rename, remove, print, ask }),
      false,
    );
    expect(code).toBe(0);
    expect(ask.mock.calls).toStrictEqual([['Delete these? (y/N) ']]);
    expect(rename.mock.calls).toStrictEqual([
      [paths.stateDir, removingOf(paths)],
    ]);
    expect(order).toStrictEqual([
      'ask',
      'rename',
      `remove ${removingOf(paths)}`,
      `remove ${paths.remoteDir}`,
      `remove ${paths.config}`,
    ]);
    expect(print.mock.calls).toStrictEqual([
      [
        'This deletes the demo, with everything saved and published in it. Stop the demo first.',
      ],
      [`  ${paths.stateDir}`],
      [`  ${paths.remoteDir}`],
      [`  ${paths.config}`],
      ['Deleted. npm run demo makes a new demo.'],
    ]);
  });

  it.each(['', 'n', 'no', 'yess', 'ay'])(
    'deletes nothing on the answer "%s"',
    async (answer) => {
      const remove = vi.fn();
      const print = vi.fn();
      const code = await resetDemo(
        demoPathsOf(root()),
        resetDepsOf({ ask: async () => answer, remove, print }),
        false,
      );
      expect(code).toBe(0);
      expect(remove).not.toHaveBeenCalled();
      expect(print.mock.calls.at(-1)).toStrictEqual(['Nothing was deleted.']);
    },
  );

  it('does not ask with yes', async () => {
    const ask = vi.fn(async () => 'n');
    const remove = vi.fn();
    await resetDemo(demoPathsOf(root()), resetDepsOf({ ask, remove }), true);
    expect(ask).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('says so when there is nothing of the demo', async () => {
    const ask = vi.fn(async () => 'y');
    const print = vi.fn();
    const code = await resetDemo(
      demoPathsOf(root()),
      resetDepsOf({ exists: () => false, ask, print }),
      false,
    );
    expect(code).toBe(0);
    expect(ask).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      ['There is nothing of the demo to delete.'],
    ]);
  });

  it.each([
    'https://github.com/OWNER/REPO.git',
    'file:///repo-root/.dev/remote.git',
    'https://example.com/.dev/demo-remote.git',
    undefined,
  ])('keeps a state folder whose clone has the origin %s', async (origin) => {
    const paths = demoPathsOf(root());
    const rename = vi.fn();
    const remove = vi.fn();
    const print = vi.fn();
    await resetDemo(
      paths,
      resetDepsOf({ cloneOrigin: () => origin, rename, remove, print }),
      true,
    );
    expect(rename).not.toHaveBeenCalled();
    expect(remove.mock.calls).toStrictEqual([
      [paths.remoteDir],
      [paths.config],
    ]);
    expect(print.mock.calls[0]).toStrictEqual([
      `Kept ${paths.stateDir}: its clone is not a clone of the demo's remote, so it may hold another site's saves.`,
    ]);
  });

  it('deletes a state folder with no clone without reading an origin', async () => {
    const paths = demoPathsOf(root());
    const clone = join(paths.stateDir, 'repo', '.git');
    const cloneOrigin = vi.fn(() => undefined);
    const remove = vi.fn();
    await resetDemo(
      paths,
      resetDepsOf({
        exists: (path) => path !== clone,
        cloneOrigin,
        remove,
      }),
      true,
    );
    expect(cloneOrigin).not.toHaveBeenCalled();
    expect(remove.mock.calls[0]).toStrictEqual([removingOf(paths)]);
  });

  it('stops at the first path it cannot delete, and says why', async () => {
    const paths = demoPathsOf(root());
    const remove = vi.fn(() => {
      throw new Error('EBUSY');
    });
    const print = vi.fn();
    const code = await resetDemo(paths, resetDepsOf({ remove, print }), true);
    expect(code).toBe(1);
    expect(remove.mock.calls).toStrictEqual([[removingOf(paths)]]);
    expect(print.mock.calls.at(-1)).toStrictEqual([
      `Could not delete ${removingOf(paths)}: EBUSY. Stop the demo, then run npm run demo:reset again.`,
    ]);
  });

  it('deletes nothing when the rename fails, and says to stop the demo and run the reset again', async () => {
    const paths = demoPathsOf(root());
    const rename = vi.fn(() => {
      throw new Error('EPERM: operation not permitted');
    });
    const remove = vi.fn();
    const print = vi.fn();
    const code = await resetDemo(
      paths,
      resetDepsOf({ rename, remove, print }),
      true,
    );
    expect(code).toBe(1);
    expect(remove).not.toHaveBeenCalled();
    expect(print.mock.calls.at(-1)).toStrictEqual([
      `Could not rename ${paths.stateDir}: EPERM: operation not permitted. Nothing was deleted. Stop the demo, then run npm run demo:reset again.`,
    ]);
  });

  it('deletes a renamed state that an earlier reset left, after the state and before the others, and renames the state to the next free name', async () => {
    const paths = demoPathsOf(root());
    const leftover = removingOf(paths, '.demo-removing-1');
    const renamed = removingOf(paths, '.demo-removing-2');
    // The earlier delete took the clone's config, so its origin cannot be read.
    const cloneOrigin = (repoDir: string) =>
      repoDir === join(leftover, 'repo') ? undefined : DEMO_ORIGIN;
    const rename = vi.fn();
    const remove = vi.fn();
    const print = vi.fn();
    const code = await resetDemo(
      paths,
      resetDepsOf({
        entries: () => ['.demo-removing-1', 'site-a'],
        cloneOrigin,
        rename,
        remove,
        print,
      }),
      true,
    );
    expect(code).toBe(0);
    expect(rename.mock.calls).toStrictEqual([[paths.stateDir, renamed]]);
    expect(remove.mock.calls).toStrictEqual([
      [renamed],
      [leftover],
      [paths.remoteDir],
      [paths.config],
    ]);
    expect(print.mock.calls).toStrictEqual([
      [
        'This deletes the demo, with everything saved and published in it. Stop the demo first.',
      ],
      [`  ${paths.stateDir}`],
      [`  ${leftover}`],
      [`  ${paths.remoteDir}`],
      [`  ${paths.config}`],
      ['Deleted. npm run demo makes a new demo.'],
    ]);
  });

  it('keeps a renamed state left by an earlier reset whose clone is another remote, and deletes nothing of it', async () => {
    const paths = demoPathsOf(root());
    const leftover = removingOf(paths, '.demo-removing-1');
    const cloneOrigin = (repoDir: string) =>
      repoDir === join(leftover, 'repo') ? OTHER_ORIGIN : DEMO_ORIGIN;
    const remove = vi.fn();
    const print = vi.fn();
    const code = await resetDemo(
      paths,
      resetDepsOf({
        entries: () => ['.demo-removing-1'],
        cloneOrigin,
        remove,
        print,
      }),
      true,
    );
    expect(code).toBe(0);
    expect(remove.mock.calls).toStrictEqual([
      [removingOf(paths, '.demo-removing-2')],
      [paths.remoteDir],
      [paths.config],
    ]);
    expect(print.mock.calls[0]).toStrictEqual([
      `Kept ${leftover}: its clone is not a clone of the demo's remote, so it may hold another site's saves.`,
    ]);
  });

  it.each([
    'demo-removing-1',
    '.demo-removing-',
    '.demo-removing-x',
    '.demo-removing-1.bak',
    '.demo-keep',
  ])(
    'does not delete the folder %s, which is not a renamed state',
    async (name) => {
      const paths = demoPathsOf(root());
      const remove = vi.fn();
      await resetDemo(
        paths,
        resetDepsOf({ entries: () => [name], remove }),
        true,
      );
      expect(remove.mock.calls).toStrictEqual([
        [removingOf(paths)],
        [paths.remoteDir],
        [paths.config],
      ]);
    },
  );

  it('finishes a delete that stopped half way after the rename on the next reset, and lets the demo start in between', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      const paths = demoPathsOf(dir);
      const renamed = removingOf(paths);
      const clone = join(paths.stateDir, 'repo');
      mkdirSync(join(clone, '.git'), { recursive: true });
      writeFileSync(
        join(clone, '.git', 'config'),
        `[remote "origin"]\n\turl = ${pathToFileURL(paths.remoteDir).href}\n`,
      );
      writeFileSync(join(clone, 'post.md'), 'saved');
      mkdirSync(paths.remoteDir, { recursive: true });
      writeFileSync(paths.config, 'export default {};\n');

      // A delete that stops half way: the clone's config goes, and the rest stays.
      const interrupted: ResetDeps = {
        ...realResetDeps,
        print: () => {},
        remove: (path) => {
          if (path === renamed) {
            rmSync(join(path, 'repo', '.git', 'config'));
            throw new Error('EBUSY');
          }
          realResetDeps.remove(path);
        },
      };
      expect(await resetDemo(paths, interrupted, true)).toBe(1);
      expect(existsSync(paths.stateDir)).toBe(false);
      expect(existsSync(join(renamed, 'repo', 'post.md'))).toBe(true);
      expect(existsSync(join(renamed, 'repo', '.git', 'config'))).toBe(false);
      expect(existsSync(paths.remoteDir)).toBe(true);
      expect(existsSync(paths.config)).toBe(true);

      // The demo starts with the state folder gone and its own config kept.
      const startCms = vi.fn(() => ({ stopped: Promise.resolve(0) }));
      const started = await runDemo(
        paths,
        depsOf({
          exists: existsSync,
          seedRemote: () => {},
          settingsOf: async () =>
            settingsOfDemo({
              remote: pathToFileURL(paths.remoteDir).href,
            }),
          startCms,
          print: () => {},
        }),
        {},
      );
      expect(started).toBe(0);
      expect(startCms).toHaveBeenCalledTimes(1);

      const next = await resetDemo(
        paths,
        { ...realResetDeps, print: () => {} },
        true,
      );
      expect(next).toBe(0);
      expect(existsSync(renamed)).toBe(false);
      expect(existsSync(paths.remoteDir)).toBe(false);
      expect(existsSync(paths.config)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('main', () => {
  const paths = () => demoPathsOf(resolve('repo-root'));

  it('runs the demo with no argument', async () => {
    const startCms = vi.fn(() => ({ stopped: Promise.resolve(7) }));
    expect(await main([], paths(), depsOf({ startCms }), resetDepsOf())).toBe(
      7,
    );
  });

  it.each([
    [['reset'], 1],
    [['reset', '--yes'], 0],
  ])('runs the reset for %j', async (args, asked) => {
    const ask = vi.fn(async () => 'n');
    await main(args, paths(), depsOf(), resetDepsOf({ ask }));
    expect(ask).toHaveBeenCalledTimes(asked);
  });

  it.each([
    [['--yes']],
    [['reset', '-y']],
    [['reset', '--yes', 'more']],
    [['other']],
  ])('refuses %j', async (args) => {
    const remove = vi.fn();
    const doctor = vi.fn(() => 0);
    const print = vi.fn();
    const code = await main(
      args,
      paths(),
      depsOf({ doctor }),
      resetDepsOf({ remove, print }),
    );
    expect(code).toBe(1);
    expect(remove).not.toHaveBeenCalled();
    expect(doctor).not.toHaveBeenCalled();
    expect(print.mock.calls).toStrictEqual([
      [
        `Unknown arguments: ${args.join(' ')}. Usage: node scripts/demo.ts [reset [--yes]]`,
      ],
    ]);
  });
});

describe('askOn', () => {
  it('resolves with the line that is typed', async () => {
    const input = new PassThrough();
    const answer = askOn('Sure? ', input, new PassThrough());
    input.write('yes\n');
    expect(await answer).toBe('yes');
  });

  it('resolves with nothing when the input ends', async () => {
    const input = new PassThrough();
    const answer = askOn('Sure? ', input, new PassThrough());
    input.end();
    expect(await answer).toBe('');
  });
});

describe('realResetDeps', () => {
  it('reads the origin of a clone, and nothing from a folder without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      expect(realResetDeps.cloneOrigin(dir)).toBeUndefined();
      mkdirSync(join(dir, '.git'));
      writeFileSync(
        join(dir, '.git', 'config'),
        '[remote "origin"]\n\turl = file:///x/.dev/demo-remote.git\n',
      );
      expect(realResetDeps.cloneOrigin(dir)).toBe(
        'file:///x/.dev/demo-remote.git',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes a folder with everything in it, and takes a missing one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      const folder = join(dir, 'state');
      mkdirSync(join(folder, 'repo'), { recursive: true });
      writeFileSync(join(folder, 'repo', 'a.txt'), 'a');
      realResetDeps.remove(folder);
      expect(existsSync(folder)).toBe(false);
      expect(() => realResetDeps.remove(folder)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists the names in a folder, and none for a missing one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      mkdirSync(join(dir, 'site-a'));
      expect(realResetDeps.entries(dir)).toStrictEqual(['site-a']);
      expect(realResetDeps.entries(join(dir, 'missing'))).toStrictEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renames a folder with everything in it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      mkdirSync(join(dir, 'state', 'repo'), { recursive: true });
      writeFileSync(join(dir, 'state', 'repo', 'a.txt'), 'a');
      realResetDeps.rename(join(dir, 'state'), join(dir, '.demo-removing-1'));
      expect(existsSync(join(dir, 'state'))).toBe(false);
      expect(
        readFileSync(join(dir, '.demo-removing-1', 'repo', 'a.txt'), 'utf8'),
      ).toBe('a');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('realDemoDeps', () => {
  it('tells whether a file exists, and reads and writes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      const file = join(dir, 'cms.config.ts');
      expect(realDemoDeps.exists(file)).toBe(false);
      realDemoDeps.writeFile(file, 'export default {};\n');
      expect(existsSync(file)).toBe(true);
      expect(realDemoDeps.exists(file)).toBe(true);
      expect(realDemoDeps.readFile(file)).toBe('export default {};\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the site, the remote and origins.cms from a real config file with the loader of cms-server', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'avc-demo-'));
    try {
      const file = join(dir, 'cms.config.ts');
      writeFileSync(
        file,
        [
          'export default {',
          "  site: 'sample-site',",
          "  remote: 'https://github.com/OWNER/REPO.git',",
          "  previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',",
          "  origins: { cms: 'http://cms.localhost:4400', preview: 'http://preview.localhost:4401' },",
          '};',
          '',
        ].join('\n'),
      );
      expect(await realDemoDeps.settingsOf(file)).toStrictEqual({
        site: 'sample-site',
        remote: 'https://github.com/OWNER/REPO.git',
        cmsOrigin: 'http://cms.localhost:4400',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('waitForEditor', () => {
  let servers: Server[] = [];

  afterEach(() => {
    for (const server of servers) server.closeAllConnections();
    servers = [];
  });

  /** A server on a free loopback port that answers every request with 200. */
  async function listening(): Promise<number> {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<!doctype html>');
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    return typeof address === 'object' && address !== null ? address.port : 0;
  }

  /** A port that nothing listens on: a server is opened on it, then closed. */
  async function closedPort(): Promise<number> {
    const port = await listening();
    servers.at(-1)?.closeAllConnections();
    await new Promise<void>((done) => servers.at(-1)?.close(() => done()));
    return port;
  }

  it('resolves true once the editor page answers on the CMS port', async () => {
    const port = await listening();
    const cms: CmsHandle = { stopped: new Promise<number>(() => {}) };
    expect(
      await waitForEditor(`http://cms.localhost:${port}`, cms, 10_000),
    ).toBe(true);
  });

  it('resolves false at once when the wait has run out', async () => {
    const port = await listening();
    const cms: CmsHandle = { stopped: new Promise<number>(() => {}) };
    expect(await waitForEditor(`http://cms.localhost:${port}`, cms, 0)).toBe(
      false,
    );
  });

  it('resolves false when the CMS stops before any answer', async () => {
    const port = await closedPort();
    const cms: CmsHandle = { stopped: Promise.resolve(1) };
    expect(
      await waitForEditor(`http://cms.localhost:${port}`, cms, 60_000),
    ).toBe(false);
  });
});
