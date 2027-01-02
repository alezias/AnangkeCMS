// The start code of cms-server. It reads the config and the secrets, makes the repo ready,
// listens on the CMS port (in hosted mode: the one public port, for both hosts), then starts the preview node on the bundle. main.ts calls run(); every outside
// call is a field of RunDeps, and the real one is the default, so a test can replace any of them.
import type { Server } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import type { RenderIsolationSettings } from 'preview-contract';
import { createOidcProvider } from './auth/oidc.ts';
import { type AuthStore, openAuthStore } from './auth/store.ts';
import {
  type BundleSource,
  directoryBundleSource,
  stateBundleSource,
} from './bundle/source.ts';
import { createBundleStore } from './bundle/store.ts';
import { checkDataDir } from './config/data-dir.ts';
import {
  type AuthMode,
  areSameSite,
  type CheckDataDir,
  type ConfigOverrides,
  type HostedDeployment,
  PREVIEW_NODE_PORT,
  readDeployment,
  signInProblem,
  unreportedError,
} from './config/deployment.ts';
import { describeError } from './config/describe-error.ts';
import { loadConfig } from './config/load.ts';
import type { OidcSettings } from './config/oidc.ts';
import { type CmsConfig, originsShareHost } from './config/schema.ts';
import { type Env, loadSecrets, type Secrets } from './config/secrets.ts';
import { type EditorDist, openEditorDist } from './editor/dist.ts';
import { type Backup, createBackup } from './git/backup.ts';
import {
  type GitCredential,
  openGitCredential,
  readGitCredential,
  withCredential,
} from './git/credential.ts';
import { realExec } from './git/exec.ts';
import { openRepo, type Repo } from './git/ops.ts';
import {
  type EnsureRepoOptions,
  ensureRepo,
  identityOf,
  type RepoState,
} from './git/repo.ts';
import type { AppDeps } from './http/app.ts';
import { createRequests, type Requests } from './http/requests.ts';
import { type Logger, logger } from './log.ts';
import { createAddressBooks } from './preview/address-book.ts';
import {
  type BuildCommitOptions,
  type Builder,
  createBuilder,
} from './preview/build-commit.ts';
import {
  type BundleLifecycle,
  createBundleLifecycle,
} from './preview/bundle-lifecycle.ts';
import { createPreviewClient } from './preview/client.ts';
import { checkAstroResolves } from './preview/dependencies.ts';
import {
  installedHash,
  packageChangeText,
  packagesChanged,
} from './preview/installed-packages.ts';
import { missingPackages } from './preview/missing-packages.ts';
import { createModePoll } from './preview/mode-poll.ts';
import { createWarmUp } from './preview/preview-url.ts';
import { createRenderModeTracker } from './preview/render-mode.ts';
import {
  openSiteUser,
  type SiteUser,
  type SiteUserFound,
} from './preview/site-user.ts';
import {
  createStateStore,
  readState,
  type StateStore,
} from './preview/state.ts';
import { createStatus } from './preview/status.ts';
import {
  createSupervisor,
  type Supervisor,
  type SupervisorOptions,
} from './preview/supervisor.ts';
import {
  type SweepOptions,
  type SweepResult,
  sweepLeftovers,
} from './preview/sweep.ts';
import type { MediaFiles } from './save/context.ts';
import { createDeleteGuard } from './save/delete-guard.ts';
import { type PreviewSide, startServer } from './server.ts';
import { lockServer, type ServerLock } from './server-lock.ts';
import { readReloadPages } from './site/reload-pages.ts';
import { readRenderIsolation } from './site/render-isolation.ts';
import { readVersions } from './site/versions.ts';
import { createStop, type StopStep } from './stop.ts';
import { createPollLoop, type PollLoop } from './sync/poll.ts';
import { type Builds, createPublish } from './sync/publish.ts';
import { createPublishGate } from './sync/publish-gate.ts';
import { createSync, type SyncNowOutcome } from './sync/sync.ts';

/** The arguments of the start. `bundleDir` is the renderer's build folder (its `manifest/` holds the five files). */
export interface StartArgs {
  readonly configPath: string;
  readonly bundleDir: string | undefined;
}

/** What run() returned: the server, the preview supervisor, the stop that takes both down, and the sync. */
export interface Running {
  readonly server: Server;
  readonly supervisor: Supervisor;
  /**
   * Refuses new writes, waits for the requests and the sync that run, then closes the server, the builds, the backup and
   * the preview node, and frees the data folder. Rejects when that passes its limit. Later calls wait for the first one's
   * result.
   */
  stop(): Promise<void>;
  /** One sync under the repo lock. The poll loop calls it, and a test can call it too. */
  readonly syncNow: () => Promise<SyncNowOutcome>;
}

