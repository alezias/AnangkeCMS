import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { Logger } from '../log.ts';
import {
  type BuildCommitOptions,
  type BuildExit,
  createBuilder,
  defaultSpawn,
  type SpawnBuild,
  signalProcessGroup,
  treeKillCommand,
  type WorktreeLock,
} from './build-commit.ts';
import type { BuildJob } from './build-runner.ts';
import type { SiteUser } from './site-user.ts';

// The abilities of the server, which only the container image has.
const server = vi.hoisted(() => ({ status: '' }));
vi.mock('../abilities.ts', async (original) => ({
  ...(await original<typeof import('../abilities.ts')>()),
  readProcessStatus: () => server.status,
}));

const SITE = 'demo';
const SITE_DIR = 'site';
const SITE_CONFIG = '/configs/sample-site.config.ts';
const JOB: BuildJob = { commit: 'c1', bundleId: 'b1' };
// What the test process gives to the build: the allowlisted names, and secrets and git settings that must not go on.
const PARENT = {
  PATH: '/bin',
  TMPDIR: '/tmp',
  NODE_OPTIONS: '--max-old-space-size=4096',
  PREVIEW_TOKEN_SECRET: 'leaked',
  PREVIEW_INTERNAL_SECRET: 'leaked',
  SSH_AUTH_SOCK: '/agent.sock',
  GIT_DIR: '/repo/.git',
  GITHUB_TOKEN: 'leaked',
};
// The pid of the fake child. Its process group is recorded in `groupKills`, never signalled for real.
const CHILD_PID = 4321;
const ALLOWED = new Set([
  'PATH',
  'TEMP',
  'TMP',
  'TMPDIR',
  'SYSTEMROOT',
  'WINDIR',
  'NODE_OPTIONS',
  'ASTRO_TELEMETRY_DISABLED',
]);
// The environment of a build given PARENT: the allowlisted names of PARENT, and the telemetry switch.
const BUILD_ENV = {
  PATH: '/bin',
  TMPDIR: '/tmp',
  NODE_OPTIONS: '--max-old-space-size=4096',
  ASTRO_TELEMETRY_DISABLED: '1',
};

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

interface LogCall {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
  readonly fields:
    | Record<string, string | number | boolean | string[]>
    | undefined;
}

let root: string;
let cmsDir: string;
let buildScript: string;
let events: string[];
let spawned: SpawnCall[];
let kills: NodeJS.Signals[];
let groupKills: number[];
let logged: LogCall[];

beforeEach(async () => {
  root = await makeTestRoot();
  cmsDir = path.join(root, '.cms');
  buildScript = path.join(root, 'renderer', 'src', 'build.ts');
  events = [];
  spawned = [];
  kills = [];
  groupKills = [];
  logged = [];
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await removeTestRoot(root);
});

// The worktree repo of the tests. Every lock and worktree call is recorded in `events`. `addError` makes the
// worktree fail to be added, and `removeError` makes git fail to forget it.
function fakeRepo(addError?: Error, removeError?: Error): WorktreeLock {
  return {
    async locked(holder, work) {
      events.push(`lock ${holder}`);
      return work({
        async worktreeAdd(ref, name) {
          events.push(`add ${ref} ${name}`);
          if (addError !== undefined) throw addError;
          const worktree = path.join(cmsDir, SITE, 'worktrees', name);
          // A real worktree holds the site folder: the build child starts in it.
          await mkdir(path.join(worktree, SITE_DIR), { recursive: true });
          return worktree;
        },
        async worktreePrune() {
          events.push('prune');
          if (removeError !== undefined) throw removeError;
        },
      });
    },
  };
}

// A child that ends with `exit` at once, or never ends (`'never'`) until it is killed. Each spawn is recorded. The child
// reports CHILD_PID as its pid, or no pid at all when `withPid` is false (a process that could not be started). A
// `taskkill` child ends at once with code 0, as a real one does once it has killed the tree.
function fakeSpawn(
  exit: BuildExit | 'never' = { code: 0, signal: null, output: '' },
  withPid = true,
): SpawnBuild {
  return (command, args, options) => {
    spawned.push({ command, args, cwd: options.cwd, env: options.env });
    let end: (value: BuildExit) => void = () => undefined;
    const exited = new Promise<BuildExit>((resolve) => {
      end = resolve;
    });
    if (exit !== 'never') end(exit);
    else if (command === 'taskkill') end({ code: 0, signal: null, output: '' });
    return {
      pid: withPid ? CHILD_PID : undefined,
      exited,
      kill: (signal) => {
        kills.push(signal);
        end({ code: null, signal, output: 'killed\n' });
      },
    };
  };
}

function recordingLog(): Logger {
  const record =
    (level: LogCall['level']) =>
    (message: string, fields?: LogCall['fields']) => {
      logged.push({ level, message, fields });
    };
  return { info: record('info'), warn: record('warn'), error: record('error') };
}

// True once no process has `pid`, polled every 50 ms for up to `ms`.
async function stoppedWithin(pid: number, ms: number): Promise<boolean> {
  for (let waited = 0; waited <= ms; waited += 50) {
    if (!isRunning(pid)) return true;
    await sleep(50);
  }
  return false;
}

// Whether a process with `pid` exists. Signal 0 checks for it and sends nothing.
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// The builder of the tests. Its platform is POSIX unless a case says otherwise, and its process-group signal is recorded,
// so no case signals a real process.
function builderWith(overrides: Partial<BuildCommitOptions> = {}) {
  return createBuilder({
    repo: fakeRepo(),
    cmsDir,
    site: SITE,
    siteDir: SITE_DIR,
    siteConfig: SITE_CONFIG,
    buildScript,
    spawn: fakeSpawn(),
    parentEnv: PARENT,
    log: recordingLog(),
    platform: 'linux',
    signalGroup: (pgid) => {
      groupKills.push(pgid);
    },
    ...overrides,
  });
}

const bundlesDir = () => path.join(cmsDir, SITE, 'bundles');
const bundleDir = (id: string) => path.join(bundlesDir(), id);
const logPath = (id: string) => path.join(cmsDir, SITE, 'logs', `${id}.log`);
const worktreeSite = () =>
  path.join(cmsDir, SITE, 'worktrees', 'build-b1', SITE_DIR);

