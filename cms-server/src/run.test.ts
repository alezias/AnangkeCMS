import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';
import type { PublishAnswer } from 'cms-contract';
import {
  type BundleJson,
  bundleJsonSchema,
  type RenderIsolationSettings,
} from 'preview-contract';
import { PROTOCOL_VERSION } from 'preview-protocol';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import { ZodError } from 'zod';
import { FIXTURE_BUNDLE } from '../test/helpers/bundle.ts';
import {
  cloneRemote,
  commitAndPush,
  git,
  makeTestRoot,
  removeTestRoot,
} from '../test/helpers/git.ts';
import { fetchLocal } from '../test/helpers/local-fetch.ts';
import { startOidcProvider } from '../test/helpers/oidc-provider.ts';
import { rawRequest, statusOf } from '../test/helpers/raw-http.ts';
import { saveRepoIn } from '../test/helpers/repo.ts';
import { AUTHOR } from '../test/helpers/save-context.ts';
import { type AuthStore, openAuthStore } from './auth/store.ts';
import { type BundleSource, directoryBundleSource } from './bundle/source.ts';
import type { DataDirState } from './config/deployment.ts';
import { type CmsConfig, parseConfig } from './config/schema.ts';
import type { Env, Secrets } from './config/secrets.ts';
import type { EditorDist } from './editor/dist.ts';
import type { Repo } from './git/ops.ts';
import type { EnsureRepoOptions, RepoState } from './git/repo.ts';
import type { AppDeps } from './http/app.ts';
import type { Logger } from './log.ts';
import type { BuildCommitOptions, Builder } from './preview/build-commit.ts';
import type { BuildJob, BuildResult } from './preview/build-runner.ts';
import { builderHashOf } from './preview/code-hash.ts';
import { missingPackages } from './preview/missing-packages.ts';
import type { SiteUserFound } from './preview/site-user.ts';
import { encodeState } from './preview/state.ts';
import type { Supervisor, SupervisorOptions } from './preview/supervisor.ts';
import type { SweepOptions } from './preview/sweep.ts';
import {
  parseArgs,
  portOf,
  type RunDeps,
  type Running,
  realDeps,
  run,
} from './run.ts';
import type { DeleteGuard } from './save/context.ts';
import { startServer as listen } from './server.ts';
import { lockServer, type ServerLock } from './server-lock.ts';

// The tests on a real clone run several git calls each, so one takes a few seconds under load.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const USAGE = 'Usage: node src/main.ts [config-file] [--bundle <folder>]';
const CMS_ORIGIN = 'http://127.0.0.1:4400';
const PREVIEW_ORIGIN = 'http://127.0.0.1:4401';
/** A stand-in for the built editor; the real reader is tested in editor/dist.test.ts. */
const DIST: EditorDist = {
  html: (siteName) => Promise.resolve(`<div data-site="${siteName}"></div>`),
  file: () => Promise.resolve(undefined),
};
const SECRETS: Secrets = {
  previewTokenSecret: 'a'.repeat(64),
  previewInternalSecret: 'b'.repeat(64),
};

/** The start-up warning for origins that share a host (run.ts). */
const SHARED_HOST_WARNING =
  'origins.cms and origins.preview share a host, so cookies cannot tell the CMS from the preview: use two host names, such as cms.localhost and preview.localhost';

/** The config the schema accepts, with the origins of the test ports. */
function configOf(): CmsConfig {
  return parseConfig({
    site: 'sample-site',
    remote: 'C:/remotes/sample-site.git',
    previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',
    origins: { cms: CMS_ORIGIN, preview: PREVIEW_ORIGIN },
  });
}

/** The identity of the committed fixture bundle, as bundle.json parses it. */
async function fixtureIdentity(): Promise<BundleJson> {
  const text = await readFile(join(FIXTURE_BUNDLE, 'bundle.json'), 'utf8');
  return bundleJsonSchema.parse(JSON.parse(text));
}

/** A builder whose calls are spies. Its builds answer a failure, since no test here builds for real. `stop` is a spy too. */
function fakeBuilder(): Builder {
  return Object.assign(
    vi.fn(
      async (job: BuildJob): Promise<BuildResult> => ({
        bundleId: job.bundleId,
        dir: job.bundleId,
        ok: false,
        firstError: { file: null, message: 'no build in this test' },
      }),
    ),
    { stop: vi.fn(() => Promise.resolve()) },
  );
}

/**
 * Every outside call of run() as a spy, with the real server for the listen. `servers` keeps each
 * server it started, so a test can look at it after run() has failed.
 */
function harness(
  options: {
    bundle?: BundleSource;
    startResult?: { ok: true } | { ok: false; error: string };
    repoError?: Error;
    /** The config the loader returns (the sample-site one by default). */
    config?: CmsConfig;
    /** The state `ensureRepo` returns (a folder that is no git clone by default). */
    repoState?: RepoState;
    /** The builder `createBuilder` returns (one whose builds fail by default). */
    builder?: Builder;
    /** The node state the supervisor reports (ready by default). */
    nodeState?: ReturnType<Supervisor['status']>['state'];
    /** The render isolation settings the site config holds (auto with 2 spares by default). */
    renderIsolation?: RenderIsolationSettings;
    /** The pages the site config marks to reload (none by default). */
    reloadPages?: string[];
    /** What the check of DATA_DIR answers (ok by default). */
    dataDirState?: DataDirState;
    /** What the start finds of the image's second user (none by default). */
    siteUser?: SiteUserFound;
  } = {},
) {
  const servers: Server[] = [];
  const lock = { release: vi.fn() };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } satisfies Logger;
  const startResult = options.startResult ?? { ok: true as const };
  const supervisor: Supervisor = {
    start: vi.fn(() => Promise.resolve(startResult)),
    swap: vi.fn(() => Promise.resolve({ ok: true as const })),
    stop: vi.fn(() => Promise.resolve()),
    status: vi.fn(() => ({
      state: options.nodeState ?? ('ready' as const),
      port: 4401,
      bundleId: null,
      launches: 1,
      failures: 0,
      error: null,
    })),
    pid: vi.fn(() => 4242),
  };
  const deps: RunDeps = {
    loadConfig: vi.fn((_path: string) =>
      Promise.resolve(options.config ?? configOf()),
    ),
    checkDataDir: vi.fn((_path: string) => options.dataDirState ?? 'ok'),
    // No file: the hosted tests name data folders that are not there. server-lock.test.ts takes real locks.
    lockServer: vi.fn((_folder: string) => Promise.resolve(lock)),
    openSiteUser: vi.fn(
      (_env: Env) => options.siteUser ?? { user: undefined, refused: false },
    ),
    loadSecrets: vi.fn((_dir: string, _env: Env) => Promise.resolve(SECRETS)),
    // Only a start with AUTH_MODE opens the accounts, and its tests give them.
    openAuthStore: vi.fn((_folder: string) =>
      Promise.reject<AuthStore>(new Error('no accounts in this test')),
    ),
    ensureRepo: vi.fn((_options: EnsureRepoOptions) =>
      options.repoError === undefined
        ? Promise.resolve<RepoState>(
            options.repoState ?? {
              repoDir: 'repo',
              siteFolder: 'repo',
              recovered: false,
            },
          )
        : Promise.reject(options.repoError),
    ),
    openEditorDist: vi.fn(() => Promise.resolve(DIST)),
    directoryBundleSource: vi.fn(
      (_dir: string) =>
        options.bundle ?? { current: () => Promise.resolve(null) },
    ),
    // The builder's start-up and builds are fakes: no git lock, no astro check and no build child.
    sweepLeftovers: vi.fn((_options: SweepOptions) =>
      Promise.resolve({ worktrees: [], bundles: [], temp: [] }),
    ),
    checkAstroResolves: vi.fn((_siteFolder: string) => '/astro/index.js'),
    createBuilder: vi.fn(
      (_options: BuildCommitOptions) => options.builder ?? fakeBuilder(),
    ),
    // The real listen, on a free port: the routes answer over HTTP. The port asked for is only recorded.
    startServer: vi.fn(async (appDeps: AppDeps, _port: number) => {
      const server = await listen(appDeps, 0);
      servers.push(server);
      return server;
    }),
    previewNodePort: 4523,
    createSupervisor: vi.fn((_options: SupervisorOptions) => supervisor),
    readReloadPages: vi.fn(async (_file: string) => options.reloadPages ?? []),
    readRenderIsolation: vi.fn(async (_file: string) => ({
      mode: options.renderIsolation?.mode ?? 'auto',
      spares: options.renderIsolation?.spares ?? 2,
      idleMinutes: options.renderIsolation?.idleMinutes ?? 15,
    })),
    logger: log,
  };
  return { deps, log, supervisor, servers, lock };
}

/** The port a listening test server answers on. */
function portOfServer(server: Server): number {
  return (server.address() as AddressInfo).port;
}

describe('parseArgs', () => {
  it('reads cms.config.ts from the working folder when no path is given', () => {
    expect(parseArgs([])).toEqual({
      configPath: resolve('cms.config.ts'),
      bundleDir: undefined,
    });
  });

  it('resolves a config path and a --bundle folder, in either order', () => {
    expect(parseArgs(['../cms.config.ts', '--bundle', 'out'])).toEqual({
      configPath: resolve('../cms.config.ts'),
      bundleDir: resolve('out'),
    });
    expect(parseArgs(['--bundle', 'out', 'site.ts'])).toEqual({
      configPath: resolve('site.ts'),
      bundleDir: resolve('out'),
    });
  });

  it.each([
    [['--bundle'], '--bundle needs a folder. '],
    [['--bundle', '--other'], '--bundle needs a folder. '],
  ])('refuses %j without a folder', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(new Error(`${message}${USAGE}`));
  });

  it('refuses an unknown flag and a second config path', () => {
    expect(() => parseArgs(['--port', '1'])).toThrow(
      new Error(`Unknown argument --port. ${USAGE}`),
    );
    expect(() => parseArgs(['a.ts', 'b.ts'])).toThrow(
      new Error(`Unknown argument b.ts. ${USAGE}`),
    );
  });
});

describe('portOf', () => {
  it('returns the port of an origin', () => {
    expect(portOf('origins.cms', 'http://127.0.0.1:4400')).toBe(4400);
    expect(portOf('origins.cms', 'http://127.0.0.1:65535')).toBe(65535);
    expect(portOf('origins.cms', 'http://127.0.0.1:1')).toBe(1);
  });

  it.each([
    'https://cms.example',
    'http://127.0.0.1:0',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:abc',
    'http://127.0.0.1:4400/path',
    'http://127.0.0.1:44x0',
    'http://127.0.0.1:',
  ])(
    'refuses %s, which has no numeric port, and names the setting',
    (origin) => {
      expect(() => portOf('origins.preview', origin)).toThrow(
        new Error(
          'origins.preview must name a port, for example http://127.0.0.1:4400',
        ),
      );
    },
  );
});

const HOSTED_ENV = {
  CMS_PUBLIC_URL: 'https://cms.example.com',
  PREVIEW_PUBLIC_URL: 'https://cms-preview.example.com',
};
const NO_SIGN_IN =
  'There is no sign-in yet: anyone who can reach this server can edit and publish';