/** Every outside call of the start. `realDeps` holds the real ones. */
export interface RunDeps {
  loadConfig: (path: string, overrides?: ConfigOverrides) => Promise<CmsConfig>;
  /** Whether DATA_DIR can hold the state, for hosted mode. */
  checkDataDir: CheckDataDir;
  /** Takes the lock of a data folder, for hosted mode. */
  lockServer: (folder: string) => Promise<ServerLock>;
  /** The second user of the container image, for hosted mode. */
  openSiteUser: (env: Env) => SiteUserFound;
  loadSecrets: (dir: string, env: Env) => Promise<Secrets>;
  /** Opens the accounts of a site folder, for a server with a sign-in. */
  openAuthStore: (folder: string) => Promise<AuthStore>;
  ensureRepo: (options: EnsureRepoOptions) => Promise<RepoState>;
  /** The built editor (cms-editor/dist/). Rejects with the build command when it is missing. */
  openEditorDist: () => Promise<EditorDist>;
  directoryBundleSource: (dir: string) => BundleSource;
  sweepLeftovers: (options: SweepOptions) => Promise<SweepResult>;
  checkAstroResolves: (siteFolder: string, hostedFolder?: string) => string;
  createBuilder: (options: BuildCommitOptions) => Builder;
  startServer: (
    deps: AppDeps,
    port: number,
    preview?: PreviewSide,
  ) => Promise<Server>;
  /** The loopback port of the preview node in hosted mode, where the origins do not name it. */
  previewNodePort: number;
  createSupervisor: (options: SupervisorOptions) => Supervisor;
  /** The render isolation settings of the site config file. */
  readRenderIsolation: (file: string) => Promise<RenderIsolationSettings>;
  /** The pages of the site config file that reload instead of patch. */
  readReloadPages: (file: string) => Promise<string[]>;
  logger: Logger;
  /** The limit of the whole stop; `STOP_LIMIT_MS` when unset. */
  stopLimitMs?: number;
}

export const realDeps: RunDeps = {
  loadConfig,
  checkDataDir: (path) => checkDataDir(path),
  lockServer,
  openSiteUser: (env) => openSiteUser(env),
  loadSecrets,
  openAuthStore: (folder) => openAuthStore(folder),
  ensureRepo,
  openEditorDist: () => openEditorDist(),
  directoryBundleSource,
  sweepLeftovers,
  checkAstroResolves,
  createBuilder,
  startServer,
  previewNodePort: PREVIEW_NODE_PORT,
  createSupervisor,
  readRenderIsolation,
  readReloadPages,
  logger,
};

const ONE_USER =
  "The site's code runs as the user of the server, so it can read the git credential and the saved secrets: this container has no usable second user, or not the rights to switch to it";
const USAGE = 'Usage: node src/main.ts [config-file] [--bundle <folder>]';
const DEFAULT_CONFIG = 'cms.config.ts';
const NO_SIGN_IN =
  'There is no sign-in yet: anyone who can reach this server can edit and publish';

const TWO_SITES =
  'A browser takes the two public addresses for two sites, so the preview cannot show a picture that is not published yet: it asks for it without the session';

/** Reads the start arguments. The config file defaults to cms.config.ts in the working folder. */
export function parseArgs(argv: readonly string[]): StartArgs {
  const rest = [...argv];
  let configPath: string | undefined;
  let bundleDir: string | undefined;
  let arg = rest.shift();
  while (arg !== undefined) {
    if (arg === '--bundle') {
      const value = rest.shift();
      if (value === undefined || value.startsWith('-')) {
        throw new Error(`--bundle needs a folder. ${USAGE}`);
      }
      bundleDir = resolve(value);
    } else if (arg.startsWith('-') || configPath !== undefined) {
      throw new Error(`Unknown argument ${arg}. ${USAGE}`);
    } else {
      configPath = resolve(arg);
    }
    arg = rest.shift();
  }
  return {
    configPath: configPath ?? resolve(DEFAULT_CONFIG),
    bundleDir,
  };
}