describe('the stop of a builder', () => {
  // Waits until the build has spawned its child, so stop() has a build in flight to kill.
  async function untilSpawned(): Promise<void> {
    while (spawned.length === 0) await sleep(5);
  }

  it('kills the build in flight through its process group, then the build itself, and the build fails', async () => {
    const build = builderWith({ spawn: fakeSpawn('never') });
    const pending = build({ commit: 'c'.repeat(40), bundleId: 'b1' });
    await untilSpawned();
    await build.stop();
    expect(groupKills).toStrictEqual([CHILD_PID]);
    expect(kills).toStrictEqual(['SIGKILL']);
    expect((await pending).ok).toBe(false);
  });

  it('runs the tree kill on Windows before the build is killed', async () => {
    const build = builderWith({
      spawn: fakeSpawn('never'),
      platform: 'win32',
    });
    const pending = build({ commit: 'c'.repeat(40), bundleId: 'b1' });
    await untilSpawned();
    await build.stop();
    expect(spawned.map((call) => call.command)).toContain('taskkill');
    expect(groupKills).toStrictEqual([]);
    expect(kills).toStrictEqual(['SIGKILL']);
    expect((await pending).ok).toBe(false);
  });

  it('a stop that comes while the worktree is still being added starts no child, and the build fails', async () => {
    let finishAdd: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finishAdd = resolve;
    });
    const slowRepo: WorktreeLock = {
      locked: (_holder, work) =>
        gate.then(() =>
          work({
            worktreeAdd: async () => path.join(cmsDir, 'worktree'),
            worktreePrune: async () => undefined,
          }),
        ),
    };
    const build = builderWith({ repo: slowRepo, spawn: fakeSpawn() });
    const pending = build({ commit: 'c'.repeat(40), bundleId: 'b1' });
    await build.stop();
    finishAdd();
    const result = await pending;
    expect(spawned).toStrictEqual([]);
    expect(result.ok).toBe(false);
    expect(result.firstError).toStrictEqual({
      file: null,
      message: 'The build was stopped before it started',
    });
  });

  it('does not look for missing packages of a build it stopped', async () => {
    const missingPackages = vi.fn(async () => ['escape-goat']);
    const build = builderWith({ spawn: fakeSpawn('never'), missingPackages });
    const pending = build({ commit: 'c'.repeat(40), bundleId: 'b1' });
    await untilSpawned();
    await build.stop();
    await pending;
    expect(missingPackages).not.toHaveBeenCalled();
  });

  it('does nothing when no build is in flight', async () => {
    const build = builderWith();
    await build.stop();
    expect(groupKills).toStrictEqual([]);
    expect(kills).toStrictEqual([]);
  });
});