describe('run with the deployment variables', () => {
  const failureOf = (env: Env, deps: RunDeps): Promise<string> =>
    run(['cms.config.ts'], env, deps).then(
      () => 'started',
      (error: unknown) => (error as Error).message,
    );

  function expectNothingTouched(deps: RunDeps): void {
    for (const call of [
      deps.loadSecrets,
      deps.ensureRepo,
      deps.startServer,
      deps.createSupervisor,
    ]) {
      expect(call).not.toHaveBeenCalled();
    }
  }

  it('starts in hosted mode on PORT, with the preview node behind it and the state under DATA_DIR', async () => {
    const h = harness({
      config: {
        ...configOf(),
        origins: {
          cms: HOSTED_ENV.CMS_PUBLIC_URL,
          preview: HOSTED_ENV.PREVIEW_PUBLIC_URL,
        },
      },
    });
    const dataDir = resolve('volume');
    const running = await run(
      ['cms.config.ts'],
      {
        ...HOSTED_ENV,
        SITE_ID: 'demo',
        PORT: '4522',
        DATA_DIR: `${dataDir}/`,
      },
      h.deps,
    );
    await running.stop();
    expect(h.deps.loadConfig).toHaveBeenCalledWith(resolve('cms.config.ts'), {
      site: 'demo',
      origins: {
        cms: 'https://cms.example.com',
        preview: 'https://cms-preview.example.com',
      },
    });
    const cmsDir = join(dataDir, '.cms');
    expect(h.deps.loadSecrets).toHaveBeenCalledWith(
      join(cmsDir, 'sample-site'),
      expect.anything(),
    );
    expect(h.deps.ensureRepo).toHaveBeenCalledWith(
      expect.objectContaining({ cmsDir, backup: true }),
    );
    expect(h.deps.startServer).toHaveBeenCalledWith(
      expect.objectContaining({
        diagnostics: expect.objectContaining({
          dataDir,
          siteFolder: dirname(resolve('cms.config.ts')),
        }),
      }),
      4522,
      { origin: 'https://cms-preview.example.com', nodePort: 4523 },
    );
    expect(h.deps.createSupervisor).toHaveBeenCalledWith(
      expect.objectContaining({
        port: 4523,
        editorOrigin: 'https://cms.example.com',
        fixedPort: true,
      }),
    );
    expect(h.log.warn.mock.calls).toContainEqual([NO_SIGN_IN]);
  });

  describe('and AUTH_MODE', () => {
    const LINK_ENV = { ...HOSTED_ENV, AUTH_MODE: 'link' };
    const SETUP_LOG =
      'This site has no owner yet. Open this link to create the account: it works once, for 24 hours or until the next start';
    const withOrigins = (cms: string, preview: string): CmsConfig => ({
      ...configOf(),
      origins: { cms, preview },
    });
    let root: string;
    beforeEach(async () => {
      root = await makeTestRoot();
    });
    afterEach(() => removeTestRoot(root));

    /** A harness whose accounts are real, in a folder of the test. */
    function withAccounts(options: Parameters<typeof harness>[0] = {}) {
      const h = harness({
        config: withOrigins(
          HOSTED_ENV.CMS_PUBLIC_URL,
          HOSTED_ENV.PREVIEW_PUBLIC_URL,
        ),
        ...options,
      });
      const opened: AuthStore[] = [];
      vi.mocked(h.deps.openAuthStore).mockImplementation(async () => {
        const store = await openAuthStore(root);
        opened.push(store);
        return store;
      });
      return { ...h, opened };
    }
    const setupTokens = (log: { info: Mock }): string[] =>
      log.info.mock.calls
        .filter(([message]) => message === SETUP_LOG)
        .map(([, fields]) => String(fields.link).split('#')[1] ?? '');

    it('has no sign-in when it is not set', async () => {
      const h = harness();
      const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
      await running.stop();
      expect(h.deps.openAuthStore).not.toHaveBeenCalled();
      const [appDeps] = vi.mocked(h.deps.startServer).mock.calls[0] ?? [];
      expect(appDeps?.signIn).toBeUndefined();
      expect(h.log.warn.mock.calls).toContainEqual([NO_SIGN_IN]);
    });

    it('closes the server and logs the link that creates the account, a new one at each start', async () => {
      const first = withAccounts();
      const running = await run(['cms.config.ts'], LINK_ENV, first.deps);
      expect(first.deps.openAuthStore).toHaveBeenCalledExactlyOnceWith(
        join(resolve('/data'), '.cms', 'sample-site'),
      );
      expect(first.deps.lockServer).toHaveBeenCalledBefore(
        vi.mocked(first.deps.openAuthStore),
      );
      const [server] = first.servers;
      if (server === undefined) throw new Error('no server');
      const answer = await fetchLocal(
        `http://127.0.0.1:${portOfServer(server)}/api/status`,
        { headers: { host: 'cms.example.com' } },
      );
      expect(answer.status).toBe(401);
      expect(first.log.info.mock.calls).toContainEqual([
        SETUP_LOG,
        {
          link: expect.stringMatching(
            /^https:\/\/cms\.example\.com\/setup#[\w-]{43}$/,
          ),
        },
      ]);
      expect(first.log.warn).not.toHaveBeenCalled();
      await running.stop();
      expect(() => first.opened[0]?.owners()).toThrow('database is not open');

      const second = withAccounts();
      const again = await run(['cms.config.ts'], LINK_ENV, second.deps);
      const [oldToken = ''] = setupTokens(first.log);
      const [newToken = ''] = setupTokens(second.log);
      expect(second.opened[0]?.setupLinkWorks(oldToken)).toBe(false);
      expect(second.opened[0]?.setupLinkWorks(newToken)).toBe(true);
      second.opened[0]?.createFirstOwner(newToken, {
        email: 'olive@example.org',
        name: 'Olive',
      });
      await again.stop();

      const third = withAccounts();
      await (await run(['cms.config.ts'], LINK_ENV, third.deps)).stop();
      expect(setupTokens(third.log)).toEqual([]);
    });

    it('closes the accounts when the start fails, and logs no link', async () => {
      const h = withAccounts({ repoError: new Error('clone failed') });
      expect(await failureOf(LINK_ENV, h.deps)).toBe('clone failed');
      expect(() => h.opened[0]?.owners()).toThrow('database is not open');
      expect(setupTokens(h.log)).toEqual([]);
    });

    it('leaves no server behind when the link cannot be written', async () => {
      const h = withAccounts();
      vi.mocked(h.deps.openAuthStore).mockImplementation(async () => {
        const store = await openAuthStore(root);
        h.opened.push(store);
        vi.spyOn(store, 'createSetupLink').mockImplementation(() => {
          throw new Error('database is locked');
        });
        return store;
      });
      expect(await failureOf(LINK_ENV, h.deps)).toBe('database is locked');
      expect(h.servers.filter((server) => server.listening)).toEqual([]);
      expect(h.lock.release).toHaveBeenCalledTimes(1);
      expect(() => h.opened[0]?.owners()).toThrow('database is not open');
    });

    it('says that the preview cannot show new pictures when a browser takes the addresses for two sites', async () => {
      const cms = 'http://cms.localhost:4400';
      const preview = 'http://preview.localhost:4400';
      const h = withAccounts({ config: withOrigins(cms, preview) });
      const running = await run(
        ['cms.config.ts'],
        { AUTH_MODE: 'link', CMS_PUBLIC_URL: cms, PREVIEW_PUBLIC_URL: preview },
        h.deps,
      );
      await running.stop();
      expect(h.log.warn.mock.calls).toEqual([
        [
          'A browser takes the two public addresses for two sites, so the preview cannot show a picture that is not published yet: it asks for it without the session',
          { cms, preview },
        ],
      ]);
    });

    it('does not start with a value it does not know', async () => {
      const h = harness();
      expect(
        await failureOf({ ...HOSTED_ENV, AUTH_MODE: 'password' }, h.deps),
      ).toBe('AUTH_MODE must be link or oidc, or not set');
      expect(
        await failureOf({ ...HOSTED_ENV, AUTH_MODE: 'oidc' }, h.deps),
      ).toBe(
        'OIDC_CLIENT_ID is not set: AUTH_MODE oidc needs it\nOIDC_CLIENT_SECRET is not set: AUTH_MODE oidc needs it',
      );
      expectNothingTouched(h.deps);
    });

    it('starts while the sign-in provider is down, and comes back to the public address', async () => {
      const fake = await startOidcProvider();
      fake.state = 'error';
      const h = withAccounts();
      const env = {
        ...HOSTED_ENV,
        AUTH_MODE: 'oidc',
        OIDC_ISSUER: fake.issuer,
        OIDC_CLIENT_ID: 'the-client',
        OIDC_CLIENT_SECRET: 'the-client-secret',
      };
      try {
        const running = await run(['cms.config.ts'], env, h.deps);
        expect(fake.requests).toEqual([]);
        expect(setupTokens(h.log)).toHaveLength(1);
        const [server] = h.servers;
        if (server === undefined) throw new Error('no server');
        const start = () =>
          fetchLocal(`http://127.0.0.1:${portOfServer(server)}/sign-in/start`, {
            headers: { host: 'cms.example.com' },
          });
        expect((await start()).status).toBe(503);
        fake.state = 'up';
        const address = new URL((await start()).headers.get('location') ?? '');
        expect(address.searchParams.get('redirect_uri')).toBe(
          'https://cms.example.com/auth/callback',
        );
        // The problem report takes the client secret out of every text.
        const [appDeps] = vi.mocked(h.deps.startServer).mock.calls[0] ?? [];
        expect(appDeps?.diagnostics?.secrets).toContain('the-client-secret');
        const logged = JSON.stringify(
          [h.log.info, h.log.warn, h.log.error].map(({ mock }) => mock.calls),
        );
        expect(logged).not.toContain('the-client-secret');
        await running.stop();
      } finally {
        await fake.close();
      }
    });
  });

  describe('and the lock of the data folder', () => {
    it('takes it before anything in the folder is read, and frees it last in the stop', async () => {
      const h = harness();
      const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
      expect(h.deps.lockServer).toHaveBeenCalledExactlyOnceWith(
        join(resolve('/data'), '.cms', 'sample-site'),
      );
      expect(h.deps.lockServer).toHaveBeenCalledBefore(
        vi.mocked(h.deps.loadSecrets),
      );
      expect(h.deps.lockServer).toHaveBeenCalledBefore(
        vi.mocked(h.deps.ensureRepo),
      );
      expect(h.deps.ensureRepo).toHaveBeenCalledWith(
        expect.objectContaining({ removeLeftoverLocks: true }),
      );
      expect(h.lock.release).not.toHaveBeenCalled();
      await running.stop();
      expect(h.lock.release).toHaveBeenCalledTimes(1);
      expect(h.supervisor.stop).toHaveBeenCalledBefore(h.lock.release);
    });

    it('reads and writes nothing when the lock is refused', async () => {
      const h = harness();
      vi.mocked(h.deps.lockServer).mockRejectedValue(new Error('taken'));
      expect(await failureOf(HOSTED_ENV, h.deps)).toBe('taken');
      expectNothingTouched(h.deps);
    });

    it('frees it when the start fails before the server listens', async () => {
      const h = harness({ repoError: new Error('clone failed') });
      expect(await failureOf(HOSTED_ENV, h.deps)).toBe('clone failed');
      expect(h.lock.release).toHaveBeenCalledTimes(1);
    });

    it('takes no lock outside hosted mode, and removes no lock file of git', async () => {
      const h = harness();
      const running = await run([], {}, h.deps);
      await running.stop();
      expect(h.deps.lockServer).not.toHaveBeenCalled();
      expect(h.deps.ensureRepo).toHaveBeenCalledWith(
        expect.objectContaining({ removeLeftoverLocks: false, backup: false }),
      );
    });

    it('backs the saved work up, gets it back on an empty data folder, and reports it', async () => {
      const root = await makeTestRoot();
      try {
        const { config, state } = await saveRepoIn(root);
        await writeFile(join(state.siteFolder, 'saved.txt'), 'saved\n');
        await git(state.repoDir, ['add', '--all']);
        await git(state.repoDir, ['commit', '--message', 'cms: save']);
        const saved = await git(state.repoDir, ['rev-parse', 'cms/work']);
        const configPath = join(root, 'cms.config.ts');
        const cloneDir = join(root, '.cms', 'demo', 'repo');
        const start = async () => {
          const h = harness({
            config: { ...config, origins: configOf().origins },
          });
          const running = await run([configPath], HOSTED_ENV, {
            ...h.deps,
            ensureRepo: (options) =>
              realDeps.ensureRepo({
                ...options,
                cmsDir: join(root, '.cms'),
              }),
          });
          return { h, running };
        };
        const statusOfBackup = async (running: Running) => {
          const res = await fetchLocal(
            `http://127.0.0.1:${portOfServer(running.server)}/api/status`,
          );
          return ((await res.json()) as { backup?: unknown }).backup;
        };
        const backedUp = (running: Running) =>
          vi.waitFor(
            async () => {
              expect(await statusOfBackup(running)).toEqual({
                state: 'ok',
                since: expect.any(String),
              });
              expect(
                await git(config.remote, ['rev-parse', 'refs/cms/demo/work']),
              ).toBe(saved);
            },
            { timeout: 30_000, interval: 50 },
          );

        const first = await start();
        await backedUp(first.running);
        await first.running.stop();
        await rm(cloneDir, { recursive: true, force: true, maxRetries: 10 });

        const second = await start();
        expect(await git(cloneDir, ['rev-parse', 'cms/work'])).toBe(saved);
        await backedUp(second.running);
        await second.running.stop();
      } finally {
        await removeTestRoot(root);
      }
    });

    it('starts over the lock files of a crash in hosted mode, with every save, and not locally', async () => {
      const root = await makeTestRoot();
      // The start keeps its lock, so the test frees it before it removes the folder.
      const locks: ServerLock[] = [];
      try {
        const { config, state } = await saveRepoIn(root);
        await writeFile(join(state.siteFolder, 'saved.txt'), 'saved\n');
        await git(state.repoDir, ['add', '--all']);
        await git(state.repoDir, ['commit', '--message', 'cms: save']);
        const saved = await git(state.repoDir, ['rev-parse', 'cms/work']);
        const index = join(state.repoDir, '.git', 'index.lock');
        const branch = join(state.repoDir, '.git/refs/heads/cms/work.lock');
        await writeFile(index, '');
        await writeFile(branch, '');
        // Origins with ports, which the local start below needs.
        const h = harness({
          config: { ...config, origins: configOf().origins },
        });
        const deps: RunDeps = {
          ...h.deps,
          ensureRepo: realDeps.ensureRepo,
          lockServer: async (folder) => {
            const lock = await realDeps.lockServer(folder);
            locks.push(lock);
            return lock;
          },
        };
        const configPath = join(root, 'cms.config.ts');

        await expect(run([configPath], {}, deps)).rejects.toThrow(
          /lock file \.git\/index\.lock is there[\s\S]*only when no other git runs/,
        );
        expect(existsSync(index)).toBe(true);
        expect(existsSync(branch)).toBe(true);

        const running = await run(
          [configPath],
          { ...HOSTED_ENV, DATA_DIR: root },
          deps,
        );
        try {
          expect(existsSync(index)).toBe(false);
          expect(existsSync(branch)).toBe(false);
          expect(await git(state.repoDir, ['rev-parse', 'cms/work'])).toBe(
            saved,
          );
        } finally {
          await running.stop();
        }
        // The stop freed the folder, so another server gets it.
        const next = await lockServer(join(root, '.cms', 'demo'), {
          waitMs: 0,
        });
        next.release();
      } finally {
        for (const lock of locks) lock.release();
        await removeTestRoot(root);
      }
    });
  });

  describe('and the second user of the image', () => {
    const fakeSiteUser = () => ({
      command: vi.fn(),
      closeState: vi.fn(() => Promise.resolve()),
      makeFolder: vi.fn(),
      lendFolder: vi.fn(),
      deleteFolder: vi.fn(),
      stopLeftovers: vi.fn(),
    });

    it("closes the server's files to it first, then runs the node and the builds as it", async () => {
      const user = fakeSiteUser();
      const h = harness({ siteUser: { user, refused: false } });
      const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
      await running.stop();
      expect(h.deps.openSiteUser).toHaveBeenCalledExactlyOnceWith(HOSTED_ENV);
      const dataDir = resolve('/data');
      expect(user.closeState).toHaveBeenCalledExactlyOnceWith(
        dataDir,
        join(dataDir, '.cms', 'sample-site'),
      );
      expect(user.closeState).toHaveBeenCalledBefore(
        vi.mocked(h.deps.loadSecrets),
      );
      expect(h.deps.lockServer).toHaveBeenCalledBefore(user.closeState);
      expect(h.deps.createSupervisor).toHaveBeenCalledWith(
        expect.objectContaining({ siteUser: user }),
      );
      expect(h.deps.sweepLeftovers).toHaveBeenCalledWith(
        expect.objectContaining({ deleteFolder: user.deleteFolder }),
      );
      expect(h.deps.createBuilder).toHaveBeenCalledWith(
        expect.objectContaining({ siteUser: user }),
      );
      const options = vi.mocked(h.deps.createBuilder).mock.calls[0]?.[0];
      expect(options?.nodePid?.()).toBe(4242);
      expect(h.log.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('runs as the user of the server'),
      );
    });

    it('starts as one user when the container may not switch, and says so once', async () => {
      const h = harness({ siteUser: { user: undefined, refused: true } });
      const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
      await running.stop();
      expect(
        h.log.warn.mock.calls.filter(([line]) =>
          String(line).includes('runs as the user of the server'),
        ),
      ).toEqual([
        [
          "The site's code runs as the user of the server, so it can read the git credential and the saved secrets: this container has no usable second user, or not the rights to switch to it",
        ],
      ]);
      expect(h.deps.createSupervisor).toHaveBeenCalledWith(
        expect.objectContaining({ siteUser: undefined }),
      );
    });

    it('is not looked for outside hosted mode', async () => {
      const h = harness();
      const running = await run([], {}, h.deps);
      await running.stop();
      expect(h.deps.openSiteUser).not.toHaveBeenCalled();
    });

    it('is not found on a system that names none, by default', () => {
      expect(realDeps.openSiteUser({})).toEqual({
        user: undefined,
        refused: false,
      });
    });
  });

  it('refuses a remote of the config file with a password, without quoting it', async () => {
    const h = harness({
      config: {
        ...configOf(),
        remote: 'https://u:hunter2@example.com/site.git',
      },
    });
    expect(await failureOf(HOSTED_ENV, h.deps)).toBe(
      'remote must have no password in its address: set GIT_TOKEN instead',
    );
    expectNothingTouched(h.deps);
  });

  it('refuses a user name in the remote of the config file only without GIT_TOKEN', async () => {
    const h = harness({
      config: { ...configOf(), remote: 'https://hunter2@example.com/site.git' },
    });
    expect(await failureOf(HOSTED_ENV, h.deps)).toBe(
      'remote must have no user name in its address when GIT_TOKEN is not set: a user name can be a token, so set GIT_TOKEN instead',
    );
    expectNothingTouched(h.deps);
    const running = await run(
      ['cms.config.ts'],
      { ...HOSTED_ENV, GIT_TOKEN: 'a-token-1' },
      h.deps,
    );
    await running.stop();
  });

  it('has a failed build say which packages the image lacks', async () => {
    const h = harness();
    const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
    await running.stop();
    expect(h.deps.createBuilder).toHaveBeenCalledWith(
      expect.objectContaining({ missingPackages }),
    );
  });

  it.each([
    {
      name: 'hosted',
      env: HOSTED_ENV,
      text: "The site's packages have changed since they were installed. Deploy again, so that the image installs them.",
    },
    {
      name: 'on a computer',
      env: {},
      text: `The site's packages have changed since they were installed. Stop the CMS, run npm run site:install -- "${resolve('cms.config.ts')}" <site folder>, and start it again.`,
    },
  ])(
    'has a failed build say what to do about changed packages: $name',
    async ({ env, text }) => {
      const h = harness();
      const running = await run(['cms.config.ts'], env, h.deps);
      await running.stop();
      const [options] = vi.mocked(h.deps.createBuilder).mock.calls[0] ?? [];
      const root = await makeTestRoot();
      try {
        const site = join(root, 'worktree', 'site');
        await mkdir(join(root, 'node_modules', 'astro'), { recursive: true });
        await mkdir(site, { recursive: true });
        await writeFile(
          join(root, 'node_modules', 'astro', 'package.json'),
          '{"name":"astro"}',
        );
        await writeFile(
          join(root, 'node_modules', '.site-packages.json'),
          '{"source":"package-lock.json","hash":"other"}',
        );
        const change = () =>
          options?.packageChange?.(join(root, 'worktree'), 'site');
        expect(await change()).toBeUndefined();
        await writeFile(join(site, 'package-lock.json'), '{}');
        expect(await change()).toBe(text);
      } finally {
        await removeTestRoot(root);
      }
    },
  );

  it("gives the astro check the config's folder when hosted, so its message names DATA_DIR", async () => {
    const h = harness();
    const running = await run(['cms.config.ts'], HOSTED_ENV, h.deps);
    await running.stop();
    expect(h.deps.checkAstroResolves).toHaveBeenCalledWith(
      'repo',
      dirname(resolve('cms.config.ts')),
    );
  });

  it('listens on 4400 and keeps the state in /data when PORT and DATA_DIR are unset', async () => {
    const h = harness();
    const running = await run([], HOSTED_ENV, h.deps);
    await running.stop();
    expect(h.deps.checkDataDir).toHaveBeenCalledWith('/data');
    expect(h.deps.ensureRepo).toHaveBeenCalledWith(
      expect.objectContaining({ cmsDir: join(resolve('/data'), '.cms') }),
    );
    expect(h.deps.startServer).toHaveBeenCalledWith(
      expect.anything(),
      4400,
      expect.anything(),
    );
  });

  it.each([
    ['ready', 200],
    ['starting', 503],
    ['restarting', 503],
    ['failed', 503],
    ['stopped', 503],
  ] as const)(
    'answers /readyz by the node state: %s is %i',
    async (nodeState, status) => {
      const h = harness({ nodeState });
      const running = await run(['site/cms.config.ts'], {}, h.deps);
      try {
        const port = portOfServer(running.server);
        // A bare loopback name: the harness listens on a free port, not on the one in origins.cms.
        const ready = await rawRequest(port, [
          'GET /readyz HTTP/1.1',
          'Host: localhost',
          'Connection: close',
        ]);
        expect(statusOf(ready)).toBe(status);
      } finally {
        await running.stop();
      }
    },
  );

  it('keeps the preview node on 4401 by default', () => {
    expect(realDeps.previewNodePort).toBe(4401);
  });

  it('prints every problem of the variables and of the config, and no credentials', async () => {
    const h = harness({ dataDirState: 'missing' });
    const issue = (path: string[], message: string) => ({
      code: 'custom' as const,
      path,
      message,
      input: '',
    });
    vi.mocked(h.deps.loadConfig).mockRejectedValue(
      new ZodError([
        issue(['remote'], 'the file has no remote'),
        issue(['media', 'folder'], 'bad folder'),
      ]),
    );
    const message = await failureOf(
      { ...HOSTED_ENV, SITE_REPO: 'https://user:hunter2@[broken' },
      h.deps,
    );
    expect(message).toBe(
      [
        'SITE_REPO is not a remote URL that git can use',
        'DATA_DIR /data does not exist. Mount the volume there: the CMS never creates DATA_DIR',
        'media.folder: bad folder',
      ].join('\n'),
    );
    expectNothingTouched(h.deps);
  });

  it.each([
    [
      'PORT',
      { PORT: '4401' },
      'PORT must not be 4401: the preview node listens there',
    ],
    [
      'SITE_ID',
      { SITE_ID: 'Demo' },
      'SITE_ID must be lower-case letters, digits and hyphens, starting with a letter or digit',
    ],
  ])(
    'does not start on a problem of %s, though the config loads',
    async (_, env, problem) => {
      const h = harness();
      expect(await failureOf({ ...HOSTED_ENV, ...env }, h.deps)).toBe(problem);
      expectNothingTouched(h.deps);
    },
  );

  it('prints a config file that cannot be loaded', async () => {
    const h = harness();
    vi.mocked(h.deps.loadConfig).mockRejectedValue(new Error('no such file'));
    expect(await failureOf(HOSTED_ENV, h.deps)).toBe('no such file');
    expectNothingTouched(h.deps);
  });

  it('names the ignored variables once outside hosted mode, and starts as without them', async () => {
    const h = harness();
    const running = await run(
      [],
      { PORT: '9999', SITE_REPO: 'https://user:hunter2@example.com/a.git' },
      h.deps,
    );
    await running.stop();
    expect(
      h.log.warn.mock.calls.filter(([text]) => /ignored/.test(text)),
    ).toEqual([
      [
        'These variables are ignored: they count only when CMS_PUBLIC_URL or PREVIEW_PUBLIC_URL is set',
        { variables: ['SITE_REPO', 'PORT'] },
      ],
    ]);
    expect(h.deps.loadConfig).toHaveBeenCalledWith(resolve('cms.config.ts'));
    expect(h.deps.startServer).toHaveBeenCalledWith(
      expect.anything(),
      4400,
      undefined,
    );
  });

  describe('and a git credential', () => {
    const TOKEN = 'made-up-token-0123456789';
    const config = {
      ...configOf(),
      remote: 'https://git.example.com/a/site.git',
    };

    it('gives the repo a git that carries it, and the problem report its secret', async () => {
      const h = harness({ config });
      const running = await run(
        ['cms.config.ts'],
        { ...HOSTED_ENV, GIT_TOKEN: TOKEN },
        h.deps,
      );
      await running.stop();
      expect(h.deps.ensureRepo).toHaveBeenCalledWith(
        expect.objectContaining({
          exec: expect.any(Function),
          signIn: 'GIT_TOKEN',
        }),
      );
      expect(h.deps.startServer).toHaveBeenCalledWith(
        expect.objectContaining({
          diagnostics: expect.objectContaining({
            secrets: expect.arrayContaining([TOKEN]),
          }),
        }),
        expect.anything(),
        expect.anything(),
      );
      const logged = JSON.stringify([
        h.log.info.mock.calls,
        h.log.warn.mock.calls,
        h.log.error.mock.calls,
      ]);
      expect(logged).not.toContain(TOKEN);
    });

    it('does not start on a credential that does not fit the remote, with the other problems', async () => {
      const h = harness();
      const message = await failureOf(
        { ...HOSTED_ENV, GIT_TOKEN: TOKEN, PORT: '4401' },
        h.deps,
      );
      expect(message).toBe(
        [
          'PORT must not be 4401: the preview node listens there',
          'GIT_TOKEN needs a remote that starts with https://',
        ].join('\n'),
      );
      expectNothingTouched(h.deps);
    });

    it('ignores the variables outside hosted mode, and names them only', async () => {
      const h = harness();
      const running = await run([], { GIT_TOKEN: TOKEN }, h.deps);
      await running.stop();
      expect(h.log.warn.mock.calls).toContainEqual([
        expect.stringContaining('ignored'),
        { variables: ['GIT_TOKEN'] },
      ]);
      expect(h.deps.ensureRepo).toHaveBeenCalledWith(
        expect.not.objectContaining({ exec: expect.anything() }),
      );
    });
  });

  it('checks DATA_DIR on the file system by default', () => {
    expect(realDeps.checkDataDir(resolve('no-such-folder'))).toBe('missing');
  });
});