/** The port of an origin such as `http://127.0.0.1:4400`. A missing or non-numeric port fails and names the setting. */
export function portOf(setting: string, origin: string): number {
  const text = /:(\d+)$/.exec(origin)?.[1];
  const port = text === undefined ? 0 : Number(text);
  if (port < 1 || port > 65535) {
    throw new Error(
      `${setting} must name a port, for example http://127.0.0.1:4400`,
    );
  }
  return port;
}

/** What a hosted start takes from the variables, beside the config. */
interface Hosted {
  readonly config: CmsConfig;
  /** The one public port. */
  readonly port: number;
  /** The folder that holds `.cms/`. */
  readonly dataDir: string;
  /** How people sign in. Undefined when the server has no sign-in. */
  readonly authMode: AuthMode | undefined;
  /** The sign-in provider. Undefined unless the mode is `oidc`. */
  readonly oidc: OidcSettings | undefined;
  /** The git credential of the variables. Undefined when none is set. */
  readonly credential: GitCredential | undefined;
}

/** The config with the variables over it, and the git credential. Rejects with every problem of the variables and of the merged config. */
async function loadHosted(
  deployment: HostedDeployment,
  configPath: string,
  env: Env,
  deps: RunDeps,
): Promise<Hosted> {
  const lines = deployment.problems.map((problem) => problem.message);
  let config: CmsConfig | undefined;
  try {
    config = await deps.loadConfig(configPath, deployment.overrides);
  } catch (error) {
    const rest = unreportedError(error, deployment.problems);
    if (rest !== undefined) lines.push(describeError(rest));
  }
  // A refused SITE_REPO leaves the file's remote in the config, which is not the one to check against.
  const refused = deployment.problems.some(
    ({ variable }) => variable === 'SITE_REPO',
  );
  const signIn =
    refused || config === undefined
      ? undefined
      : signInProblem(config.remote, Boolean(env.GIT_TOKEN));
  if (signIn !== undefined) lines.push(`remote ${signIn}`);
  const git = readGitCredential(env, refused ? undefined : config?.remote);
  lines.push(...git.problems.map((problem) => problem.message));
  const { port, dataDir, authMode, oidc } = deployment;
  if (
    lines.length > 0 ||
    config === undefined ||
    port === undefined ||
    dataDir === undefined
  )
    throw new Error(lines.join('\n'));
  // Resolved, so it has one spelling: a trailing separator would keep the problem report from finding it.
  const credential = git.spec && openGitCredential(git.spec);
  return {
    config,
    port,
    dataDir: resolve(dataDir),
    authMode,
    oidc,
    credential,
  };
}

/**
 * Starts cms-server: the config, the secrets, the repo, the editor page, the server on the CMS port,
 * then the preview node on the bundle. A failure before the server listens rejects with nothing left
 * running; a failure after it closes the server first.
 */
export async function run(
  argv: readonly string[],
  env: Env,
  deps: RunDeps = realDeps,
): Promise<Running> {
  let lock: ServerLock | undefined;
  const takeLock = async (folder: string): Promise<ServerLock> => {
    lock = await deps.lockServer(folder);
    return lock;
  };
  let accounts: AuthStore | undefined;
  const openAccounts = async (folder: string): Promise<AuthStore> => {
    accounts = await deps.openAuthStore(folder);
    return accounts;
  };
  try {
    return await start(argv, env, deps, takeLock, openAccounts);
  } catch (error) {
    accounts?.close();
    // A failed start holds nothing: a later one must get the lock.
    lock?.release();
    throw error;
  }
}