describe('createBuilder', () => {
  it('builds the commit in a worktree, then removes the worktree', async () => {
    const build = builderWith({
      spawn: fakeSpawn({ code: 0, signal: null, output: 'built\n' }),
    });
    expect(await build(JOB)).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: true,
      firstError: null,
    });
    expect(events).toEqual([
      'lock build b1',
      'add c1 build-b1',
      'lock build b1',
      'prune',
    ]);
    expect(kills).toEqual([]);
  });

  it('runs build.ts on the site folder of the worktree, into the bundle folder, with the bundle id', async () => {
    await builderWith()(JOB);
    expect(spawned).toEqual([
      {
        command: process.execPath,
        args: [
          buildScript,
          SITE_CONFIG,
          '--root',
          worktreeSite(),
          '--out',
          bundleDir('b1'),
          '--bundle-id',
          'b1',
        ],
        cwd: worktreeSite(),
        env: BUILD_ENV,
      },
    ]);
  });

  it('writes the log of the build to the logs folder', async () => {
    await builderWith({
      spawn: fakeSpawn({ code: 0, signal: null, output: 'built\n' }),
    })(JOB);
    expect(await readFile(logPath('b1'), 'utf8')).toBe(
      'commit c1\nbundle b1\nresult ok\n\nbuilt\n',
    );
    expect(logged).toEqual([
      {
        level: 'info',
        message: 'Build started',
        fields: { bundleId: 'b1', commit: 'c1' },
      },
      {
        level: 'info',
        message: 'Build finished',
        fields: { bundleId: 'b1', commit: 'c1', ok: true },
      },
    ]);
  });

  it('gives the build only the allowlisted variables, so no token, SSH setting or GIT_* variable reaches it', async () => {
    await builderWith({
      parentEnv: {
        Path: '/bin',
        TMPDIR: '/tmp',
        SYSTEMROOT: 'C:\\Windows',
        NODE_OPTIONS: '--max-old-space-size=4096',
        PREVIEW_TOKEN_SECRET: 'leaked',
        PREVIEW_INTERNAL_SECRET: 'leaked',
        SSH_AUTH_SOCK: '/agent.sock',
        GIT_DIR: '/repo/.git',
        GITHUB_TOKEN: 'leaked',
        UNSET: undefined,
      },
    })(JOB);
    expect(spawned[0]?.env).toEqual({
      Path: '/bin',
      TMPDIR: '/tmp',
      SYSTEMROOT: 'C:\\Windows',
      NODE_OPTIONS: '--max-old-space-size=4096',
      ASTRO_TELEMETRY_DISABLED: '1',
    });
  });

  it('gives the build the pre-release override that cms-server was started with', async () => {
    await builderWith({
      parentEnv: { PREVIEW_ALLOW_PRERELEASE_ASTRO: '1' },
    })(JOB);
    expect(spawned[0]?.env).toEqual({
      PREVIEW_ALLOW_PRERELEASE_ASTRO: '1',
      ASTRO_TELEMETRY_DISABLED: '1',
    });
  });

  it('reads the environment of cms-server when no parent environment is given', async () => {
    vi.stubEnv('CMS_TEST_LEAK', 'leaked');
    const build = createBuilder({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      siteDir: SITE_DIR,
      siteConfig: SITE_CONFIG,
      buildScript,
      spawn: fakeSpawn(),
      log: recordingLog(),
    });
    await build(JOB);
    const env = spawned[0]?.env ?? {};
    expect(env).not.toHaveProperty('CMS_TEST_LEAK');
    expect(
      Object.keys(env).every((name) => ALLOWED.has(name.toUpperCase())),
    ).toBe(true);
  });

  it('removes the bundle folder of a failed build, and reports the first error of its output', async () => {
    await mkdir(path.join(bundleDir('b1'), 'manifest'), { recursive: true });
    await mkdir(`${bundleDir('b1')}-regions`);
    // The first location is outside the site folder, so it is not the failing file.
    const output = [
      `file:///C:/repo/node_modules/astro/compile.js:63:9`,
      `[plugin astro:build] ${worktreeSite().replaceAll('\\', '/')}/src/pages/broken.astro:2:14`,
      'CompilerError: Unexpected token',
      '',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect(await build(JOB)).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: false,
      firstError: {
        file: 'src/pages/broken.astro',
        message: 'CompilerError: Unexpected token',
      },
    });
    expect(existsSync(bundleDir('b1'))).toBe(false);
    expect(existsSync(`${bundleDir('b1')}-regions`)).toBe(false);
    expect(events).toContain('prune');
  });

  it('names the page that the log says failed to render, with the first error of the build', async () => {
    // The line Astro prints for a page that throws while it is built, in a terminal with colour codes.
    const output = [
      '\u001b[31m12:00:00 [ERROR] [build]\u001b[39m Caught error rendering /blog/page/2: Error: boom',
      '    at renderPage (file:///C:/site/src/pages/blog/[page].astro:4:9)',
      '',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect(await build(JOB)).toMatchObject({
      ok: false,
      firstError: {
        file: null,
        message:
          '12:00:00 [ERROR] [build] Caught error rendering /blog/page/2: Error: boom',
        page: '/blog/page/2',
      },
    });
  });

  it.each([
    '/blog/page/2/?q=1',
    '/blog/page/2?q=1',
    '/blog/page/2#top',
    'blog/page/2',
    'C:/site/page',
    '/blog/a:b',
    '/blog/a\\b',
    '/blog/a\u0007b',
    `/${'a'.repeat(200)}`,
  ])(
    'keeps no page for the address %j, which is not a URL path of at most 200 characters made of letters, marks, digits and URL characters',
    async (address) => {
      const output = `[ERROR] [build] Caught error rendering ${address}: Error: boom\n`;
      const outcome = await builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB);
      expect(outcome.ok).toBe(false);
      expect(outcome.firstError).toStrictEqual({
        file: null,
        message: `[ERROR] [build] Caught error rendering ${address}: Error: boom`,
      });
    },
  );

  it.each(['/blog/diseño', '/blog/ページ'])(
    'keeps the address %j, with letters of its own script',
    async (address) => {
      const output = `[ERROR] [build] Caught error rendering ${address}: Error: boom\n`;
      expect(
        await builderWith({
          spawn: fakeSpawn({ code: 1, signal: null, output }),
        })(JOB),
      ).toMatchObject({ firstError: { page: address } });
    },
  );

  it('keeps a page of 200 characters, the longest plain URL path', async () => {
    const address = `/${'a'.repeat(199)}`;
    const output = `[ERROR] [build] Caught error rendering ${address}: Error: boom\n`;
    expect(
      await builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB),
    ).toMatchObject({ firstError: { page: address } });
  });

  it('reads only the address of the page, never the text after it, a secret included', async () => {
    const output =
      'Caught error rendering /blog/page/2: Error: token made-up-secret-7c1e refused\n';
    const outcome = await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    })(JOB);
    expect(outcome.ok ? undefined : outcome.firstError?.page).toBe(
      '/blog/page/2',
    );
  });

  it.each([
    {
      output: 'Error [ERR_MODULE_NOT_FOUND]: Cannot find module x\n',
      message: 'Error [ERR_MODULE_NOT_FOUND]: Cannot find module x',
    },
    {
      output: 'stopped\n',
      message: 'The build exited (code 3, signal none)',
    },
  ])(
    'reports the error line of a failed build with no located error: $message',
    async ({ output, message }) => {
      const build = builderWith({
        spawn: fakeSpawn({ code: 3, signal: null, output }),
      });
      expect(await build(JOB)).toMatchObject({
        ok: false,
        firstError: { file: null, message },
      });
    },
  );

  it('names the thrown cause, not the generic line before it, when a hook fails', async () => {
    const output = [
      '[preview-render-server] An unhandled error occurred while running the "astro:build:done" hook',
      'Error: documents.json not written: ENOENT: no such file or directory',
      '    at astro:build:done (integration.ts:267:17)',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect(await build(JOB)).toMatchObject({
      firstError: {
        file: null,
        message:
          'Error: documents.json not written: ENOENT: no such file or directory',
      },
    });
  });

  it('keeps the indented lines under a thrown error, up to a blank line', async () => {
    const output = [
      'Error: loader check failed',
      '  - entries/a.md: title is missing',
      '  - entries/b.md: date is not a date',
      '',
      '  - not part of the error',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError).toStrictEqual({
      file: null,
      message:
        'Error: loader check failed\n- entries/a.md: title is missing\n- entries/b.md: date is not a date',
    });
  });

  it('stops the error at the next unindented line, which is not part of it', async () => {
    const output =
      'Error: loader check failed\n  - entries/a.md: title is missing\nthe build went on\n  - later\n';
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError?.message).toBe(
      'Error: loader check failed\n- entries/a.md: title is missing',
    );
  });

  it('ends a thrown error before its stack lines, indented or not', async () => {
    const output =
      'Error: loader check failed\n  - entries/a.md: title is missing\nat check (entries.ts:4:9)\n  at run (entries.ts:9:1)\n';
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError?.message).toBe(
      'Error: loader check failed\n- entries/a.md: title is missing',
    );
  });

  it('keeps the list under an uncaught error that a stack line ends, as Node prints it', async () => {
    const output = [
      '/site/build.mjs:3',
      "throw new Error('The catalog has 2 problems:');",
      '^',
      '',
      'Error: The catalog has 2 problems:',
      '- entries/one.json: title is missing',
      '- entries/two.json: body is missing',
      '    at Object.<anonymous> (/site/build.mjs:3:7)',
      '    at Module._compile (node:internal/modules/cjs/loader:1554:14)',
      '',
      'Node.js v22.12.0',
      '',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError).toStrictEqual({
      file: null,
      message:
        'Error: The catalog has 2 problems:\n- entries/one.json: title is missing\n- entries/two.json: body is missing',
    });
  });

  it('keeps the message of a schema error after its blank line, up to the stack line', async () => {
    const output = [
      'AstroError [InvalidContentEntryDataError]: **posts → post-1** data does not match collection schema.',
      '',
      '  **title**: Required',
      '    at getEntry (node_modules/astro/dist/content/utils.js:200:11)',
      '',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError).toStrictEqual({
      file: null,
      message:
        'AstroError [InvalidContentEntryDataError]: **posts → post-1** data does not match collection schema.\n**title**: Required',
    });
  });

  it('keeps a list line that starts with "at", since only a stack line ends the error', async () => {
    const output = [
      'Error: The catalog has 1 problem:',
      '- entries/one.json: a gallery needs an image',
      'at least 1 image is needed in the gallery',
      '    at check (/site/check.mjs:4:9)',
      '',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError?.message).toBe(
      'Error: The catalog has 1 problem:\n- entries/one.json: a gallery needs an image\nat least 1 image is needed in the gallery',
    );
  });

  it.each([
    '    at Object.<anonymous> {',
    '    at check (entries/check.mjs:4:9)',
  ])('ends a thrown error at the stack line "%s"', async (stack) => {
    const output = [
      'Error: loader check failed',
      '- entries/a.md: x',
      stack,
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    expect((await build(JOB)).firstError?.message).toBe(
      'Error: loader check failed\n- entries/a.md: x',
    );
  });

  it('cuts the lines of a thrown error before its stack line at ten, with an ellipsis', async () => {
    const items = Array.from(
      { length: 12 },
      (_, index) => `  - item ${index + 1}`,
    );
    const output = [
      'Error: loader check failed',
      ...items,
      '    at check (entries/check.mjs:4:9)',
    ].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    const kept = [
      'Error: loader check failed',
      ...items.slice(0, 9).map((item) => item.trim()),
    ];
    expect((await build(JOB)).firstError?.message).toBe(`${kept.join('\n')}…`);
  });

  it('keeps ten lines of a thrown error, and marks the cut with an ellipsis', async () => {
    const items = Array.from(
      { length: 15 },
      (_, index) => `  - item ${index + 1}`,
    );
    const output = ['Error: loader check failed', ...items].join('\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    const kept = [
      'Error: loader check failed',
      ...items.slice(0, 9).map((item) => item.trim()),
    ];
    expect((await build(JOB)).firstError?.message).toBe(`${kept.join('\n')}…`);
  });

  it('cuts a thrown error at 1,000 characters, and marks the cut with an ellipsis', async () => {
    const text = `Error: loader check failed\n- ${'x'.repeat(1500)}`;
    const build = builderWith({
      spawn: fakeSpawn({
        code: 1,
        signal: null,
        output: `Error: loader check failed\n  - ${'x'.repeat(1500)}`,
      }),
    });
    const message = (await build(JOB)).firstError?.message;
    expect(message).toBe(`${text.slice(0, 999)}…`);
    expect([...(message ?? '')]).toHaveLength(1000);
  });

  it('redacts a URL credential before it cuts the error, so a cut cannot leave part of it', async () => {
    const output = `Error: loader check failed\n  - ${'a'.repeat(962)} https://user:secret@example.test/repo\n`;
    const build = builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    });
    const message = (await build(JOB)).firstError?.message ?? '';
    expect(message).not.toContain('secret');
    expect(message).not.toContain('user:');
    expect(message).toBe(
      `${`Error: loader check failed\n- ${'a'.repeat(962)} https://***@example.test/repo`.slice(0, 999)}…`,
    );
  });

  it.each([
    { late: 'Error without a colon', message: 'first error line' },
    { late: '1Error: not a name', message: 'first error line' },
    { late: 'TypeError: late cause', message: 'TypeError: late cause' },
    {
      late: 'Error [E_CODE]: late cause',
      message: 'Error [E_CODE]: late cause',
    },
    {
      late: 'Error [ERR_HTTP2_X]: late cause',
      message: 'Error [ERR_HTTP2_X]: late cause',
    },
  ])(
    'for the line "$late", the reason is "$message"',
    async ({ late, message }) => {
      const output = `first error line
${late}
`;
      const build = builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      });
      expect((await build(JOB)).firstError?.message).toBe(message);
    },
  );

  it('logs the first line of a multi-line build error', async () => {
    await builderWith({
      spawn: fakeSpawn({
        code: 1,
        signal: null,
        output:
          'Error: loader check failed\n  - entries/a.md: title is missing\n',
      }),
    })(JOB);
    expect(logged).toEqual([
      {
        level: 'info',
        message: 'Build started',
        fields: { bundleId: 'b1', commit: 'c1' },
      },
      {
        level: 'info',
        message: 'Build finished',
        fields: {
          bundleId: 'b1',
          commit: 'c1',
          ok: false,
          error: 'Error: loader check failed',
        },
      },
    ]);
  });

  it('logs why a build failed, and nothing extra for a build that passed', async () => {
    const output = 'Error: boom\n';
    await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    })(JOB);
    expect(logged).toEqual([
      {
        level: 'info',
        message: 'Build started',
        fields: { bundleId: 'b1', commit: 'c1' },
      },
      {
        level: 'info',
        message: 'Build finished',
        fields: {
          bundleId: 'b1',
          commit: 'c1',
          ok: false,
          error: 'Error: boom',
        },
      },
    ]);
  });

  it('names the missing packages of the site after a failed build', async () => {
    const asked: string[] = [];
    await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output: 'Error: boom\n' }),
      missingPackages: async (worktree, siteDir) => {
        asked.push(path.join(worktree, siteDir));
        return ['escape-goat', '@types/x'];
      },
    })(JOB);
    expect(asked).toStrictEqual([worktreeSite()]);
    expect(logged[1]).toStrictEqual({
      level: 'warn',
      message:
        "The build failed, and packages that the site's package.json names are not installed. Deploy again, so that the image installs them",
      fields: { packages: ['escape-goat', '@types/x'] },
    });
  });

  it('adds no line to a failed build when no package is missing', async () => {
    await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output: 'Error: boom\n' }),
      missingPackages: async () => [],
    })(JOB);
    expect(logged.map((call) => call.level)).toStrictEqual(['info', 'info']);
  });

  it.each([
    { name: 'passes', exit: undefined },
    { name: 'runs over the timeout', exit: 'never' as const },
  ])(
    'does not look for missing packages when the build $name',
    async ({ exit }) => {
      const missingPackages = vi.fn(async () => ['escape-goat']);
      await builderWith({
        spawn: fakeSpawn(exit),
        timeoutMs: 20,
        missingPackages,
      })(JOB);
      expect(missingPackages).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      name: 'an error with no file',
      output: 'Error: boom\n',
      message: 'Packages changed.\nError: boom',
    },
    {
      name: 'an error in a file',
      output: undefined,
      message: 'Packages changed.\nsrc/pages/a.astro: boom',
    },
  ])(
    'puts the change of the packages before $name, and before the names of the missing ones',
    async ({ output, message }) => {
      const asked: string[] = [];
      const result = await builderWith({
        spawn: fakeSpawn({
          code: 1,
          signal: null,
          output: output ?? `${worktreeSite()}/src/pages/a.astro:5:1: boom\n`,
        }),
        packageChange: async (worktree, siteDir) => {
          asked.push(path.join(worktree, siteDir));
          return 'Packages changed.';
        },
        missingPackages: async () => ['escape-goat'],
      })(JOB);
      expect(asked).toStrictEqual([worktreeSite()]);
      expect(result.firstError).toStrictEqual({ file: null, message });
      expect(logged.map((call) => call.message)).toStrictEqual([
        'Build started',
        'Packages changed.',
        "The build failed, and packages that the site's package.json names are not installed. Deploy again, so that the image installs them",
        'Build finished',
      ]);
    },
  );

  it('leaves the error as it is when the packages have not changed', async () => {
    const result = await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output: 'Error: boom\n' }),
      packageChange: async () => undefined,
    })(JOB);
    expect(result.firstError).toStrictEqual({
      file: null,
      message: 'Error: boom',
    });
    expect(logged.map((call) => call.level)).toStrictEqual(['info', 'info']);
  });

  it('does not ask about the packages when the build passes', async () => {
    const packageChange = vi.fn(async () => 'Packages changed.');
    const result = await builderWith({ packageChange })(JOB);
    expect(result.ok).toBe(true);
    expect(packageChange).not.toHaveBeenCalled();
  });

  it('logs the file with the reason when the error is located', async () => {
    const output = `${worktreeSite()}/src/pages/a.astro:5:1: boom\n`;
    await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output }),
    })(JOB);
    expect(logged[1]?.fields).toEqual({
      bundleId: 'b1',
      commit: 'c1',
      ok: false,
      error: 'src/pages/a.astro: boom',
    });
  });

  it('kills a build that runs over the timeout, and fails with the timeout message', async () => {
    const build = builderWith({ spawn: fakeSpawn('never'), timeoutMs: 20 });
    expect(await build(JOB)).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: false,
      interrupted: true,
      firstError: {
        file: null,
        message: 'The build did not finish within 20 ms',
      },
    });
    expect(kills).toEqual(['SIGKILL']);
    expect(events).toEqual([
      'lock build b1',
      'add c1 build-b1',
      'lock build b1',
      'prune',
    ]);
  });

  it('reports a commit that cannot be added as a worktree as a failed build, with no child started', async () => {
    const build = builderWith({
      repo: fakeRepo(new Error('fatal: invalid reference: c1')),
    });
    expect(await build(JOB)).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: false,
      interrupted: true,
      firstError: { file: null, message: 'fatal: invalid reference: c1' },
    });
    expect(spawned).toEqual([]);
    expect(events).toEqual(['lock build b1', 'add c1 build-b1']);
    expect(await readFile(logPath('b1'), 'utf8')).toBe(
      'commit c1\nbundle b1\nresult failed\n\nfatal: invalid reference: c1',
    );
  });

  it('deletes a worktree that git cannot forget, logs why, and the build result stands', async () => {
    const folder = worktreeSite();
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'index.html'), '<h1>built</h1>\n');
    const build = builderWith({
      spawn: fakeSpawn({ code: 0, signal: null, output: '' }),
      repo: fakeRepo(undefined, new Error('locked by another process')),
    });
    expect(await build(JOB)).toMatchObject({ ok: true, firstError: null });
    expect(existsSync(path.join(cmsDir, SITE, 'worktrees', 'build-b1'))).toBe(
      false,
    );
    expect(logged[1]).toEqual({
      level: 'warn',
      message: 'Could not remove the build worktree',
      fields: {
        worktree: 'build-b1',
        error: 'locked by another process',
      },
    });
  });

  it('collects the old bundles after a build, keeping the two newest', async () => {
    for (const [id, written] of [
      ['old', 1_000_000],
      ['mid', 2_000_000],
      ['new', 3_000_000],
    ] as const) {
      const file = path.join(bundleDir(id), 'manifest', 'bundle.json');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '{}\n');
      const time = new Date(written);
      await utimes(file, time, time);
    }
    await builderWith()(JOB);
    expect(existsSync(bundleDir('old'))).toBe(false);
    expect(existsSync(bundleDir('mid'))).toBe(true);
    expect(existsSync(bundleDir('new'))).toBe(true);
  });

  // A bundle folder with a manifest, as a build that got that far leaves it.
  async function writeManifest(id: string): Promise<void> {
    const file = path.join(bundleDir(id), 'manifest', 'bundle.json');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '{}\n');
  }

  it('removes the bundle folder of a failed build even when it holds a manifest, and keeps that of a good build', async () => {
    await writeManifest('b1');
    await builderWith({
      spawn: fakeSpawn({ code: 1, signal: null, output: 'failed\n' }),
    })(JOB);
    expect(existsSync(bundleDir('b1'))).toBe(false);

    await writeManifest('b1');
    await builderWith()(JOB);
    expect(existsSync(bundleDir('b1'))).toBe(true);
  });

  it('kills the whole tree of a build over the timeout with taskkill on Windows, then the build itself', async () => {
    const build = builderWith({
      spawn: fakeSpawn('never'),
      timeoutMs: 20,
      platform: 'win32',
    });
    await build(JOB);
    expect(spawned.slice(1)).toEqual([
      {
        command: 'taskkill',
        args: ['/PID', '4321', '/T', '/F'],
        cwd: path.join(root, 'renderer'),
        env: BUILD_ENV,
      },
    ]);
    expect(groupKills).toEqual([]);
    expect(kills).toEqual(['SIGKILL']);
  });

  it('kills the build only after the tree-kill command has finished', async () => {
    // The taskkill child stays open until the test ends it, and the build records each kill, so the order is seen.
    const order: string[] = [];
    let finishTaskkill: (value: BuildExit) => void = () => undefined;
    let endBuild: (value: BuildExit) => void = () => undefined;
    const spawn: SpawnBuild = (command, args, options) => {
      spawned.push({ command, args, cwd: options.cwd, env: options.env });
      if (command === 'taskkill') {
        return {
          pid: undefined,
          exited: new Promise<BuildExit>((resolve) => {
            finishTaskkill = resolve;
          }),
          kill: () => undefined,
        };
      }
      return {
        pid: CHILD_PID,
        exited: new Promise<BuildExit>((resolve) => {
          endBuild = resolve;
        }),
        kill: (signal) => {
          order.push(`build ${signal}`);
          endBuild({ code: null, signal, output: '' });
        },
      };
    };
    const pending = builderWith({
      spawn,
      timeoutMs: 20,
      platform: 'win32',
    })(JOB);
    await vi.waitFor(() => {
      expect(spawned.map((call) => call.command)).toContain('taskkill');
    });
    expect(order).toEqual([]);
    order.push('taskkill exited');
    finishTaskkill({ code: 0, signal: null, output: '' });
    expect(await pending).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: false,
      interrupted: true,
      firstError: {
        file: null,
        message: 'The build did not finish within 20 ms',
      },
    });
    expect(order).toEqual(['taskkill exited', 'build SIGKILL']);
  });

  it('signals the process group of a build over the timeout where there is no taskkill, then the build itself', async () => {
    await builderWith({ spawn: fakeSpawn('never'), timeoutMs: 20 })(JOB);
    expect(spawned).toHaveLength(1);
    expect(groupKills).toEqual([4321]);
    expect(kills).toEqual(['SIGKILL']);
  });

  it('uses the platform of the machine when none is given', async () => {
    await createBuilder({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      siteDir: SITE_DIR,
      siteConfig: SITE_CONFIG,
      buildScript,
      spawn: fakeSpawn('never'),
      parentEnv: PARENT,
      log: recordingLog(),
      timeoutMs: 20,
      signalGroup: (pgid) => {
        groupKills.push(pgid);
      },
    })(JOB);
    const onWindows = process.platform === 'win32';
    expect(spawned.slice(1).map((call) => call.command)).toEqual(
      onWindows ? ['taskkill'] : [],
    );
    expect(groupKills).toEqual(onWindows ? [] : [4321]);
  });

  it('kills only the build over the timeout when it has no process id', async () => {
    await builderWith({
      spawn: fakeSpawn('never', false),
      timeoutMs: 20,
    })(JOB);
    expect(spawned).toHaveLength(1);
    expect(groupKills).toEqual([]);
    expect(kills).toEqual(['SIGKILL']);
  });

  it('starts a real build in the site folder of the worktree, so a site reads its files by a relative path', async () => {
    // A stand-in build: it writes its current folder to the file named by its first argument (the site config here).
    const script = path.join(root, 'renderer', 'src', 'cwd-probe.mjs');
    await mkdir(path.dirname(script), { recursive: true });
    await writeFile(
      script,
      [
        "import { realpathSync, writeFileSync } from 'node:fs';",
        'writeFileSync(process.argv[2], realpathSync(process.cwd()));',
        '',
      ].join('\n'),
    );
    const cwdFile = path.join(root, 'build.cwd');
    await createBuilder({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      siteDir: SITE_DIR,
      siteConfig: cwdFile,
      buildScript: script,
      parentEnv: process.env,
      log: recordingLog(),
      timeoutMs: 20_000,
    })(JOB);
    expect(await readFile(cwdFile, 'utf8')).toBe(
      path.join(realpathSync(root), path.relative(root, worktreeSite())),
    );
  });

  it('kills a real build over the timeout together with the process it started', async () => {
    // A stand-in build: it starts a grandchild that sleeps, writes the grandchild's pid to the file named by its
    // first argument (the site config here), and then sleeps itself.
    const script = path.join(root, 'renderer', 'src', 'grandchild.mjs');
    await mkdir(path.dirname(script), { recursive: true });
    await writeFile(
      script,
      [
        "import { spawn } from 'node:child_process';",
        "import { writeFileSync } from 'node:fs';",
        "const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });",
        'writeFileSync(process.argv[2], String(grandchild.pid));',
        'setInterval(() => {}, 1000);',
        '',
      ].join('\n'),
    );
    const pidFile = path.join(root, 'grandchild.pid');
    const build = createBuilder({
      repo: fakeRepo(),
      cmsDir,
      site: SITE,
      siteDir: SITE_DIR,
      siteConfig: pidFile,
      buildScript: script,
      parentEnv: process.env,
      log: recordingLog(),
      timeoutMs: 2_000,
    });
    expect(await build(JOB)).toEqual({
      bundleId: 'b1',
      dir: bundleDir('b1'),
      ok: false,
      firstError: {
        file: null,
        message: 'The build did not finish within 2000 ms',
      },
      interrupted: true,
    });
    const grandchild = Number(await readFile(pidFile, 'utf8'));
    expect(await stoppedWithin(grandchild, 5_000)).toBe(true);
  }, 30_000);

  it('keeps a bundle the node serves, though it is older than the two newest', async () => {
    for (const [id, written] of [
      ['served', 1_000_000],
      ['mid', 2_000_000],
      ['new', 3_000_000],
    ] as const) {
      const file = path.join(bundleDir(id), 'manifest', 'bundle.json');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '{}\n');
      const time = new Date(written);
      await utimes(file, time, time);
    }
    await builderWith({ keptBundles: () => new Set(['served']) })(JOB);
    expect(existsSync(bundleDir('served'))).toBe(true);
    expect(existsSync(bundleDir('mid'))).toBe(true);
    expect(existsSync(bundleDir('new'))).toBe(true);
  });

  it('leaves no timer behind when the build ends before the timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await builderWith()(JOB);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a located error through colour codes, indentation and blank lines', async () => {
    const location = `${worktreeSite().replaceAll('\\', '/')}/src/pages/a.astro:2:14`;
    const output = [
      `  \u001b[31m[plugin astro:build]\u001b[39m ${location}  `,
      '',
      '  CompilerError: Unexpected token  ',
    ].join('\n');
    expect(
      await builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB),
    ).toMatchObject({
      firstError: {
        file: 'src/pages/a.astro',
        message: 'CompilerError: Unexpected token',
      },
    });
  });

  it('reads a location with backslashes, and the message on the same line', async () => {
    const output = `${worktreeSite()}\\src\\pages\\a.astro:5:1: boom\n`;
    expect(
      await builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB),
    ).toMatchObject({
      firstError: { file: 'src/pages/a.astro', message: 'boom' },
    });
  });

  it('reads a located error when the site folder ends with a slash', async () => {
    const location = `${worktreeSite().replaceAll('\\', '/')}/src/x.astro:1:1`;
    const output = `${location}\nbad token\n`;
    expect(
      await builderWith({
        siteDir: `${SITE_DIR}/`,
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB),
    ).toMatchObject({
      firstError: { file: 'src/x.astro', message: 'bad token' },
    });
  });

  it('names the file when a located error has no message on its line or after it', async () => {
    const location = `${worktreeSite().replaceAll('\\', '/')}/src/x.astro`;
    const output = `${location}:1:1\n`;
    expect(
      await builderWith({
        spawn: fakeSpawn({ code: 1, signal: null, output }),
      })(JOB),
    ).toMatchObject({
      firstError: {
        file: 'src/x.astro',
        message: `The build failed in ${location}`,
      },
    });
  });

  it('reports a build that was stopped by a signal with no exit code', async () => {
    expect(
      await builderWith({
        spawn: fakeSpawn({ code: null, signal: 'SIGTERM', output: '' }),
      })(JOB),
    ).toMatchObject({
      firstError: {
        file: null,
        message: 'The build exited (code none, signal SIGTERM)',
      },
    });
  });

  it('logs when the folder of a worktree cannot be deleted, leaves its record to git, and the build result stands', async () => {
    // A path with a null byte makes fs.rm reject, on every platform.
    const prune = vi.fn(async () => undefined);
    const repo: WorktreeLock = {
      locked: (_holder, work) =>
        work({ worktreeAdd: async () => 'bad\0folder', worktreePrune: prune }),
    };
    expect(await builderWith({ repo })(JOB)).toMatchObject({ ok: true });
    expect(logged[1]).toMatchObject({
      level: 'warn',
      message: 'Could not remove the build worktree',
      fields: { worktree: 'build-b1' },
    });
    expect(String(logged[1]?.fields?.error)).toContain('null bytes');
    expect(prune).not.toHaveBeenCalled();
  });

  it('logs when the old bundles cannot be collected, and the build result stands', async () => {
    // The child replaces the bundles folder with a file, so the folder cannot be listed.
    const spawn: SpawnBuild = () => ({
      pid: undefined,
      exited: rm(bundlesDir(), { recursive: true, force: true })
        .then(() => writeFile(bundlesDir(), 'not a folder'))
        .then(() => ({ code: 0, signal: null, output: '' })),
      kill: () => undefined,
    });
    expect(await builderWith({ spawn })(JOB)).toMatchObject({ ok: true });
    expect(logged[1]).toMatchObject({
      level: 'warn',
      message: 'Could not collect the old bundles',
      fields: { bundleId: 'b1' },
    });
    expect(typeof logged[1]?.fields?.error).toBe('string');
  });
});