describe('run', () => {
  it('reads the config, the secrets and the repo, then listens on the CMS port and starts the node on its port', async () => {
    const h = harness();
    const configPath = resolve('site', 'cms.config.ts');
    const configDir = dirname(configPath);
    const siteDir = join(configDir, '.cms', 'sample-site');
    const running = await run(
      [configPath],
      { PREVIEW_TOKEN_SECRET: 'x' },
      h.deps,
    );
    try {
      expect(h.deps.loadConfig).toHaveBeenCalledWith(configPath);
      expect(h.deps.loadSecrets).toHaveBeenCalledWith(siteDir, {
        PREVIEW_TOKEN_SECRET: 'x',
      });
      expect(h.deps.ensureRepo).toHaveBeenCalledWith({
        config: configOf(),
        cmsDir: join(configDir, '.cms'),
        log: h.log,
        removeLeftoverLocks: false,
        backup: false,
      });
      expect(h.deps.createSupervisor).toHaveBeenCalledWith({
        port: 4401,
        site: 'sample-site',
        editorOrigin: CMS_ORIGIN,
        secrets: SECRETS,
        siteConfig: resolve(
          configDir,
          'preview-render-server/sites/sample-site.config.ts',
        ),
        siteFolder: 'repo',
        reloadPaths: [],
        fixedPort: false,
      });
      expect(h.deps.startServer).toHaveBeenCalledWith(
        {
          collections: {},
          editor: {
            dist: DIST,
            siteName: 'sample-site',
            previewOrigin: PREVIEW_ORIGIN,
          },
          media: {
            stagingDir: join(siteDir, 'staging'),
            mediaFile: join(siteDir, 'media.json'),
            cmsOrigin: CMS_ORIGIN,
          },
          publicFolder: 'images',
          cmsOrigin: CMS_ORIGIN,
          // The actor is git.author, and the report and the site answer the versions read at start.
          actor: { name: 'AnangkeCMS', email: 'cms@localhost' },
          health: { ready: expect.any(Function) as () => boolean },
          site: {
            site: 'sample-site',
            previewOrigin: PREVIEW_ORIGIN,
            renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
            versions: expect.objectContaining({ protocol: PROTOCOL_VERSION }),
            reloadPaths: [],
          },
          diagnostics: {
            site: 'sample-site',
            versions: expect.objectContaining({ protocol: PROTOCOL_VERSION }),
            renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
            remote: 'C:/remotes/sample-site.git',
            siteFolder: configDir,
            secrets: [
              SECRETS.previewTokenSecret,
              SECRETS.previewInternalSecret,
            ],
            bundle: expect.any(Object),
            status: expect.any(Object),
          },
          bundle: expect.any(Object) as BundleSource,
          workingCopy: 'repo',
          repo: expect.any(Object) as Repo,
          status: expect.any(Object) as AppDeps['status'],
          save: {
            config: expect.any(Object),
            preview: expect.objectContaining({
              validate: expect.any(Function),
              warm: expect.any(Function),
            }),
            guard: expect.any(Object) as DeleteGuard,
            onRebuild: expect.any(Function) as () => void,
            onCommit: expect.any(Function) as () => void,
            gate: expect.any(Object),
          },
          publish: {
            publish: expect.any(Function) as () => Promise<PublishAnswer>,
          },
          activity: { touch: expect.any(Function) as () => void },
          requests: expect.any(Object) as never,
          requestLog: h.log,
          addressBooks: { read: expect.any(Function) as never },
          shownAt: expect.any(Function) as never,
          overlay: { mediaFolder: 'src/assets/uploads', log: h.log },
          previewUrl: {
            cmsOrigin: CMS_ORIGIN,
            origin: PREVIEW_ORIGIN,
            site: 'sample-site',
            tokenSecret: SECRETS.previewTokenSecret,
            // The node's warm-up, which the status can expire.
            warmUp: expect.any(Function) as () => Promise<void>,
            // The base of the site, read from the bundle being served.
            base: expect.any(Function) as () => Promise<string | undefined>,
          },
        },
        4400,
        undefined,
      );
      expect(running.server).toBe(h.servers[0]);
      expect(running.supervisor).toBe(h.supervisor);
      expect(h.supervisor.start).not.toHaveBeenCalled();
      expect(h.log.info).toHaveBeenCalledWith('cms started', {
        cms: CMS_ORIGIN,
        preview: PREVIEW_ORIGIN,
        cmsPort: 4400,
        previewPort: 4401,
        bundle: 'none',
        previewState: 'ready',
        recovered: false,
      });
    } finally {
      await running.stop();
    }
  });

  it('warns at start-up when origins.cms and origins.preview share a host, and starts anyway', async () => {
    const origins = {
      cms: 'http://localhost:4400',
      preview: 'http://localhost:4401',
    };
    const h = harness({
      config: parseConfig({
        site: 'sample-site',
        remote: 'C:/remotes/sample-site.git',
        previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',
        origins,
      }),
    });
    const running = await run([resolve('site', 'cms.config.ts')], {}, h.deps);
    try {
      expect(h.log.warn).toHaveBeenCalledWith(SHARED_HOST_WARNING, origins);
      expect(h.deps.startServer).toHaveBeenCalledTimes(1);
    } finally {
      await running.stop();
    }
  });

  it('does not warn when the origins name different hosts', async () => {
    const h = harness({
      config: parseConfig({
        site: 'sample-site',
        remote: 'C:/remotes/sample-site.git',
        previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',
        origins: {
          cms: 'http://cms.localhost:4400',
          preview: 'http://preview.localhost:4401',
        },
      }),
    });
    const running = await run([resolve('site', 'cms.config.ts')], {}, h.deps);
    try {
      expect(h.log.warn).not.toHaveBeenCalledWith(
        SHARED_HOST_WARNING,
        expect.anything(),
      );
    } finally {
      await running.stop();
    }
  });

  it('a malformed bundle.json of the current bundle does not reject the start: it is logged, and the protocol check sees it', async () => {
    const root = await makeTestRoot();
    try {
      const configPath = join(root, 'cms.config.ts');
      const siteDir = join(root, '.cms', 'sample-site');
      const manifest = join(siteDir, 'bundles', 'broken', 'manifest');
      await mkdir(manifest, { recursive: true });
      await writeFile(join(manifest, 'bundle.json'), '{');
      await writeFile(
        join(siteDir, 'state.json'),
        encodeState({
          current: {
            bundleId: 'broken',
            baseCommit: 'a'.repeat(40),
            codeHash: await builderHashOf(),
          },
          lastGood: null,
          protocolAttempts: new Map(),
        }),
      );
      const h = harness();
      const running = await run([configPath], {}, h.deps);
      try {
        expect(h.log.warn).toHaveBeenCalledWith(
          'The current bundle cannot be read, so the start goes on',
          { error: expect.stringContaining('bundle.json') as string },
        );
        // The lifecycle's own read of the same bundle.json is a mismatch, so the protocol check rebuilds it once.
        await vi.waitFor(() =>
          expect(h.log.warn).toHaveBeenCalledWith(
            'The bundle does not match the protocol or the schema version, so it is rebuilt once',
            {
              bundle: 'broken',
              problem: expect.stringContaining('cannot be read') as string,
            },
          ),
        );
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });

  it('wires publish: it syncs under the repo lock first, so a clone git cannot read answers 502 sync-failed and the status says failed', async () => {
    const root = await makeTestRoot();
    try {
      const bundleDir = join(root, 'build');
      await cp(FIXTURE_BUNDLE, join(bundleDir, 'manifest'), {
        recursive: true,
      });
      const h = harness();
      const running = await run(
        ['--bundle', bundleDir, join(root, 'cms.config.ts')],
        {},
        { ...h.deps, directoryBundleSource },
      );
      try {
        const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
        const answer = await appDeps?.publish?.publish(AUTHOR);
        expect(answer?.status).toBe(502);
        expect(answer).toMatchObject({ body: { error: 'sync-failed' } });
        const snapshot = await appDeps?.status?.snapshot();
        expect(snapshot?.publish).toStrictEqual({
          state: 'failed',
          error: (answer?.body as { message: string } | undefined)?.message,
        });
        expect(snapshot?.syncError).not.toBeNull();
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });

  it('with --bundle the builder is off: no sweep, no astro check and no builder, and a save rebuild is only logged', async () => {
    const root = await makeTestRoot();
    try {
      const bundleDir = join(root, 'build');
      await cp(FIXTURE_BUNDLE, join(bundleDir, 'manifest'), {
        recursive: true,
      });
      const h = harness();
      const running = await run(
        ['--bundle', bundleDir, join(root, 'cms.config.ts')],
        {},
        { ...h.deps, directoryBundleSource },
      );
      try {
        expect(h.deps.sweepLeftovers).not.toHaveBeenCalled();
        expect(h.deps.checkAstroResolves).not.toHaveBeenCalled();
        expect(h.deps.createBuilder).not.toHaveBeenCalled();
        const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
        appDeps?.save?.onRebuild?.();
        expect(h.log.info).toHaveBeenCalledWith(
          'A save asked for a rebuild, but the builder is off',
        );
        expect(await appDeps?.status?.snapshot()).toMatchObject({
          builder: 'off',
          build: { state: 'off', error: null },
        });
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });

  it('with no --bundle the builder starts up: the sweep and the astro check run on the clone, and the first build is asked for', async () => {
    const h = harness();
    const configPath = resolve('site', 'cms.config.ts');
    const configDir = dirname(configPath);
    const running = await run([configPath], {}, h.deps);
    try {
      expect(h.deps.sweepLeftovers).toHaveBeenCalledWith({
        repo: expect.any(Object) as Repo,
        cmsDir: join(configDir, '.cms'),
        site: 'sample-site',
        log: h.log,
      });
      expect(h.deps.checkAstroResolves).toHaveBeenCalledWith('repo', undefined);
      expect(h.deps.createBuilder).toHaveBeenCalledWith({
        repo: expect.any(Object) as Repo,
        cmsDir: join(configDir, '.cms'),
        site: 'sample-site',
        siteDir: '.',
        siteConfig: resolve(
          configDir,
          'preview-render-server/sites/sample-site.config.ts',
        ),
        keptBundles: expect.any(Function) as () => ReadonlySet<string>,
        log: h.log,
        siteUser: undefined,
        nodePid: expect.any(Function) as () => number | undefined,
        packageChange: expect.any(Function) as () => Promise<undefined>,
      });
      // With no state yet, nothing is kept.
      const options = vi.mocked(h.deps.createBuilder).mock.calls[0]?.[0];
      expect(options?.keptBundles?.()).toStrictEqual(new Set<string>());
      await vi.waitFor(() =>
        expect(h.log.info).toHaveBeenCalledWith('A build was asked for', {
          reason: 'first-start',
        }),
      );
    } finally {
      await running.stop();
    }
  });

  it('a clone the astro check refuses fails the start before anything listens', async () => {
    const h = harness();
    h.deps.checkAstroResolves = vi.fn((_siteFolder: string) => {
      throw new Error('dependencies-missing: astro cannot be resolved');
    });
    await expect(run(['site/cms.config.ts'], {}, h.deps)).rejects.toThrow(
      'dependencies-missing: astro cannot be resolved',
    );
    expect(h.deps.startServer).not.toHaveBeenCalled();
  });

  it('stop() stops the builder, so a build in flight is killed', async () => {
    const h = harness();
    const builder = fakeBuilder();
    const running = await run(
      ['site/cms.config.ts'],
      {},
      { ...h.deps, createBuilder: () => builder },
    );
    await running.stop();
    expect(builder.stop).toHaveBeenCalledTimes(1);
  });

  it('a save that asks for a rebuild starts a build when the builder is on', async () => {
    const h = harness();
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    try {
      const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
      appDeps?.save?.onRebuild?.();
      await vi.waitFor(() =>
        expect(h.log.info).toHaveBeenCalledWith('A build was asked for', {
          reason: 'save-rebuild',
        }),
      );
    } finally {
      await running.stop();
    }
  });

  it('answers the editor, the media and the data routes', async () => {
    const h = harness();
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${portOfServer(running.server)}`;
    try {
      const page = await fetchLocal(`${base}/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toBe('<div data-site="sample-site"></div>');
      const status = await fetchLocal(`${base}/api/status`);
      expect(status.status).toBe(200);
      // The bundle key is null, and the preview status is beside it: the builder is on.
      expect(await status.json()).toMatchObject({
        bundle: null,
        builder: 'on',
      });
      const schema = await fetchLocal(`${base}/api/schema`);
      expect(schema.status).toBe(503);
      expect(await schema.json()).toEqual({ error: 'no-bundle' });
      const staged = await fetchLocal(
        `${base}/media/staging/${'a'.repeat(64)}.png`,
      );
      expect(staged.status).toBe(404);
      expect(await staged.text()).toBe('Not Found');
    } finally {
      await running.stop();
    }
  });

  it('starts the node on the --bundle folder and answers the bundle routes from its manifest', async () => {
    const root = await makeTestRoot();
    try {
      const bundleDir = join(root, 'build');
      await cp(FIXTURE_BUNDLE, join(bundleDir, 'manifest'), {
        recursive: true,
      });
      const identity = await fixtureIdentity();
      // The real bundle source reads the folder: only the supervisor and the server are faked.
      const h = harness();
      const deps: RunDeps = { ...h.deps, directoryBundleSource };
      const running = await run(
        ['--bundle', bundleDir, join(root, 'cms.config.ts')],
        {},
        deps,
      );
      const base = `http://127.0.0.1:${portOfServer(running.server)}`;
      try {
        expect(h.supervisor.start).toHaveBeenCalledWith({
          bundleId: identity.bundleId,
          dir: resolve(bundleDir),
        });
        const status = await fetchLocal(`${base}/api/status`);
        // The bundle key as before; the preview status beside it says the builder is off.
        expect(await status.json()).toMatchObject({
          bundle: {
            bundleId: identity.bundleId,
            siteCommit: identity.siteCommit,
          },
          builder: 'off',
          build: { state: 'off', error: null },
        });
        expect((await fetchLocal(`${base}/api/schema`)).status).toBe(200);
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });

  it('logs a preview node that does not start, and keeps the CMS listening', async () => {
    const identity = await fixtureIdentity();
    const h = harness({
      bundle: {
        current: () => Promise.resolve({ dir: 'manifest', identity }),
      },
      startResult: { ok: false, error: 'Port 4401 is already in use' },
    });
    const running = await run(
      ['--bundle', 'build', 'cms.config.ts'],
      {},
      h.deps,
    );
    try {
      expect(h.log.error).toHaveBeenCalledWith(
        'the preview node did not start',
        { bundle: identity.bundleId, error: 'Port 4401 is already in use' },
      );
      expect(h.log.info).toHaveBeenCalledWith(
        'cms started',
        expect.objectContaining({ bundle: identity.bundleId }),
      );
      const page = await fetchLocal(
        `http://127.0.0.1:${portOfServer(running.server)}/`,
      );
      expect(page.status).toBe(200);
    } finally {
      await running.stop();
    }
  });

  it('rejects before anything listens when the repo cannot be made ready', async () => {
    const h = harness({ repoError: new Error('clone failed') });
    await expect(run(['cms.config.ts'], {}, h.deps)).rejects.toThrow(
      new Error('clone failed'),
    );
    expect(h.deps.startServer).not.toHaveBeenCalled();
    expect(h.deps.createSupervisor).not.toHaveBeenCalled();
  });

  it('rejects with the build command before it reads the config when the editor is not built', async () => {
    const h = harness();
    const deps: RunDeps = {
      ...h.deps,
      openEditorDist: vi.fn(() =>
        Promise.reject(new Error('The editor is not built. Run the build.')),
      ),
    };
    await expect(run(['cms.config.ts'], {}, deps)).rejects.toThrow(
      new Error('The editor is not built. Run the build.'),
    );
    expect(h.deps.loadConfig).not.toHaveBeenCalled();
    expect(h.deps.startServer).not.toHaveBeenCalled();
  });

  it('closes the server and rejects when the bundle is invalid', async () => {
    const h = harness({
      bundle: {
        current: () => Promise.reject(new Error('bundle.json is not valid')),
      },
    });
    await expect(
      run(['--bundle', 'build', 'cms.config.ts'], HOSTED_ENV, h.deps),
    ).rejects.toThrow(new Error('bundle.json is not valid'));
    expect(h.lock.release).toHaveBeenCalled();
    expect(h.servers[0]?.listening).toBe(false);
    expect(h.supervisor.start).not.toHaveBeenCalled();
  });

  it('stop() closes the server and stops the node once, however often it is called', async () => {
    const h = harness();
    const running = await run(['cms.config.ts'], {}, h.deps);
    await running.stop();
    await running.stop();
    expect(running.server.listening).toBe(false);
    expect(h.supervisor.stop).toHaveBeenCalledTimes(1);
  });

  it('stops the node when the server closes on its own', async () => {
    const h = harness();
    const running = await run(['cms.config.ts'], {}, h.deps);
    await new Promise<void>((resolve) => {
      running.server.close(() => resolve());
    });
    await vi.waitFor(() => {
      expect(h.supervisor.stop).toHaveBeenCalledTimes(1);
    });
  });

  it('uses the real config loader by default, which rejects a missing file', async () => {
    const missing = resolve('no-such-folder', 'cms.config.ts');
    // The real editor dist is swapped for a fake: the test is about the config loader, and dist/ needs a build.
    const deps: RunDeps = {
      ...realDeps,
      openEditorDist: () => Promise.resolve(DIST),
    };
    await expect(run([missing], {}, deps)).rejects.toThrow(
      `There is no config file at ${missing}.`,
    );
  });

  it.each([
    ['origins.cms', { cms: 'http://127.0.0.1', preview: PREVIEW_ORIGIN }],
    ['origins.preview', { cms: CMS_ORIGIN, preview: 'http://127.0.0.1' }],
  ])(
    'a %s without a port fails the start by naming that setting, before anything is read',
    async (setting, origins) => {
      const h = harness({ config: { ...configOf(), origins } });
      await expect(run(['cms.config.ts'], {}, h.deps)).rejects.toThrow(
        new Error(
          `${setting} must name a port, for example http://127.0.0.1:4400`,
        ),
      );
      expect(h.deps.loadSecrets).not.toHaveBeenCalled();
      expect(h.deps.startServer).not.toHaveBeenCalled();
    },
  );
});

// The bundles the builder keeps, and the start-up of the lifecycle, with a state file on disk.
describe('run: the state of the builder', () => {
  const kept = {
    current: { bundleId: 'b-current', baseCommit: 'a'.repeat(40) },
    lastGood: { bundleId: 'b-good', baseCommit: 'b'.repeat(40) },
    protocolAttempts: new Map<string, number>(),
  };

  // A root whose `.cms/sample-site/state.json` holds `kept`, and the path of a config file in it.
  async function rootWithState(): Promise<{ root: string; config: string }> {
    const root = await makeTestRoot();
    const siteDir = join(root, '.cms', 'sample-site');
    await mkdir(siteDir, { recursive: true });
    await writeFile(join(siteDir, 'state.json'), encodeState(kept));
    return { root, config: join(root, 'cms.config.ts') };
  }

  it('keeps the served and the last good bundle of the state file, also when the builder asks before the lifecycle exists', async () => {
    const { root, config } = await rootWithState();
    try {
      const h = harness();
      let askedEarly: ReadonlySet<string> | undefined;
      h.deps.createBuilder = vi.fn((options: BuildCommitOptions) => {
        // The lifecycle is made after the builder, so it does not exist yet: no swap is pending.
        askedEarly = options.keptBundles?.();
        return fakeBuilder();
      });
      const running = await run([config], {}, h.deps);
      try {
        expect(askedEarly).toStrictEqual(new Set(['b-current', 'b-good']));
        const options = vi.mocked(h.deps.createBuilder).mock.calls[0]?.[0];
        expect(options?.keptBundles?.()).toStrictEqual(
          new Set(['b-current', 'b-good']),
        );
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });

  it('logs a start-up that fails after the server listens, with the error’s message, and keeps listening', async () => {
    const { root, config } = await rootWithState();
    try {
      const h = harness();
      vi.mocked(h.supervisor.start).mockRejectedValueOnce(
        new Error('spawn failed'),
      );
      const running = await run([config], {}, h.deps);
      try {
        await vi.waitFor(() =>
          expect(h.log.error).toHaveBeenCalledWith(
            'The preview start-up failed',
            { error: 'spawn failed' },
          ),
        );
        expect(running.server.listening).toBe(true);
      } finally {
        await running.stop();
      }
    } finally {
      await removeTestRoot(root);
    }
  });
});

// The preview client of the save routes: it asks the node on the preview port, with the internal bearer, once the node is ready.
describe('run: the preview client', () => {
  // A node that answers every validate with 200, and records the bearer it was given.
  async function fakeNode(): Promise<{
    server: Server;
    port: number;
    bearers: (string | undefined)[];
    /** The body of the next answers. */
    answer: string;
  }> {
    const bearers: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      bearers.push(request.headers.authorization);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(node.answer);
    });
    const node = { server, port: 0, bearers, answer: '{"valid":true}' };
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    node.port = portOfServer(server);
    return node;
  }

  it('asks the node on the preview port with the internal bearer when the supervisor says it is ready', async () => {
    const node = await fakeNode();
    try {
      const h = harness({
        config: {
          ...configOf(),
          origins: {
            cms: CMS_ORIGIN,
            preview: `http://127.0.0.1:${node.port}`,
          },
        },
      });
      const running = await run(['cms.config.ts'], {}, h.deps);
      try {
        const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
        await expect(
          appDeps?.save?.preview.validate({}, {}),
        ).resolves.toStrictEqual([]);
        expect(node.bearers).toStrictEqual([
          `Bearer ${SECRETS.previewInternalSecret}`,
        ]);
      } finally {
        await running.stop();
      }
    } finally {
      node.server.close();
    }
  });

  it('asks the node for its address book with the same bearer, and keeps none that is not one', async () => {
    const node = await fakeNode();
    try {
      const h = harness({
        config: {
          ...configOf(),
          origins: {
            cms: CMS_ORIGIN,
            preview: `http://127.0.0.1:${node.port}`,
          },
        },
      });
      const running = await run(['cms.config.ts'], {}, h.deps);
      try {
        const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
        expect(await appDeps?.addressBooks?.read()).toStrictEqual({
          now: undefined,
          complete: undefined,
          searched: undefined,
        });
        node.answer =
          '{"state":"complete","addresses":[],"routes":[],"failed":[]}';
        expect((await appDeps?.addressBooks?.read())?.now).toStrictEqual({
          bundleId: running.supervisor.status().bundleId,
          book: { state: 'complete', addresses: [], routes: [], failed: [] },
        });
        const bearer = `Bearer ${SECRETS.previewInternalSecret}`;
        expect(node.bearers).toStrictEqual([bearer, bearer]);
        // The address of a draft is asked of the same node.
        node.answer = '{"addresses":[]}';
        expect(await appDeps?.shownAt?.({}, {})).toStrictEqual({
          addresses: [],
        });
        expect(node.bearers).toStrictEqual([bearer, bearer, bearer]);
      } finally {
        await running.stop();
      }
    } finally {
      node.server.close();
    }
  });

  it('does not ask the node while the supervisor says it is not ready: the answer names the build error of the status', async () => {
    const node = await fakeNode();
    try {
      const h = harness({
        nodeState: 'stopped',
        config: {
          ...configOf(),
          origins: {
            cms: CMS_ORIGIN,
            preview: `http://127.0.0.1:${node.port}`,
          },
        },
      });
      const running = await run(['cms.config.ts'], {}, h.deps);
      try {
        const appDeps = vi.mocked(h.deps.startServer).mock.calls[0]?.[0];
        // The first build fails (the repo folder of the harness is no clone), and its error is in the status.
        await vi.waitFor(async () =>
          expect(
            (await appDeps?.status?.snapshot())?.build.error,
          ).not.toBeNull(),
        );
        await expect(appDeps?.save?.preview.validate({}, {})).rejects.toThrow(
          /^The preview build failed: /,
        );
        expect(node.bearers).toStrictEqual([]);
      } finally {
        await running.stop();
      }
    } finally {
      node.server.close();
    }
  });
});

// The sync and the publish through a real clone (bare remote, `saveRepoIn`), a fake preview node and a fake builder.
describe('run: sync and publish on a real clone', () => {
  const ANA = 'src/content/authors/ana-torres.json';

  interface Real {
    h: ReturnType<typeof harness>;
    running: Running;
    builder: ReturnType<typeof fakeBuilder>;
    clone: Awaited<ReturnType<typeof saveRepoIn>>;
    bearers: (string | undefined)[];
    stop: () => Promise<void>;
  }

  // Starts run() over a new clone. With `bundleMode` set to flag, the fixture bundle is the --bundle folder (the builder is off);
  // otherwise the fixture bundle is the served one of a state file, and the builder is a spy whose builds fail.
  // With `first`, there is no state file and the builder is on: the first start's build is the one that runs. With
  // `seeded`, the state's bundle is built on origin's tip (its siteCommit is in the clone), so a change pushed after it
  // is classified by its files, not as code. `nodeState` is what the node reads as (ready by default).
  async function started(
    bundleMode: 'flag' | 'state' | 'first' | 'seeded',
    syncIntervalSeconds?: number,
    nodeState?: 'ready' | 'stopped',
    buildCheck?: 'always' | 'never' | 'auto',
  ): Promise<Real> {
    const root = await makeTestRoot();
    const clone = await saveRepoIn(root);
    const bearers: (string | undefined)[] = [];
    const node = createServer((request, response) => {
      bearers.push(request.headers.authorization);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"valid":true}');
    });
    await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
    const builder = fakeBuilder();
    const h = harness({
      config: {
        ...clone.config,
        syncIntervalSeconds:
          syncIntervalSeconds ?? clone.config.syncIntervalSeconds,
        origins: {
          cms: CMS_ORIGIN,
          preview: `http://127.0.0.1:${portOfServer(node)}`,
        },
        ...(buildCheck === undefined
          ? {}
          : { publish: { ...clone.config.publish, buildCheck } }),
      },
      repoState: clone.state,
      builder,
      ...(nodeState === undefined ? {} : { nodeState }),
    });
    const args = [join(root, 'cms.config.ts')];
    let deps: RunDeps = h.deps;
    if (bundleMode === 'flag') {
      const bundleDir = join(root, 'build');
      await cp(FIXTURE_BUNDLE, join(bundleDir, 'manifest'), {
        recursive: true,
      });
      args.unshift('--bundle', bundleDir);
      deps = { ...h.deps, directoryBundleSource };
    } else if (bundleMode === 'state' || bundleMode === 'seeded') {
      const identity = await fixtureIdentity();
      const siteDir = join(root, '.cms', clone.config.site);
      const manifest = join(siteDir, 'bundles', identity.bundleId, 'manifest');
      await cp(FIXTURE_BUNDLE, manifest, { recursive: true });
      if (bundleMode === 'seeded') {
        const seed = (
          await git(clone.state.repoDir, ['rev-parse', 'origin/main'])
        ).trim();
        await writeFile(
          join(manifest, 'bundle.json'),
          `${JSON.stringify({ ...identity, siteCommit: seed }, null, 2)}\n`,
        );
      }
      const entry = {
        bundleId: identity.bundleId,
        baseCommit: (
          await git(clone.state.repoDir, ['rev-parse', 'origin/main'])
        ).trim(),
        codeHash: await builderHashOf(),
      };
      await writeFile(
        join(siteDir, 'state.json'),
        encodeState({
          current: entry,
          lastGood: entry,
          protocolAttempts: new Map(),
        }),
      );
    }
    const running = await run(args, {}, deps);
    return {
      h,
      running,
      builder,
      clone,
      bearers,
      stop: async () => {
        await running.stop();
        node.close();
        await removeTestRoot(root);
      },
    };
  }

  // Saves a change of Ana's name on cms/work, as a save would: edit the file and commit it.
  async function saveAna(real: Real): Promise<void> {
    const file = join(real.clone.state.siteFolder, ANA);
    const ana = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(
      file,
      `${JSON.stringify({ ...ana, name: 'Ana T.' }, null, 2)}\n`,
    );
    await git(real.clone.state.repoDir, ['add', '--all']);
    await git(real.clone.state.repoDir, ['commit', '--message', 'cms: save']);
  }

  const remoteHead = async (real: Real): Promise<string> =>
    (await git(real.clone.config.remote, ['rev-parse', 'main'])).trim();

  // The sha of `ref` in the CMS's clone.
  const headOf = async (real: Real, ref: string): Promise<string> =>
    (await git(real.clone.state.repoDir, ['rev-parse', ref])).trim();

  // Pushes a change to Ana's file from a second clone, as an upstream edit: returns the new origin tip.
  async function pushAna(real: Real, otherRoot: string): Promise<string> {
    const upstream = join(otherRoot, 'upstream');
    await cloneRemote(real.clone.config.remote, upstream);
    // The site folder is a folder of the repo, so the file's path in the repo starts with it.
    const file = join(
      relative(real.clone.state.repoDir, real.clone.state.siteFolder),
      ANA,
    );
    const ana = JSON.parse(
      await readFile(join(real.clone.state.siteFolder, ANA), 'utf8'),
    );
    return commitAndPush(
      upstream,
      { [file]: `${JSON.stringify({ ...ana, name: 'Ana T.' }, null, 2)}\n` },
      'upstream: rename Ana',
    );
  }

  it('with the builder off, a sync that finds code only logs it', async () => {
    const real = await started('flag');
    try {
      await expect(real.running.syncNow()).resolves.toMatchObject({
        kind: 'synced',
        change: 'code',
      });
      expect(real.h.log.info).toHaveBeenCalledWith(
        'A sync found a code change, but the builder is off',
      );
      expect(real.builder).not.toHaveBeenCalled();
    } finally {
      await real.stop();
    }
  });

  it('an /api call starts the poll loop, which then syncs on its own, one interval later', async () => {
    const real = await started('flag', 1);
    try {
      const base = `http://127.0.0.1:${portOfServer(real.running.server)}`;
      // The call is the first activity: no sync has run yet, so the status has no lastSync.
      const first = await fetchLocal(`${base}/api/status`);
      expect(await first.json()).toMatchObject({ lastSync: null });
      // The loop's sync finds the upstream code change of the fixture, and logs it as the builder-off message.
      await vi.waitFor(
        () =>
          expect(real.h.log.info).toHaveBeenCalledWith(
            'A sync found a code change, but the builder is off',
          ),
        { timeout: 5_000 },
      );
      const later = await fetchLocal(`${base}/api/status`);
      expect(await later.json()).toMatchObject({
        lastSync: expect.any(String),
        syncError: null,
      });
    } finally {
      await real.stop();
    }
  });

  it('a first build that fails, then an upstream change: one build of the new HEAD, and the failed commit is not built again', async () => {
    const real = await started('first', 1);
    const otherRoot = await makeTestRoot();
    try {
      const base = `http://127.0.0.1:${portOfServer(real.running.server)}`;
      // The first start builds origin's tip, and the build fails: there is no bundle and no node.
      await vi.waitFor(() => expect(real.builder).toHaveBeenCalledTimes(1), {
        timeout: 5_000,
      });
      const builds = vi.mocked(real.builder);
      const failed = builds.mock.calls[0]?.[0]?.commit;
      const pushed = await pushAna(real, otherRoot);
      // The first call starts the loop; its sync one interval later finds the change and asks for one build of the new HEAD.
      await fetchLocal(`${base}/api/status`);
      await vi.waitFor(() => expect(real.builder).toHaveBeenCalledTimes(2), {
        timeout: 5_000,
      });
      // The new HEAD is origin's tip, so its failure is the tip's and it is not built again to tell. The commit that failed
      // first is not built again either.
      expect(builds.mock.calls.map(([job]) => job.commit)).toEqual([
        failed,
        pushed,
      ]);
      // Origin does not move again, so the loop asks for no more builds.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(real.builder).toHaveBeenCalledTimes(2);
    } finally {
      await real.stop();
      await removeTestRoot(otherRoot);
    }
  });

  it('a content-only upstream change with a node ready: the poll syncs it on its own, and asks for no build', async () => {
    const real = await started('seeded', 1);
    const otherRoot = await makeTestRoot();
    try {
      const base = `http://127.0.0.1:${portOfServer(real.running.server)}`;
      const pushed = await pushAna(real, otherRoot);
      // The first call starts the loop; one interval later its sync moves cms/work to the pushed commit.
      await fetchLocal(`${base}/api/status`);
      await vi.waitFor(
        async () => expect(await headOf(real, 'cms/work')).toBe(pushed),
        { timeout: 5_000 },
      );
      // The loop's check of the node runs just after the sync; one more interval covers it.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(real.builder).not.toHaveBeenCalled();
    } finally {
      await real.stop();
      await removeTestRoot(otherRoot);
    }
  });

  it('a content-only upstream change with no node serving: the poll asks for one build of the new HEAD, and records its failure', async () => {
    const real = await started('seeded', 1, 'stopped');
    const otherRoot = await makeTestRoot();
    try {
      const base = `http://127.0.0.1:${portOfServer(real.running.server)}`;
      const pushed = await pushAna(real, otherRoot);
      await fetchLocal(`${base}/api/status`);
      // The builder fails every build here. With no saves the new HEAD is origin's tip, so the one build says whose failure
      // it is.
      await vi.waitFor(
        async () => {
          const status = await fetchLocal(`${base}/api/status`);
          expect(await status.json()).toMatchObject({
            errors: { upstreamBuildFailed: { sha: pushed } },
          });
        },
        { timeout: 5_000 },
      );
      expect(
        vi.mocked(real.builder).mock.calls.map(([job]) => job.commit),
      ).toEqual([pushed]);
      // Origin does not move again, so the loop asks for no more builds.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(real.builder).toHaveBeenCalledTimes(1);
    } finally {
      await real.stop();
      await removeTestRoot(otherRoot);
    }
  });

  it('with the builder on, a sync that finds code asks for a build, and logs nothing about the builder being off', async () => {
    const real = await started('state');
    try {
      await expect(real.running.syncNow()).resolves.toMatchObject({
        kind: 'synced',
        change: 'code',
      });
      await vi.waitFor(() =>
        expect(real.h.log.info).toHaveBeenCalledWith('A build was asked for', {
          reason: 'sync-code',
        }),
      );
      expect(real.h.log.info).not.toHaveBeenCalledWith(
        'A sync found a code change, but the builder is off',
      );
    } finally {
      await real.stop();
    }
  });

  it('builds on the first start against origin/<branch>: the state records the origin tip as the base', async () => {
    // No state file: the first start builds. The fake builder passes, so the lifecycle swaps and writes the state.
    const root = await makeTestRoot();
    const clone = await saveRepoIn(root);
    const builder = Object.assign(
      vi.fn(
        async (job: BuildJob): Promise<BuildResult> => ({
          bundleId: job.bundleId,
          dir: join(root, 'bundles', job.bundleId),
          ok: true,
          firstError: null,
        }),
      ),
      { stop: vi.fn(() => Promise.resolve()) },
    );
    const h = harness({
      config: {
        ...clone.config,
        origins: { cms: CMS_ORIGIN, preview: PREVIEW_ORIGIN },
      },
      repoState: clone.state,
      builder,
    });
    const running = await run([join(root, 'cms.config.ts')], {}, h.deps);
    try {
      const tip = (
        await git(clone.state.repoDir, ['rev-parse', 'origin/main'])
      ).trim();
      await vi.waitFor(
        async () => {
          const text = await readFile(
            join(root, '.cms', clone.config.site, 'state.json'),
            'utf8',
          );
          expect(JSON.parse(text).current.baseCommit).toBe(tip);
        },
        { timeout: 5_000 },
      );
    } finally {
      await running.stop();
      await removeTestRoot(root);
    }
  });

  it('with the builder off, a publish goes through: no wait for builds, the commit is on the remote, and the missing rebuild is logged', async () => {
    const real = await started('flag');
    try {
      await saveAna(real);
      const appDeps = vi.mocked(real.h.deps.startServer).mock.calls[0]?.[0];
      const answer = await appDeps?.publish?.publish(AUTHOR);
      const head = await remoteHead(real);
      expect(answer).toStrictEqual({
        status: 200,
        body: { commit: head, overwritten: [], renamed: [] },
      });
      expect(real.bearers).toStrictEqual([
        `Bearer ${SECRETS.previewInternalSecret}`,
      ]);
      expect(real.h.log.info).toHaveBeenCalledWith(
        'A publish finished, but the builder is off',
      );
    } finally {
      await real.stop();
    }
  });

  it('with the builder on, a publish asks for the build of the pushed commit, and does not log that the builder is off', async () => {
    // Under `never` no candidate is built, so the publish takes the path and asks for the build after the push.
    const real = await started('state', undefined, undefined, 'never');
    try {
      await saveAna(real);
      const appDeps = vi.mocked(real.h.deps.startServer).mock.calls[0]?.[0];
      const answer = await appDeps?.publish?.publish(AUTHOR);
      expect(answer).toMatchObject({ status: 200 });
      const head = await remoteHead(real);
      expect(answer).toMatchObject({ body: { commit: head } });
      await vi.waitFor(() =>
        expect(real.h.log.info).toHaveBeenCalledWith('A build was asked for', {
          reason: 'publish',
        }),
      );
      // The build of the publish reads cms/work, which is the pushed commit.
      await vi.waitFor(() =>
        expect(vi.mocked(real.builder).mock.calls.at(-1)?.[0].commit).toBe(
          head,
        ),
      );
      expect(real.h.log.info).not.toHaveBeenCalledWith(
        'A publish finished, but the builder is off',
      );
    } finally {
      await real.stop();
    }
  });

  it('with the builder on and the default check, a changeset the check cannot tell about builds the candidate first: its failed build answers 424 and pushes nothing', async () => {
    const real = await started('state');
    try {
      await saveAna(real);
      const before = await remoteHead(real);
      // The origin tip builds, so the upstream is not broken: the check runs, and the candidate is the build that fails.
      const tip = (
        await git(real.clone.state.repoDir, ['rev-parse', 'origin/main'])
      ).trim();
      vi.mocked(real.builder).mockImplementation(
        async (job: BuildJob): Promise<BuildResult> =>
          job.commit === tip
            ? {
                bundleId: job.bundleId,
                dir: job.bundleId,
                ok: true,
                firstError: null,
              }
            : {
                bundleId: job.bundleId,
                dir: job.bundleId,
                ok: false,
                firstError: { file: null, message: 'no build in this test' },
              },
      );
      const appDeps = vi.mocked(real.h.deps.startServer).mock.calls[0]?.[0];
      expect(await appDeps?.publish?.publish(AUTHOR)).toStrictEqual({
        status: 424,
        body: {
          error: 'build-failed',
          message: 'The candidate did not build, so nothing was published.',
          firstError: 'no build in this test',
        },
      });
      expect(await remoteHead(real)).toBe(before);
    } finally {
      await real.stop();
    }
  });
});

/** The URL of the preview node's port, where the CMS calls the node. Only a string: the calls are stubbed, no socket is opened. */
const PREVIEW_NODE_URL = 'http://127.0.0.1:4401';

/** What the stand-in for the preview node answers a warm call with: the mode it holds, no mode while undecided, or no answer. */
type NodeAnswer = 'shared' | 'fresh' | null | 'down';

/** The window in which a warm-up is not repeated: the default idle time (15 minutes) less the margin of a minute. */
const WINDOW_MS = 14 * 60_000;

/**
 * A stand-in for the preview node, for the calls the CMS makes to it through the global fetch. A warm call gets `node.answer`,
 * and every call is recorded in `node.calls`. Requests to any other URL go to the real fetch.
 */
function stubPreviewNode(initial: NodeAnswer): {
  answer: NodeAnswer;
  calls: string[];
} {
  const node: { answer: NodeAnswer; calls: string[] } = {
    answer: initial,
    calls: [],
  };
  const real = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith(PREVIEW_NODE_URL)) return real(input, init);
      node.calls.push(url.slice(PREVIEW_NODE_URL.length));
      if (node.answer === 'down')
        return Promise.reject(new TypeError('fetch failed'));
      const headers =
        node.answer === null
          ? {}
          : { 'x-avc-render-mode': node.answer, 'x-avc-render-spares': '2' };
      // A validate gets its valid answer, which is 200 with a body; a warm call gets 204.
      if (url.endsWith('/__preview/validate')) {
        return Promise.resolve(
          new Response(JSON.stringify({ valid: true }), {
            status: 200,
            headers,
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 204, headers }));
    },
  );
  return node;
}

/** A port that is free now: the CMS listens on it, so the route's Host check, which names origins.cms, takes the request. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) =>
    probe.listen(0, '127.0.0.1', () => resolve()),
  );
  const port = portOfServer(probe);
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/** A harness whose CMS is configured for `port` and listens on it. */
function cmsOn(
  port: number,
  options: Parameters<typeof harness>[0] = {},
): ReturnType<typeof harness> {
  const base = configOf();
  const h = harness({
    ...options,
    config: {
      ...base,
      origins: { cms: `http://127.0.0.1:${port}`, preview: PREVIEW_ORIGIN },
    },
  });
  h.deps.startServer = vi.fn(async (appDeps: AppDeps) => listen(appDeps, port));
  return h;
}

/** GET /api/preview-url for a page, with the Host the route accepts. Answers the status. */
async function requestPreviewUrl(base: string, port: number): Promise<number> {
  const response = await fetchLocal(`${base}/api/preview-url?path=%2F`, {
    headers: { host: `127.0.0.1:${port}` },
  });
  return response.status;
}

/** The preview client of the save, as run() gave the server it. */
function savePreviewOf(
  h: ReturnType<typeof harness>,
): NonNullable<AppDeps['save']>['preview'] {
  const call = vi.mocked(h.deps.startServer).mock.calls[0];
  const preview = call?.[0].save?.preview;
  if (preview === undefined)
    throw new Error('the server was not started with the save');
  return preview;
}

/** The render mode GET /api/status shows. */
async function modeOf(base: string): Promise<string> {
  const body = (await (await fetchLocal(`${base}/api/status`)).json()) as {
    renderMode: string;
  };
  return body.renderMode;
}

/** Sets what the supervisor reports for the node. A new `launches` is a restart, even on the same bundle. */
function setNodeStatus(
  h: ReturnType<typeof harness>,
  state: ReturnType<Supervisor['status']>['state'],
  bundleId: string | null,
  launches = 1,
): void {
  vi.mocked(h.supervisor.status).mockReturnValue({
    state,
    port: 4401,
    bundleId,
    launches,
    failures: 0,
    error: null,
  });
}

describe('run: the render mode through the preview node', () => {
  beforeEach(() => {
    // The clock moves only when a test moves it: the warm-up window is measured on it.
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Ends the node for the rest of the test, so a poll that is still due stops without a call. */
  function endNode(h: ReturnType<typeof harness>): void {
    setNodeStatus(h, 'stopped', null);
  }

  it('the status shows the mode the node answered in, and undecided once the node is not ready or runs another bundle', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(node.calls).toEqual(['/__preview/warm']);
      expect(await modeOf(base)).toBe('shared');
      // Ready on the bundle that answered: the answer still holds.
      expect(await modeOf(base)).toBe('shared');
      // The node stops: the mode it held is not known now.
      setNodeStatus(h, 'stopped', null);
      expect(await modeOf(base)).toBe('auto (checking)');
      // Ready again, and the next preview URL warms the node: its answer is the mode.
      node.answer = 'shared';
      setNodeStatus(h, 'ready', null);
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // Ready on another bundle: the answer was for the bundle before.
      setNodeStatus(h, 'ready', 'bundle-2');
      expect(await modeOf(base)).toBe('auto (checking)');
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('a warm answer records the mode it carries, and an answer without one makes the status undecided', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      node.answer = null;
      vi.setSystemTime(Date.now() + WINDOW_MS + 1_000);
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('auto (checking)');
      node.answer = 'fresh';
      vi.setSystemTime(Date.now() + WINDOW_MS + 1_000);
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('fresh');
      expect(node.calls).toHaveLength(3);
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('after a new bundle, the next preview URL warms the node again inside the window, and the poll asks until the node decides', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // Inside the window, with nothing changed, the preview URL does not warm again.
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(node.calls).toHaveLength(1);
      // A rebuild: another bundle runs. The status sees it, and the next preview URL warms the new node inside the window.
      setNodeStatus(h, 'ready', 'bundle-2');
      expect(await modeOf(base)).toBe('auto (checking)');
      node.answer = null;
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(node.calls).toHaveLength(2);
      // Its answer carries no mode yet: the poll asks again every 2 s, until the node decides.
      await vi.waitFor(() => expect(node.calls).toHaveLength(3), {
        timeout: 5_000,
      });
      node.answer = 'shared';
      await vi.waitFor(() => expect(node.calls).toHaveLength(4), {
        timeout: 5_000,
      });
      expect(await modeOf(base)).toBe('shared');
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('after the mode poll has finished, a rebuild restarts it with no preview request, and so does a node that left ready and came back', async () => {
    const port = await freePort();
    const node = stubPreviewNode(null);
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      // The first preview: undecided, so the poll starts, and it ends when the node decides.
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('auto (checking)');
      await vi.waitFor(() => expect(node.calls).toHaveLength(2), {
        timeout: 5_000,
      });
      node.answer = 'shared';
      await vi.waitFor(() => expect(node.calls).toHaveLength(3), {
        timeout: 5_000,
      });
      expect(await modeOf(base)).toBe('shared');

      // A rebuild swaps the bundle. No preview is requested: the status sees the new bundle, and the poll asks the new node.
      node.answer = null;
      setNodeStatus(h, 'ready', 'bundle-2');
      expect(await modeOf(base)).toBe('auto (checking)');
      await vi.waitFor(() => expect(node.calls).toHaveLength(4), {
        timeout: 5_000,
      });
      node.answer = 'fresh';
      await vi.waitFor(() => expect(node.calls).toHaveLength(5), {
        timeout: 5_000,
      });
      expect(await modeOf(base)).toBe('fresh');

      // The node leaves ready and comes back on the same bundle: the same restart, with no preview requested.
      setNodeStatus(h, 'stopped', 'bundle-2');
      expect(await modeOf(base)).toBe('auto (checking)');
      node.answer = null;
      setNodeStatus(h, 'ready', 'bundle-2');
      expect(await modeOf(base)).toBe('auto (checking)');
      await vi.waitFor(() => expect(node.calls).toHaveLength(6), {
        timeout: 5_000,
      });
      node.answer = 'shared';
      await vi.waitFor(() => expect(node.calls).toHaveLength(7), {
        timeout: 5_000,
      });
      expect(await modeOf(base)).toBe('shared');
      // Decided, the poll is over: no further call comes.
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(node.calls).toHaveLength(7);
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('a warm-up that is due after the window clears a mode the node may no longer hold', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // One second short of the window: nothing is due, and the mode stays.
      vi.setSystemTime(Date.now() + WINDOW_MS - 1_000);
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(node.calls).toHaveLength(1);
      expect(await modeOf(base)).toBe('shared');
      // The window has passed and the node is down: the warm-up is due, so the mode it held is not shown.
      node.answer = 'down';
      vi.setSystemTime(Date.now() + 2_000);
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(node.calls).toHaveLength(2);
      expect(await modeOf(base)).toBe('auto (checking)');
    } finally {
      endNode(h);
      await running.stop();
    }
  });
  it.each(['shared', 'fresh'] as const)(
    'under a configured %s mode, a node that changes bundle starts no poll and warms no node: the status shows the configured mode',
    async (mode) => {
      const port = await freePort();
      const node = stubPreviewNode('shared');
      const h = cmsOn(port, {
        renderIsolation: { mode, spares: 2, idleMinutes: 15 },
      });
      const running = await run(['site/cms.config.ts'], {}, h.deps);
      const base = `http://127.0.0.1:${port}`;
      try {
        expect(await modeOf(base)).toBe(mode);
        // The node changes bundle: the status sees it, and the configured mode is what it shows.
        setNodeStatus(h, 'ready', 'bundle-2');
        expect(await modeOf(base)).toBe(mode);
        // The poll would ask within 2 s, and a status read never warms the node: no call comes.
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        expect(await modeOf(base)).toBe(mode);
        expect(node.calls).toEqual([]);
      } finally {
        endNode(h);
        await running.stop();
      }
    },
  );
  it('a headerless validate answer from the same node keeps a decided mode, and starts no poll', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // A save checked while the node was still deciding comes back with no mode, from the same node: the mode it decided stays.
      node.answer = null;
      await savePreviewOf(h).validate({}, {});
      expect(await modeOf(base)).toBe('shared');
      // Nothing is undecided, so no poll asks the node again.
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(node.calls).toEqual(['/__preview/warm', '/__preview/validate']);
      expect(await modeOf(base)).toBe('shared');
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('a restart on the same bundle between two status reads clears the decided mode, and the poll asks the new node again', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // The node restarts on the bundle it runs: another process, so the mode the last one held is not known.
      setNodeStatus(h, 'ready', null, 2);
      expect(await modeOf(base)).toBe('auto (checking)');
      // The poll asks the new node, and the status shows what it decides.
      node.answer = 'fresh';
      await vi.waitFor(() => expect(node.calls).toHaveLength(2), {
        timeout: 5_000,
      });
      await vi.waitFor(async () => expect(await modeOf(base)).toBe('fresh'), {
        timeout: 5_000,
      });
    } finally {
      endNode(h);
      await running.stop();
    }
  });

  it('a headerless validate answer after a bundle change shows undecided', async () => {
    const port = await freePort();
    const node = stubPreviewNode('shared');
    const h = cmsOn(port);
    const running = await run(['site/cms.config.ts'], {}, h.deps);
    const base = `http://127.0.0.1:${port}`;
    try {
      expect(await requestPreviewUrl(base, port)).toBe(200);
      expect(await modeOf(base)).toBe('shared');
      // The node runs another bundle, and a save checked on it comes back with no mode: the mode the old bundle decided is not kept.
      setNodeStatus(h, 'ready', 'bundle-2');
      node.answer = null;
      await savePreviewOf(h).validate({}, {});
      expect(await modeOf(base)).toBe('auto (checking)');
    } finally {
      endNode(h);
      await running.stop();
    }
  });
});