async function start(
  argv: readonly string[],
  env: Env,
  deps: RunDeps,
  takeLock: (folder: string) => Promise<ServerLock>,
  openAccounts: (folder: string) => Promise<AuthStore>,
): Promise<Running> {
  const args = parseArgs(argv);
  // First, so a start without `npm run build -w cms-editor` stops before the clone and the config work.
  const editorDist = await deps.openEditorDist();
  // Before anything is read or written for the site: a hosted start is checked here.
  const deployment = readDeployment(env, deps.checkDataDir);
  let hosted: Hosted | undefined;
  if (deployment.hosted) {
    hosted = await loadHosted(deployment, args.configPath, env, deps);
    if (hosted.authMode === undefined) deps.logger.warn(NO_SIGN_IN);
  } else if (deployment.ignored.length > 0)
    deps.logger.warn(
      'These variables are ignored: they count only when CMS_PUBLIC_URL or PREVIEW_PUBLIC_URL is set',
      { variables: deployment.ignored },
    );
  const config = hosted?.config ?? (await deps.loadConfig(args.configPath));
  // In hosted mode the origins are public addresses, so they do not name the ports.
  const cmsPort = hosted?.port ?? portOf('origins.cms', config.origins.cms);
  const previewPort =
    hosted === undefined
      ? portOf('origins.preview', config.origins.preview)
      : deps.previewNodePort;
  // Cookies ignore the port, so origins on one host share their cookies. The start goes on.
  if (originsShareHost(config.origins))
    deps.logger.warn(
      'origins.cms and origins.preview share a host, so cookies cannot tell the CMS from the preview: use two host names, such as cms.localhost and preview.localhost',
      { cms: config.origins.cms, preview: config.origins.preview },
    );
  if (
    hosted?.authMode !== undefined &&
    !areSameSite(config.origins.cms, config.origins.preview)
  )
    deps.logger.warn(TWO_SITES, {
      cms: config.origins.cms,
      preview: config.origins.preview,
    });
  // The paths in the config are relative to its folder. That folder also holds `.cms/`, except in hosted mode,
  // where DATA_DIR does.
  const configDir = dirname(args.configPath);
  const cmsDir = join(hosted?.dataDir ?? configDir, '.cms');
  const siteDir = join(cmsDir, config.site);
  // Before anything in the folder is read or written. A clean stop frees it last; otherwise the end of the process does.
  const lock = hosted && (await takeLock(siteDir));
  // Its files are closed to the site's code before any of that code runs.
  const siteUser = hosted && openedSiteUser(deps, env);
  if (hosted !== undefined) await siteUser?.closeState(hosted.dataDir, siteDir);
  const accounts =
    hosted?.authMode === undefined ? undefined : await openAccounts(siteDir);
  const secrets = await deps.loadSecrets(siteDir, env);
  // With a credential, the clone, every fetch and every push go through it.
  const credential = hosted?.credential;
  const git = credential && {
    exec: withCredential(realExec, credential),
    signIn: credential.variable,
  };
  const repo = await deps.ensureRepo({
    config,
    cmsDir,
    log: deps.logger,
    // With the lock held no other server uses the clone, so a lock file of git is from one that died.
    removeLeftoverLocks: lock !== undefined,
    // A hosted data folder can be lost, so the saved work is backed up to the remote.
    backup: hosted !== undefined,
    ...git,
  });
  // One set of repo operations per start, so the lock covers every save of this start.
  const clone = openRepo({ config, cmsDir, state: repo, ...git });
  const backup =
    repo.backup &&
    createBackup({
      repoDir: repo.repoDir,
      site: config.site,
      remote: config.remote,
      found: repo.backup,
      log: deps.logger,
      ...git,
    });
  // Every writer takes the lock through this one, so each change of cms/work is backed up.
  const openedRepo = backup?.over(clone) ?? clone;
  const reloadPaths = await deps.readReloadPages(
    resolve(configDir, config.previewSiteConfig),
  );
  const supervisor = deps.createSupervisor({
    port: previewPort,
    site: config.site,
    editorOrigin: config.origins.cms,
    secrets,
    siteUser,
    siteConfig: resolve(configDir, config.previewSiteConfig),
    siteFolder: repo.siteFolder,
    reloadPaths,
    // In hosted mode the node's port is not a setting, so the message for a taken port must not offer one.
    fixedPort: hosted !== undefined,
  });
  // The builder is on unless --bundle names a folder. With --bundle there is no lifecycle: no trigger runs.
  // The render isolation settings of the site config, which the node reads too.
  const renderIsolation = await deps.readRenderIsolation(
    resolve(configDir, config.previewSiteConfig),
  );
  const renderMode = createRenderModeTracker(renderIsolation.mode);
  // The bundle of the node that gave the last answer about the mode. A node that is not ready, or runs another bundle, has no
  // mode the status may still show as decided: under auto it shows as checking until that node answers.
  let modeBundle: string | null = null;
  // The node as the last status read saw it. A change of it (leaving ready, coming back, another bundle) makes the node's
  // next warm-up due and restarts the mode poll, so the status does not stay checking once the poll has finished. The first
  // read is the baseline.
  let seenNode: string | null = null;
  // The launch count tells a restart on the same bundle apart: that node is another process, so its mode is not known.
  const nodeKeyOf = (): string => {
    const node = supervisor.status();
    return `${node.state} ${node.bundleId ?? ''} ${node.launches}`;
  };
  // The node a decided mode was read from. A headerless answer from that same node keeps the mode: a save that was checked
  // while the node was still deciding can come back after the node decided, with no header.
  let decidedNode: string | null = null;
  // The mode becomes undecided: the node is not known to hold the mode any more.
  const clearMode = (): void => {
    renderMode.undecided();
    decidedNode = null;
  };
  const status = createStatus({
    builder: args.bundleDir === undefined ? 'on' : 'off',
    node: () => supervisor.status(),
    renderMode: () => {
      const node = supervisor.status();
      const seen = nodeKeyOf();
      const changed = seenNode !== null && seen !== seenNode;
      seenNode = seen;
      if (changed || node.state !== 'ready' || node.bundleId !== modeBundle) {
        clearMode();
        // The node's session is gone or another node runs: the warm-up is due, so the next warm asks the node again.
        warmUp.expire();
      }
      if (changed) modePoll.start();
      return renderMode.current();
    },
    renderSpares: () => renderMode.spares(),
    changedPaths: () => openedRepo.changedPaths(),
    overwrittenSince: () => openedRepo.overwrittenSince(),
    ...(backup && { backup: backup.status }),
  });
  // The publish gate: one per app, shared by the saves, the poll loop and the publish.
  const gate = createPublishGate({ status });
  const bundlesDir = join(siteDir, 'bundles');
  let source: BundleSource;
  let lifecycle: BundleLifecycle | undefined;
  if (args.bundleDir !== undefined) {
    source = deps.directoryBundleSource(join(args.bundleDir, 'manifest'));
  } else {
    const store = await prepareBuilder(deps, {
      repo: openedRepo,
      cmsDir,
      site: config.site,
      siteFolder: repo.siteFolder,
      hostedFolder: hosted === undefined ? undefined : configDir,
      siteUser,
      stateFile: join(siteDir, 'state.json'),
    });
    // The served bundle is the one the state names, so a swap or a rollback changes what the source answers.
    source = stateBundleSource(
      bundlesDir,
      () => store.get().current?.bundleId ?? null,
    );
    const builder = deps.createBuilder({
      repo: openedRepo,
      cmsDir,
      site: config.site,
      siteDir: config.siteDir,
      siteConfig: resolve(configDir, config.previewSiteConfig),
      // Read when a build's collection runs: the served and last-good bundles, and those whose swap is still pending.
      keptBundles: () =>
        new Set([...store.keptBundles(), ...(lifecycle?.pendingSwaps() ?? [])]),
      log: deps.logger,
      siteUser,
      nodePid: () => supervisor.pid(),
      // A hosted install gets packages with a deploy, so a failed build says which ones it lacks.
      ...(hosted === undefined ? {} : { missingPackages }),
      packageChange: async (worktree, siteDir) =>
        (await packagesChanged(worktree, siteDir))
          ? packageChangeText(hosted !== undefined, args.configPath)
          : undefined,
    });
    lifecycle = createBundleLifecycle({
      repo: openedRepo,
      upstreamRef: `origin/${config.branch}`,
      build: builder,
      supervisor,
      state: store,
      status,
      bundlesDir,
      deleteFolder: siteUser?.deleteFolder,
      log: deps.logger,
      // The bundles are below the packages, as the clone is.
      readPackagesHash: () => installedHash(bundlesDir),
    });
  }
  // One delete guard per app: the saves and the sync share its index, so a sync's invalidate reaches the next save.
  const guard = createDeleteGuard();
  // A save that asks for a rebuild starts a build. With --bundle there is no builder, so it is only logged.
  const onRebuild = (): void => {
    if (lifecycle === undefined) {
      deps.logger.info('A save asked for a rebuild, but the builder is off');
    } else {
      void lifecycle.trigger('save-rebuild');
    }
  };
  // The sync routine. Its `sync-code` trigger is the lifecycle's, read when it fires; with --bundle there is no
  // lifecycle, so the trigger is only logged.
  const bundles = createBundleStore(source);
  const syncTrigger = (reason: 'sync-code', upstream: string): void => {
    if (lifecycle === undefined)
      deps.logger.info('A sync found a code change, but the builder is off');
    else void lifecycle.trigger(reason, upstream);
  };
  const sync = createSync({
    repo: openedRepo,
    bundles,
    guard,
    status,
    trigger: syncTrigger,
    gate,
  });
  // The poll loop: it syncs while an /api call was recent. While no node serves, a content-only change asks for a
  // build too (the failed-first-build recovery). With --bundle there is no builder, so there is nothing to recover.
  const poll = createPollLoop({
    syncNow: sync.syncNow,
    status,
    trigger: syncTrigger,
    nodeServes: () =>
      lifecycle === undefined || supervisor.status().state === 'ready',
    intervalMs: config.syncIntervalSeconds * 1000,
    log: deps.logger,
  });
  // The save's check and warm-up go to the node on the preview port, with the internal bearer.
  const preview = createPreviewClient({
    port: previewPort,
    secret: secrets.previewInternalSecret,
    nodeState: () => supervisor.status().state,
    status,
    onRenderMode: (mode, spares) => {
      // The answer is the node's word for the node as it is now, decided or not.
      const key = nodeKeyOf();
      modeBundle = supervisor.status().bundleId;
      seenNode = key;
      if (mode === null) {
        // A headerless answer from the node the mode was read from keeps the mode (see decidedNode).
        if (decidedNode !== key) clearMode();
        return;
      }
      renderMode.record(mode, spares);
      decidedNode = key;
    },
  });
  // While the node has not decided its render mode, the status polls it with warm calls (preview/mode-poll.ts).
  const modePoll = createModePoll({
    ask: (limitMs) => preview.warm(limitMs),
    current: () => renderMode.current(),
    active: () => supervisor.status().state === 'ready',
    log: deps.logger,
  });
  // The node's warm-up, for the preview URL: a call warms the node when the warm-up is due, and the poll follows an undecided answer.
  const warmUp = createWarmUp({
    warm: async () => {
      await preview.warm();
      modePoll.start();
    },
    now: () => Date.now(),
    // The node ends its editing session after this much idle time, the same site setting it reads.
    idleMs: renderIsolation.idleMinutes * 60_000,
    due: () => clearMode(),
    log: deps.logger,
  });
  const media: MediaFiles = {
    stagingDir: join(siteDir, 'staging'),
    mediaFile: join(siteDir, 'media.json'),
    cmsOrigin: config.origins.cms,
  };
  // Publish waits for the lifecycle's builds, and asks it for a candidate. With --bundle there are none: the
  // publish gets `builderOn: false`, so it never asks for a candidate, and these answers are not read.
  const builds: Builds = lifecycle ?? {
    busy: () => false,
    stopped: () => false,
    waitForIdle: () => Promise.resolve(true),
    buildCandidate: () =>
      Promise.resolve({
        kind: 'failed',
        error: 'The builder is off, so no candidate is built',
        page: null,
      }),
    adopt: () => Promise.resolve(false),
    afterAdopt: () => Promise.resolve(),
    discard: () => Promise.resolve(),
  };
  const publish = createPublish({
    repo: openedRepo,
    bundles,
    siteFolder: repo.siteFolder,
    config,
    preview,
    media,
    guard,
    syncLocked: sync.syncLocked,
    status,
    builds,
    gate,
    builderOn: lifecycle !== undefined,
    trigger: (reason) => {
      if (lifecycle === undefined)
        deps.logger.info('A publish finished, but the builder is off');
      else void lifecycle.trigger(reason);
    },
    log: deps.logger,
  });
  // The actor of every request: the commit author from git.author, the same for each request of this start.
  const actor = identityOf(config.git.author);
  // The versions GET /api/site and GET /api/diagnostics report, read once: the root package and the site's Astro.
  const versions = await readVersions(repo.siteFolder);
  const requests = createRequests();
  const appDeps: AppDeps = {
    requests,
    requestLog: deps.logger,
    collections: config.collections,
    editor: {
      dist: editorDist,
      siteName: config.site,
      previewOrigin: config.origins.preview,
    },
    media,
    publicFolder: config.media.publicFolder,
    cmsOrigin: config.origins.cms,
    actor,
    signIn: accounts && {
      store: accounts,
      log: deps.logger,
      siteName: config.site,
      // Not asked before someone signs in, so the server starts while the provider is down.
      provider:
        hosted?.oidc &&
        createOidcProvider({
          settings: hosted.oidc,
          cmsOrigin: config.origins.cms,
        }),
    },
    // GET /healthz and /readyz. The server listens only after the clone is made ready, so the node is what is left.
    health: { ready: () => supervisor.status().state === 'ready' },
    // GET /api/site: the name, the preview origin, the versions and the pages that reload.
    site: {
      site: config.site,
      previewOrigin: config.origins.preview,
      renderIsolation,
      versions,
      reloadPaths,
    },
    // GET /api/diagnostics: the scrubbed report. The preview secrets are never shown; the folder of cms.config.ts and DATA_DIR are `.`.
    diagnostics: {
      site: config.site,
      versions,
      renderIsolation,
      remote: config.remote,
      siteFolder: configDir,
      dataDir: hosted?.dataDir,
      secrets: [
        secrets.previewTokenSecret,
        secrets.previewInternalSecret,
        ...(credential?.secrets ?? []),
        ...(hosted?.oidc ? [hosted.oidc.clientSecret] : []),
      ],
      bundle: source,
      status,
    },
    bundle: bundles,
    // The repo's site folder (repoDir joined with the config's siteDir): where the bundle's document files are.
    workingCopy: repo.siteFolder,
    repo: openedRepo,
    status,
    // GET /api/documents/page: the node's address book, and the last complete one while the next is built.
    addressBooks: createAddressBooks({
      ask: () => preview.addresses(),
      node: () => supervisor.status(),
    }),
    // POST /api/documents/page-address: where the node would show a draft of New page.
    shownAt: (documents, media, files) =>
      preview.shownAt(documents, media, files),
    save: {
      config,
      preview,
      guard,
      onRebuild,
      gate,
      // A committed save changes `cms/work`, so the status counts the changeset again.
      onCommit: () => status.invalidateChangeset(),
    },
    // POST /api/publish.
    publish: { publish },
    // Each /api call starts or keeps the poll loop.
    activity: { touch: poll.touch },
    // GET /api/overlay: the site's image folder, and the log of a clash.
    overlay: { mediaFolder: config.media.folder, log: deps.logger },
    // GET /api/preview-url: the CMS origin (the only page that may open it), the preview origin and site, the token secret, and the node's warm-up.
    previewUrl: {
      cmsOrigin: config.origins.cms,
      origin: config.origins.preview,
      site: config.site,
      tokenSecret: secrets.previewTokenSecret,
      warmUp,
      // A bundle that does not read has no base to add; the other routes report it.
      base: () =>
        source.current().then(
          (bundle) => bundle?.identity.base,
          () => undefined,
        ),
    },
  };
  // Until someone has made the first account, each start makes a new link for it. Made before the server listens, so a
  // start that cannot write it leaves no server behind.
  const setup = accounts?.createSetupLink();
  const server = await deps.startServer(
    appDeps,
    cmsPort,
    hosted && { origin: config.origins.preview, nodePort: previewPort },
  );
  const stop = stopOf({
    server,
    requests,
    poll,
    supervisor,
    lifecycle,
    backup,
    credential,
    accounts,
    lock,
    log: deps.logger,
    limitMs: deps.stopLimitMs,
  });
  // The log is the link's only way out.
  if (setup !== undefined)
    deps.logger.info(
      'This site has no owner yet. Open this link to create the account: it works once, for 24 hours or until the next start',
      { link: `${config.origins.cms}/setup#${setup}` },
    );
  // Only once the server listens, so a failed start leaves no push running.
  backup?.start();
  // A server that closes on its own also stops the node. The stop started by stop() is the same one, so it runs once.
  server.once('close', () => {
    // A stop that fails is logged, and its caller gets it.
    void stop().catch(() => undefined);
  });
  let bundleId: string | null;
  try {
    if (lifecycle === undefined) {
      bundleId = await startPreview(
        supervisor,
        source,
        args.bundleDir,
        deps.logger,
      );
    } else {
      bundleId = await currentIdOf(source, deps.logger);
      // The first build can take minutes, so the start runs behind the listening server: the node and the status follow it.
      void lifecycle.start().catch((error: unknown) => {
        deps.logger.error('The preview start-up failed', {
          error: describeError(error),
        });
      });
    }
  } catch (error) {
    // The start's own failure is the one to report.
    await stop().catch(() => undefined);
    throw error;
  }
  deps.logger.info('cms started', {
    cms: config.origins.cms,
    preview: config.origins.preview,
    cmsPort,
    previewPort,
    bundle: bundleId ?? 'none',
    previewState: supervisor.status().state,
    recovered: repo.recovered,
  });
  return { server, supervisor, stop, syncNow: sync.syncNow };
}