describe('defaultSpawn', () => {
  const run = (script: string, env: NodeJS.ProcessEnv = {}) =>
    defaultSpawn(process.execPath, ['-e', script], { cwd: root, env });

  it('keeps stdout and stderr together in the order they arrive, with the exit code', async () => {
    const child = run(
      "process.stdout.write('out '); setTimeout(() => process.stderr.write('err\\n'), 200)",
    );
    expect(await child.exited).toEqual({
      code: 0,
      signal: null,
      output: 'out err\n',
    });
  });

  it('reports the exit code of a failed child', async () => {
    expect(await run('process.exit(3)').exited).toEqual({
      code: 3,
      signal: null,
      output: '',
    });
  });

  it('runs in the given folder, with only the given environment', async () => {
    vi.stubEnv('PARENT_ONLY', 'leaked');
    const child = run(
      'console.log(JSON.stringify([process.cwd(), process.env.CHILD_VAR, process.env.PARENT_ONLY ?? null]))',
      { CHILD_VAR: 'x' },
    );
    const [cwd, childVar, parentOnly] = JSON.parse((await child.exited).output);
    expect(realpathSync(cwd)).toBe(realpathSync(root));
    expect(childVar).toBe('x');
    expect(parentOnly).toBeNull();
  });

  it('closes the input of the child', async () => {
    const child = run(
      "process.stdin.on('end', () => console.log('eof')).resume()",
    );
    expect((await child.exited).output).toBe('eof\n');
  });

  it('decodes output as UTF-8 even when a character arrives in two chunks', async () => {
    const child = run(
      'process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9])), 200)',
    );
    expect((await child.exited).output).toBe('é');
  });

  it('settles with the error message when the command cannot be started', async () => {
    const command = path.join(root, 'no-such-command');
    const child = defaultSpawn(command, [], { cwd: root, env: {} });
    expect(await child.exited).toEqual({
      code: null,
      signal: null,
      output: `spawn ${command} ENOENT\n`,
    });
  });

  it('kills the child with the signal given', async () => {
    const child = run('setInterval(() => undefined, 1000)');
    child.kill('SIGKILL');
    expect(await child.exited).toEqual({
      code: null,
      signal: 'SIGKILL',
      output: '',
    });
  });
});

describe('treeKillCommand', () => {
  it('is taskkill with the pid, /T and /F on Windows', () => {
    expect(treeKillCommand(4321, 'win32')).toEqual({
      command: 'taskkill',
      args: ['/PID', '4321', '/T', '/F'],
    });
  });

  it.each(['linux', 'darwin'] as const)(
    'is none on %s, where the process group is signalled instead',
    (platform) => {
      expect(treeKillCommand(4321, platform)).toBeUndefined();
    },
  );
});

describe('signalProcessGroup', () => {
  it('does not throw when the group has already ended', () => {
    expect(() => signalProcessGroup(999_999_999)).not.toThrow();
  });

  // POSIX only: Windows has no process groups, and its tree kill is taskkill (treeKillCommand).
  it.skipIf(process.platform === 'win32')(
    'sends SIGKILL to the group, so a process that ignores SIGTERM dies too',
    async () => {
      const child = defaultSpawn(
        process.execPath,
        [
          '-e',
          "process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000);",
        ],
        { cwd: root, env: {} },
      );
      // Give the child time to install its SIGTERM handler.
      await sleep(300);
      signalProcessGroup(child.pid as number);
      const outcome = await Promise.race([
        child.exited,
        sleep(5_000).then(() => 'still running' as const),
      ]);
      expect(outcome).toEqual({ code: null, signal: 'SIGKILL', output: '' });
    },
    15_000,
  );
});