/**
 * Starts the preview node on the current bundle and returns its bundleId, or null when there is no bundle.
 * A node that does not start is logged, and the CMS keeps listening (reports it in /api/status).
 * A bundle.json that is invalid rejects.
 */
async function startPreview(
  supervisor: Supervisor,
  source: BundleSource,
  bundleDir: string | undefined,
  log: Logger,
): Promise<string | null> {
  const current = await source.current();
  if (current === null || bundleDir === undefined) return null;
  const { bundleId } = current.identity;
  const result = await supervisor.start({ bundleId, dir: bundleDir });
  if (!result.ok) {
    log.error('the preview node did not start', {
      bundle: bundleId,
      error: result.error,
    });
  }
  return bundleId;
}

/**
 * The id of the bundle the source names, for the start log. A bundle.json that cannot be read is logged and read as none,
 * so the start goes on: the lifecycle's protocol check then sees the same bundle and rebuilds it.
 */
async function currentIdOf(
  source: BundleSource,
  log: Logger,
): Promise<string | null> {
  try {
    return (await source.current())?.identity.bundleId ?? null;
  } catch (error: unknown) {
    log.warn('The current bundle cannot be read, so the start goes on', {
      error: describeError(error),
    });
    return null;
  }
}

/** Closes the server and drops its open connections, so the port is free when this resolves. Resolves at once for a server that is not listening. */
function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** The user the site's code runs as, or undefined for the server's own. Says so when the image has one that it may not use. */
function openedSiteUser(deps: RunDeps, env: Env): SiteUser | undefined {
  const { user, refused } = deps.openSiteUser(env);
  if (refused) deps.logger.warn(ONE_USER);
  return user;
}