describe('a build with no user of its own', () => {
  it('gets none of the abilities of the server', async () => {
    server.status = 'CapAmb:\t00000000000000e0\n';
    try {
      await builderWith()(JOB);
    } finally {
      server.status = '';
    }
    expect(spawned[0]?.command).toBe('/usr/bin/setpriv');
    expect(spawned[0]?.args.slice(0, 5)).toStrictEqual([
      '--inh-caps=-all',
      '--ambient-caps=-all',
      '--',
      process.execPath,
      buildScript,
    ]);
  });
});

describe('a build with a user of its own', () => {
  // Records every call in `events`, and deletes for real. `stopped` is what each look for leftovers answers.
  function fakeSiteUser(stopped = true): SiteUser {
    const nameOf = (folder: string) =>
      path.relative(path.join(cmsDir, SITE), folder).replaceAll('\\', '/');
    return {
      command: (command, args) => ({
        command: 'as-site',
        args: [command, ...args],
      }),
      closeState: () => Promise.reject(new Error('a build closes nothing')),
      makeFolder: async (folder) => {
        events.push(`make ${nameOf(folder)}`);
        await mkdir(folder);
      },
      lendFolder: async (folder) => {
        events.push(`lend ${nameOf(folder)}`);
      },
      deleteFolder: async (folder) => {
        events.push(`delete ${nameOf(folder)}`);
        await rm(folder, { recursive: true, force: true });
      },
      stopLeftovers: async (nodePid) => {
        events.push(`stop all but ${nodePid()}`);
        return stopped;
      },
    };
  }

  it('gets only its own folders, and is stopped before the server deletes what it left', async () => {
    const build = builderWith({ siteUser: fakeSiteUser(), nodePid: () => 77 });
    expect(await build(JOB)).toMatchObject({ ok: true });
    expect(spawned[0]?.command).toBe('as-site');
    expect(spawned[0]?.args.slice(0, 2)).toStrictEqual([
      process.execPath,
      buildScript,
    ]);
    expect(events.slice(0, 9)).toStrictEqual([
      'make bundles/b1',
      'make bundles/b1-regions',
      'lock build b1',
      'add c1 build-b1',
      'lend worktrees/build-b1',
      'stop all but 77',
      'delete worktrees/build-b1',
      'lock build b1',
      'prune',
    ]);
  });

  it('looks for missing packages only when nothing of the build runs any more', async () => {
    await builderWith({
      siteUser: fakeSiteUser(),
      spawn: fakeSpawn({ code: 1, signal: null, output: '' }),
      missingPackages: async () => {
        events.push('missing packages');
        return [];
      },
    })(JOB);
    expect(events.slice(5, 8)).toStrictEqual([
      'stop all but undefined',
      'missing packages',
      'delete worktrees/build-b1',
    ]);
    expect(events.slice(-2)).toStrictEqual([
      'delete bundles/b1',
      'delete bundles/b1-regions',
    ]);
  });

  it("reports the site's own error when the bundle of a failed build cannot be deleted, and logs why", async () => {
    const siteUser: SiteUser = {
      ...fakeSiteUser(),
      deleteFolder: async (folder) => {
        if (folder === bundleDir('b1')) throw new Error('not empty');
        await rm(folder, { recursive: true, force: true });
      },
    };
    const build = builderWith({
      siteUser,
      spawn: fakeSpawn({ code: 1, signal: null, output: 'Error: boom\n' }),
    });
    const result = await build(JOB);
    expect(result.ok).toBe(false);
    expect(result.firstError?.message).toContain('boom');
    expect(await readFile(logPath('b1'), 'utf8')).toContain('Error: boom');
    expect(logged[1]).toStrictEqual({
      level: 'warn',
      message: 'Could not remove the bundle of the failed build',
      fields: { bundleId: 'b1', error: 'not empty' },
    });
  });

  it('is stopped with all it started at the timeout, when it left its process group', async () => {
    await builderWith({
      siteUser: fakeSiteUser(),
      spawn: fakeSpawn('never'),
      timeoutMs: 20,
    })(JOB);
    // Once with the kill, so that its output closes, and once after its end.
    expect(
      events.filter((event) => event === 'stop all but undefined'),
    ).toHaveLength(2);
  });

  it('says when a process it left would not stop, and the build result stands', async () => {
    const build = builderWith({ siteUser: fakeSiteUser(false) });
    expect(await build(JOB)).toMatchObject({ ok: true });
    expect(logged[1]).toStrictEqual({
      level: 'warn',
      message: 'Some processes that a build left could not be stopped',
      fields: undefined,
    });
  });
});

describe('a build that was interrupted', () => {
  it.each([
    { name: 'a signal', code: null, signal: 'SIGKILL' as const },
    { name: 'a child that could not be started', code: null, signal: null },
    { name: 'exit code 129', code: 129, signal: null },
    { name: 'exit code 137', code: 137, signal: null },
  ])('says so for $name', async ({ code, signal }) => {
    const spawn = fakeSpawn({ code, signal, output: 'Error: boom\n' });
    expect(await builderWith({ spawn })(JOB)).toMatchObject({
      ok: false,
      interrupted: true,
    });
  });

  it('says so for a build that runs over its time', async () => {
    const build = builderWith({ spawn: fakeSpawn('never'), timeoutMs: 20 });
    expect(await build(JOB)).toMatchObject({ ok: false, interrupted: true });
  });

  it.each([
    {
      name: 'a worktree that cannot be made',
      repo: () => fakeRepo(new Error('no')),
    },
    {
      name: 'a spawn that throws',
      spawn: (): never => {
        throw new Error('no');
      },
    },
  ])('says so for $name', async ({ repo, spawn }) => {
    const build = builderWith({
      ...(repo === undefined ? {} : { repo: repo() }),
      ...(spawn === undefined ? {} : { spawn }),
    });
    expect(await build(JOB)).toMatchObject({ ok: false, interrupted: true });
  });

  it.each([1, 128])(
    'does not say so for a build that ended by itself with exit code %i',
    async (code) => {
      const spawn = fakeSpawn({ code, signal: null, output: 'Error: boom\n' });
      const result = await builderWith({ spawn })(JOB);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('interrupted');
    },
  );
});