/** The builder's start-up: the leftover sweep and the astro check, then the state file. The sweep runs first, so a bundle folder with no bundle.json is gone before the state names it. Returns the state store, read from the file. */
async function prepareBuilder(
  deps: RunDeps,
  start: {
    readonly repo: Repo;
    readonly cmsDir: string;
    readonly site: string;
    readonly siteFolder: string;
    readonly hostedFolder: string | undefined;
    readonly siteUser: SiteUser | undefined;
    readonly stateFile: string;
  },
): Promise<StateStore> {
  await deps.sweepLeftovers({
    repo: start.repo,
    cmsDir: start.cmsDir,
    site: start.site,
    log: deps.logger,
    ...(start.siteUser && { deleteFolder: start.siteUser.deleteFolder }),
  });
  deps.checkAstroResolves(start.siteFolder, start.hostedFolder);
  const initial = await readState(start.stateFile, deps.logger);
  return createStateStore(start.stateFile, initial, deps.logger);
}

/** The stop of a running CMS: writes are refused at once, and what runs ends before what it needs is closed. */
function stopOf(running: {
  readonly server: Server;
  readonly requests: Requests;
  readonly poll: PollLoop;
  readonly supervisor: Supervisor;
  readonly lifecycle: BundleLifecycle | undefined;
  readonly backup: Backup | undefined;
  readonly credential: GitCredential | undefined;
  readonly accounts: AuthStore | undefined;
  readonly lock: ServerLock | undefined;
  readonly log: Logger;
  readonly limitMs: number | undefined;
}): () => Promise<void> {
  const { server, requests, poll, supervisor, lifecycle, backup } = running;
  return createStop({
    begin: (): StopStep[] => {
      // Both at once, so no write and no sync starts after this.
      const answered = requests.stop();
      const synced = poll.stop();
      // The builds end now: a publish that waits for one would hold the requests, and no save waits for a build.
      const ended = lifecycle?.stop();
      // Its failure is its step's, which an earlier step may keep from being awaited for a while.
      void ended?.catch(() => undefined);
      let backedUp = true;
      return [
        { name: 'requests', run: () => answered },
        { name: 'the sync', run: () => synced },
        { name: 'the server', run: () => closeServer(server) },
        { name: 'the builds', run: () => ended },
        {
          name: 'the backup',
          run: async () => {
            backedUp = (await backup?.stop()) ?? true;
          },
        },
        { name: 'the preview node', run: () => supervisor.stop() },
        {
          name: 'the accounts',
          run: () => {
            running.credential?.close();
            running.accounts?.close();
            // A push or a request that still runs works in the folder, so the end of the process frees the lock then.
            if (backedUp && requests.running().length === 0)
              running.lock?.release();
          },
        },
      ];
    },
    running: requests.running,
    // A build runs in its own process group, so the end of this process would leave it running.
    abandon: () => {
      void lifecycle?.stop().catch(() => undefined);
      void supervisor.stop().catch(() => undefined);
    },
    log: running.log,
    ...(running.limitMs === undefined ? {} : { limitMs: running.limitMs }),
  });
}
