// `npm run doctor`: checks that this machine can run the CMS. One function per check; each
// returns `ok` or the text that tells the user how to fix it. The effects (DNS, ports, commands) are injected,
// so the tests drive each pass and failure. In hosted mode (either public URL set) it also checks the
// deployment variables. Usage: npm run doctor [-- <path-to-cms.config.ts>]
import { spawnSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  documentRecordSchema,
  schemaJsonSchema,
  settingsManifestSchema,
} from 'preview-contract';
import { visibilityOf } from '../cms-contract/src/visibility.ts';
import {
  canSwitchUser,
  readProcessStatus,
} from '../cms-server/src/abilities.ts';
import { readOptionalFile } from '../cms-server/src/bundle/read.ts';
import { checkDataDir } from '../cms-server/src/config/data-dir.ts';
import {
  type CheckDataDir,
  type Deployment,
  PREVIEW_NODE_PORT,
  readDeployment,
  signInProblem,
  unreportedError,
} from '../cms-server/src/config/deployment.ts';
import { describeError } from '../cms-server/src/config/describe-error.ts';
import { loadConfig } from '../cms-server/src/config/load.ts';
import type { CmsConfig } from '../cms-server/src/config/schema.ts';
import type { Env } from '../cms-server/src/config/secrets.ts';
import { remoteWithoutSignIn } from '../cms-server/src/diagnostics/remote.ts';
import {
  type GitCredential,
  openGitCredential,
  readGitCredential,
  WITHOUT_CREDENTIAL,
} from '../cms-server/src/git/credential.ts';
import { checkAstroResolves } from '../cms-server/src/preview/dependencies.ts';
import { decodeState } from '../cms-server/src/preview/state.ts';
import {
  collectionsWithSettings,
  settingsOverridden,
} from '../cms-server/src/site/settings.ts';
import { packageVersionWarnings } from '../preview-render-server/src/package-versions.ts';
import { installedVersionOf } from './site-deps.ts';
import { mainCheckout } from './worktree.ts';

/** The result of a check: `ok`, or the text that says how to fix it. */
export type CheckResult =
  | { level: 'ok' }
  | { level: 'skip'; reason: string }
  | { level: 'warn' | 'fail'; fix: string };

const OK: CheckResult = { level: 'ok' };
const fail = (fix: string): CheckResult => ({ level: 'fail', fix });
const skip = (reason: string): CheckResult => ({ level: 'skip', reason });
const warn = (fix: string): CheckResult => ({ level: 'warn', fix });

/** The ports the run guide (docs/own-site.md) names for cms-server and the preview node. */
export const DEFAULT_PORTS = { cms: 4400, preview: 4401 } as const;
const DEFAULT_HOSTS = ['cms.localhost', 'preview.localhost'] as const;
const REMOTE_TIMEOUT_MS = 15_000;

/** Runs one command. `stdout` is read for a `--version` call only. */
export type RunCommand = (
  command: string,
  args: string[],
  timeoutMs?: number,
  env?: NodeJS.ProcessEnv,
) => { status: number | null; timedOut: boolean; stdout?: string };

/** 1. The running Node's major version satisfies `engines.node` (">=N") of the root package.json. */
export function checkNode(
  nodeVersion: string,
  enginesNode: unknown,
): CheckResult {
  const required = /^>=\s*(\d+)/.exec(String(enginesNode ?? ''));
  if (required === null) {
    return fail(
      'The root package.json has no engines.node of the form ">=N". Add it.',
    );
  }
  const need = Number(required[1]);
  const have = Number(nodeVersion.replace(/^v/, '').split('.')[0]);
  return have >= need
    ? OK
    : fail(
        `Node ${need} or newer is needed, this is ${nodeVersion}. Install Node ${need} (see .node-version).`,
      );
}

/**
 * The oldest git with every option cms-server gives it. The newest of them is `fetch --no-auto-maintenance`.
 * The documents that list the requirements name this version too.
 */
export const MIN_GIT = { major: 2, minor: 29 } as const;

/** 2. git is on PATH, and its version is MIN_GIT or newer. A version text that cannot be read is a warning. */
export function checkGit(run: RunCommand): CheckResult {
  const { status, stdout = '' } = run('git', ['--version']);
  if (status !== 0)
    return fail(
      'git was not found on PATH. Install git and open a new terminal.',
    );
  const need = `${MIN_GIT.major}.${MIN_GIT.minor}`;
  // Windows and Apple builds add to the number, such as `2.47.0.windows.1` or `2.39.5 (Apple Git-154)`.
  const found = /^git version ((\d+)\.(\d+)\S*)/.exec(stdout);
  if (found === null)
    return warn(
      `The version of git could not be read from "${stdout.trim()}". git ${need} or newer is needed.`,
    );
  const [, version, major, minor] = found;
  const older =
    Number(major) < MIN_GIT.major ||
    (Number(major) === MIN_GIT.major && Number(minor) < MIN_GIT.minor);
  return older
    ? fail(
        `git ${need} or newer is needed, this is ${version}. Install a newer git and open a new terminal.`,
      )
    : OK;
}

/** Package folders of the main checkout that must hold files; a deletion through a link empties them. */
export const MAIN_PACKAGES = [
  'astro',
  '@astrojs/react',
  '@biomejs/biome',
  'vitest',
] as const;

/**
 * 2b. The main checkout's packages are whole: the Astro binary exists and each folder of MAIN_PACKAGES is not
 * empty. An older worktree shares these packages through links, so a deletion that follows one leaves them empty.
 */
export function checkMainPackages(mainRoot: string): CheckResult {
  const modules = join(mainRoot, 'node_modules');
  const problems: string[] = [];
  const bins = ['astro', 'astro.cmd'].map((name) =>
    join(modules, '.bin', name),
  );
  if (!bins.some((bin) => existsSync(bin))) {
    problems.push('the Astro binary node_modules/.bin/astro is missing');
  }
  for (const name of MAIN_PACKAGES) {
    const folder = join(modules, name);
    let entries: string[] | undefined;
    try {
      entries = readdirSync(folder);
    } catch {
      problems.push(`node_modules/${name} is missing`);
    }
    if (entries?.length === 0) problems.push(`node_modules/${name} is empty`);
  }
  return problems.length === 0
    ? OK
    : fail(
        `The main checkout's packages are damaged: ${problems.join('; ')}. Run \`npm ci\` in the main checkout (${mainRoot}), not in a worktree.`,
      );
}

/** The main checkout's packages, found from `cwd` through git, so the check is the same inside a linked worktree. */
export function checkMainPackagesFrom(
  cwd: string,
  locate: (cwd: string) => string = mainCheckout,
): CheckResult {
  let mainRoot: string;
  try {
    mainRoot = locate(cwd);
  } catch {
    return skip('not inside a git checkout, so the main checkout is unknown');
  }
  return checkMainPackages(mainRoot);
}

/** The hosts file of the OS, named in the warning. */
function hostsFile(platform: string): string {
  return platform === 'win32'
    ? 'C:\\Windows\\System32\\drivers\\etc\\hosts'
    : '/etc/hosts';
}

/**
 * 3. A host name resolves to loopback. Pass: it does. Warn: it does not resolve (browsers map *.localhost
 * themselves). Fail: it resolves to an address that is not loopback, a real misconfiguration.
 */
export async function checkHost(
  host: string,
  resolveHost: (host: string) => Promise<string[]>,
  platform: string = process.platform,
): Promise<CheckResult> {
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch {
    addresses = [];
  }
  if (addresses.length === 0) {
    return warn(
      `Chrome, Edge, Brave and Firefox need nothing: they map *.localhost themselves. Safari, curl and other tools may need a hosts entry in ${hostsFile(platform)}: \`127.0.0.1 ${host}\``,
    );
  }
  const loopback = (a: string) => a === '::1' || a.startsWith('127.');
  return addresses.every(loopback)
    ? OK
    : fail(
        `${host} resolves to ${addresses.join(', ')}, not to loopback. Point it at 127.0.0.1 in ${hostsFile(platform)}.`,
      );
}

/** The host names to check: those of the configured origins, or the defaults. IP addresses and plain localhost are skipped. */
export function hostsOf(
  config: Pick<CmsConfig, 'origins'> | undefined,
): string[] {
  const names =
    config === undefined
      ? [...DEFAULT_HOSTS]
      : [config.origins.cms, config.origins.preview].map(
          (origin) => new URL(origin).hostname,
        );
  const isIp = (h: string) => /^[\d.]+$/.test(h) || h.includes(':');
  return [...new Set(names)].filter((h) => h !== 'localhost' && !isIp(h));
}

/** Prints-ready lines and the exit code: only a fail makes it non-zero. */
export function summarize(results: Array<[string, CheckResult]>): {
  lines: string[];
  exitCode: number;
} {
  const count = { ok: 0, warn: 0, fail: 0, skip: 0 };
  const lines = results.map(([label, result]) => {
    count[result.level] += 1;
    if (result.level === 'ok') return `ok   ${label}`;
    if (result.level === 'skip') return `skip ${label}: ${result.reason}`;
    const tag = result.level === 'warn' ? 'WARN' : 'FAIL';
    return `${tag} ${label}: ${result.fix}`;
  });
  const skipped = count.skip > 0 ? `, ${count.skip} skip` : '';
  lines.push(
    `${count.ok} ok, ${count.warn} warn, ${count.fail} fail${skipped}`,
  );
  return { lines, exitCode: count.fail > 0 ? 1 : 0 };
}

/** 4. A port is free. `isFree` is the probe. */
export async function checkPort(
  port: number,
  isFree: (port: number) => Promise<boolean>,
  change = 'change the port in the origins of cms.config.ts',
): Promise<CheckResult> {
  return (await isFree(port))
    ? OK
    : fail(
        `Port ${port} is in use. Stop the program that holds it, or ${change}.`,
      );
}

/** 5. The config file is inside the workspace: astro resolves from its folder (the rule cms-server enforces at start). */
export function checkConfigInWorkspace(
  configPath: string,
  resolveAstro: (folder: string) => string = checkAstroResolves,
): CheckResult {
  try {
    resolveAstro(dirname(resolve(configPath)));
    return OK;
  } catch (error) {
    return fail(
      `${(error as Error).message} Move ${basename(configPath)} into the workspace (the repo root).`,
    );
  }
}

/**
 * 6. The remote answers `git ls-remote`. `variable` names where the remote comes from, when it is not the
 * config file: its value is then never printed.
 */
export function checkRemote(
  remote: string,
  run: RunCommand,
  variable?: string,
  configName = 'cms.config.ts',
  credential?: GitCredential,
): CheckResult {
  const result = runRemote(run, ['ls-remote', remote], credential);
  if (result.status === 0) return OK;
  // The remote can carry credentials, and the line must not.
  const shown =
    variable === undefined
      ? (remoteWithoutSignIn(remote) ?? `of the remote in ${configName}`)
      : `of ${variable}`;
  return fail(
    result.timedOut
      ? `git ls-remote ${shown} timed out. Check the network and the remote URL.`
      : `git ls-remote ${shown} failed. Check the URL and the git sign-in (credential helper or SSH key).`,
  );
}

// A git call that reaches the remote, with the credential of the variables when one is set.
function runRemote(
  run: RunCommand,
  args: string[],
  credential: GitCredential | undefined,
): ReturnType<RunCommand> {
  const call = credential?.invocation(args);
  return call === undefined
    ? run('git', args, REMOTE_TIMEOUT_MS)
    : run('git', call.args, REMOTE_TIMEOUT_MS, call.env);
}

/**
 * 6b. The credential can push: `git push --dry-run` of a new branch from an empty scratch repo. Nothing is
 * written to the remote. A branch protection rule or a server hook is not asked by a dry run.
 */
export function checkPush(
  remote: string,
  run: RunCommand,
  credential: GitCredential,
): CheckResult {
  const scratch = mkdtempSync(join(tmpdir(), 'cms-doctor-'));
  // The scratch repo is the one named, whatever the environment says.
  const local = {
    ...WITHOUT_CREDENTIAL,
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
  };
  const git = (args: string[]) =>
    run('git', ['-C', scratch, ...args], REMOTE_TIMEOUT_MS, local);
  try {
    const quiet = [
      `core.hooksPath=${join(scratch, 'no-hooks')}`,
      'commit.gpgsign=false',
      'user.name=doctor',
      'user.email=doctor@localhost',
      'protocol.ext.allow=never',
    ].flatMap((option) => ['-c', option]);
    const made =
      git(['init', '--quiet']).status === 0 &&
      git([...quiet, 'commit', '--quiet', '--allow-empty', '-m', 'push check'])
        .status === 0;
    if (!made)
      return fail('A scratch repository for the push check could not be made.');
    const call = credential.invocation([
      '-C',
      scratch,
      ...quiet,
      'push',
      '--dry-run',
      '--quiet',
      remote,
      'HEAD:refs/heads/cms-push-check',
    ]);
    const result = run('git', call.args, REMOTE_TIMEOUT_MS, {
      ...call.env,
      ...local,
    });
    if (result.status === 0) return OK;
    return fail(
      result.timedOut
        ? 'git push --dry-run timed out. Check the network and the remote URL.'
        : 'git push --dry-run failed. Check that the deploy key or token has write access to the repository.',
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * 7. Every package the site's dependencies name resolves from the workspace (the rule). A missing devDependency is only a
 * warning: the build needs them only sometimes.
 */
export function checkSitePackages(
  packageJson: { dependencies?: object; devDependencies?: object },
  resolvesPackage: (name: string) => boolean,
): CheckResult {
  const missingIn = (table: object | undefined): string[] =>
    Object.keys(table ?? {}).filter((name) => !resolvesPackage(name));
  const missing = missingIn(packageJson.dependencies);
  const missingDev = missingIn(packageJson.devDependencies);
  if (missing.length > 0) {
    const devPart =
      missingDev.length > 0
        ? ` The devDependencies ${missingDev.join(', ')} are missing too: the same command installs them.`
        : '';
    return fail(
      `The site's clone cannot resolve ${missing.length} package(s) the site names in dependencies: ${missing.join(', ')}. Install them with npm run site:install -- <config file> <site folder>.${devPart}`,
    );
  }
  return missingDev.length === 0
    ? OK
    : warn(
        `The site's clone cannot resolve ${missingDev.length} devDependencies package(s): ${missingDev.join(', ')}. If the build needs them, run npm run site:install -- <config file> <site folder>.`,
      );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `body` setting of a site config file: its default export's `body` when it is an object, else undefined. */
export async function readSiteBody(
  file: string,
  load: (file: string) => Promise<unknown> = (target) =>
    import(pathToFileURL(target).href),
): Promise<Record<string, unknown> | undefined> {
  const loaded = await load(file);
  const config: unknown = isRecord(loaded)
    ? Reflect.get(loaded, 'default')
    : undefined;
  const body: unknown = isRecord(config)
    ? Reflect.get(config, 'body')
    : undefined;
  return isRecord(body) ? body : undefined;
}

/** 8. Every key of the site config's `body` setting is a collection of the last bundle's schema.json. */
export function checkBodyKeys(
  body: Readonly<Record<string, unknown>> | undefined,
  collections: Iterable<string>,
): CheckResult {
  if (body === undefined) return OK;
  const known = new Set(collections);
  const unknown = Object.keys(body).filter((name) => !known.has(name));
  return unknown.length === 0
    ? OK
    : fail(
        `The site config's body names collections the last bundle does not have: ${unknown.join(', ')}. Remove those names from body or rebuild the preview after adding the collections.`,
      );
}

/** The manifest folder of the last bundle, or undefined when no bundle has been built yet. */
export function lastBundleManifest(
  cmsDir: string,
  site: string,
): string | undefined {
  const siteDir = join(cmsDir, site);
  const stateFile = join(siteDir, 'state.json');
  if (!existsSync(stateFile)) return undefined;
  const state = decodeState(readFileSync(stateFile, 'utf8'));
  const bundleId = state?.current?.bundleId ?? state?.lastGood?.bundleId;
  return bundleId === undefined
    ? undefined
    : join(siteDir, 'bundles', bundleId, 'manifest');
}

/** The collection names of the last bundle's schema.json, or undefined when no bundle has been built yet. */
export async function lastBundleCollections(
  cmsDir: string,
  site: string,
): Promise<string[] | null | undefined> {
  const manifest = lastBundleManifest(cmsDir, site);
  if (manifest === undefined) return undefined;
  const schema = await readOptionalFile(
    manifest,
    'schema.json',
    schemaJsonSchema,
  );
  return schema === null ? null : Object.keys(schema);
}

/** The collections of the last bundle that hold a document (documents.json), or undefined when no bundle has been built yet or it has no documents.json. */
export async function lastBundleDocumentCollections(
  cmsDir: string,
  site: string,
): Promise<Set<string> | undefined> {
  const manifest = lastBundleManifest(cmsDir, site);
  if (manifest === undefined) return undefined;
  const documents = await readOptionalFile(
    manifest,
    'documents.json',
    documentRecordSchema.array(),
  );
  if (documents === null) return undefined;
  return new Set(documents.map((document) => document.key.split('/')[0] ?? ''));
}

/** A list of names of a site config file's default export (such as `fixedCollections`): its strings when it is an array, else undefined. */
export async function readSiteNames(
  file: string,
  setting: string,
  load: (file: string) => Promise<unknown> = (target) =>
    import(pathToFileURL(target).href),
): Promise<string[] | undefined> {
  const loaded = await load(file);
  const config: unknown = isRecord(loaded)
    ? Reflect.get(loaded, 'default')
    : undefined;
  const names: unknown = isRecord(config)
    ? Reflect.get(config, setting)
    : undefined;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : undefined;
}

/**
 * 9. The site config's `fixedCollections`: each name is a collection of the last bundle (else a failure: the protection
 * is not applied), is not also in `readOnlyCollections` (read-only already covers it) and holds a document (a fixed
 * collection with none protects nothing).
 */
export function checkFixedCollections(
  fixed: readonly string[] | undefined,
  readOnly: readonly string[] | undefined,
  collections: Iterable<string>,
  withDocuments: ReadonlySet<string>,
): CheckResult {
  if (fixed === undefined || fixed.length === 0) return OK;
  const known = new Set(collections);
  const unknown = fixed.filter((name) => !known.has(name));
  if (unknown.length > 0)
    return fail(
      `The site config's fixedCollections names collections the last bundle does not have: ${unknown.join(', ')}. Remove those names from fixedCollections or rebuild the preview after adding the collections.`,
    );
  const readOnlyNames = new Set(readOnly);
  const overlap = fixed.filter((name) => readOnlyNames.has(name));
  const empty = fixed.filter(
    (name) => !readOnlyNames.has(name) && !withDocuments.has(name),
  );
  const notes: string[] = [];
  if (overlap.length > 0)
    notes.push(
      `fixedCollections lists ${overlap.join(', ')}, also in readOnlyCollections: already read-only; fixed adds nothing.`,
    );
  if (empty.length > 0)
    notes.push(
      `fixedCollections lists ${empty.join(', ')}: no documents in the last bundle, so there is nothing to protect.`,
    );
  return notes.length === 0 ? OK : warn(notes.join(' '));
}

/** The site config's `fixedCollections` against the collections and documents of the last bundle. */
export async function checkSiteFixedCollections(
  configPath: string,
  config: Pick<CmsConfig, 'site' | 'previewSiteConfig'>,
  cmsDir: string = join(dirname(configPath), '.cms'),
): Promise<CheckResult> {
  let collections: string[] | null | undefined;
  let withDocuments: Set<string> | undefined;
  try {
    collections = await lastBundleCollections(cmsDir, config.site);
    withDocuments = await lastBundleDocumentCollections(cmsDir, config.site);
  } catch (error) {
    return fail(
      `The last bundle's manifest could not be read: ${(error as Error).message}. Rebuild the preview.`,
    );
  }
  if (collections === undefined) {
    return skip('no bundle yet: it is made on the first build');
  }
  if (collections === null || withDocuments === undefined) {
    return skip('the last bundle has no schema.json or documents.json');
  }
  const siteConfigPath = resolve(dirname(configPath), config.previewSiteConfig);
  try {
    return checkFixedCollections(
      await readSiteNames(siteConfigPath, 'fixedCollections'),
      await readSiteNames(siteConfigPath, 'readOnlyCollections'),
      collections,
      withDocuments,
    );
  } catch (error) {
    return fail(`${siteConfigPath} did not load: ${(error as Error).message}`);
  }
}

/** The site config's `body` keys against the collection names of the last bundle's schema.json. */
export async function checkSiteBody(
  configPath: string,
  config: Pick<CmsConfig, 'site' | 'previewSiteConfig'>,
  cmsDir: string = join(dirname(configPath), '.cms'),
): Promise<CheckResult> {
  let collections: string[] | null | undefined;
  try {
    collections = await lastBundleCollections(cmsDir, config.site);
  } catch (error) {
    return fail(
      `The last bundle's schema.json could not be read: ${(error as Error).message}. Rebuild the preview.`,
    );
  }
  if (collections === undefined) {
    return skip('no bundle yet: it is made on the first build');
  }
  if (collections === null) {
    return skip('the last bundle has no schema.json');
  }
  const siteConfigPath = resolve(dirname(configPath), config.previewSiteConfig);
  let body: Record<string, unknown> | undefined;
  try {
    body = await readSiteBody(siteConfigPath);
  } catch (error) {
    return fail(`${siteConfigPath} did not load: ${(error as Error).message}`);
  }
  return checkBodyKeys(body, collections);
}

/**
 * The collections whose documents get the editor's "Show on the site" switch by the `draft` convention alone, and have no
 * page of their own (no permalink): nothing shows that the site leaves such a document out, so a warning asks to check.
 */
export async function checkSiteVisibility(
  configPath: string,
  config: Pick<CmsConfig, 'site' | 'collections'>,
  cmsDir: string = join(dirname(configPath), '.cms'),
): Promise<CheckResult> {
  const manifest = lastBundleManifest(cmsDir, config.site);
  if (manifest === undefined) {
    return skip('no bundle yet: it is made on the first build');
  }
  let schema: Awaited<ReturnType<typeof readSchema>>;
  try {
    schema = await readSchema(manifest);
  } catch (error) {
    return fail(
      `The last bundle's schema.json could not be read: ${(error as Error).message}. Rebuild the preview.`,
    );
  }
  if (schema === null) return skip('the last bundle has no schema.json');
  // A permalink of the site's settings file gives a page too. A file that does not read is checkSiteSettings' to report.
  const settings = await readSettings(manifest).catch(() => null);
  const collections = collectionsWithSettings(
    config.collections,
    settings === null ? {} : { settings },
  );
  const names = Object.entries(schema)
    .filter(
      ([name, entry]) =>
        entry.visibility === undefined &&
        entry.fixed !== true &&
        visibilityOf(entry) !== undefined &&
        !(
          Object.hasOwn(collections, name) &&
          collections[name]?.permalink !== undefined
        ),
    )
    .map(([name]) => name);
  if (names.length === 0) return OK;
  return warn(
    `The editor offers "Show on the site" for ${names.join(', ')}, by the draft field, and no permalink gives these documents a page of their own. Check that the site's pages leave out a document with draft: true; if they do not, set visibility to 'none' or 'always' for the collection in the site config.`,
  );
}

/**
 * The site's settings file (anangke.json), as the last build read it: the build's warnings, then each setting that
 * cms.config.ts has too. Warnings only: what stops a build is in that build's log.
 */
export async function checkSiteSettings(
  configPath: string,
  config: Pick<CmsConfig, 'site' | 'collections'>,
  cmsDir: string = join(dirname(configPath), '.cms'),
): Promise<CheckResult[]> {
  const manifest = lastBundleManifest(cmsDir, config.site);
  if (manifest === undefined) {
    return [skip('no bundle yet: it is made on the first build')];
  }
  let file: Awaited<ReturnType<typeof readSettings>>;
  try {
    file = await readSettings(manifest);
  } catch (error) {
    return [
      warn(
        `The last bundle's settings.json could not be read: ${(error as Error).message}. Rebuild the preview.`,
      ),
    ];
  }
  if (file === null) return [OK];
  const notes = [
    ...file.warnings,
    ...settingsOverridden(config.collections, file.settings),
  ];
  return notes.length === 0 ? [OK] : notes.map((note) => warn(note));
}

/** The last bundle's settings.json, or null when the site has no settings file. */
function readSettings(manifest: string) {
  return readOptionalFile(manifest, 'settings.json', settingsManifestSchema);
}

/** The last bundle's schema.json, or null when it has none. */
function readSchema(manifest: string) {
  return readOptionalFile(manifest, 'schema.json', schemaJsonSchema);
}

/**
 * 10. The preview runs on the same versions of the shared packages (vite, shiki, zod, unstorage) as the site's Astro.
 * One warning that names the differences, never a failure; no result when there is none (package-versions.ts).
 */
export function checkPackageVersions(
  clone: string,
  bundles: string,
  workspaceFile?: string,
): CheckResult[] {
  return packageVersionWarnings(clone, bundles, workspaceFile).map(warn);
}

/** True when `name` resolves from `folder` upward, by its entry or by its package.json. */
export function resolvesFrom(folder: string, name: string): boolean {
  const require = createRequire(join(folder, 'package.json'));
  for (const request of [name, `${name}/package.json`]) {
    try {
      require.resolve(request);
      return true;
    } catch {
      // try the next form
    }
  }
  return false;
}

/**
 * True when `name` is installed in `folder`'s node_modules or in a folder above it, where Node looks too. It reads the
 * folders (site-deps' `installedVersionOf`), so a package whose exports have only an `import` condition counts, where
 * `resolvesFrom` does not find it.
 */
function installedAbove(folder: string, name: string): boolean {
  let dir = folder;
  while (installedVersionOf(dir, name) === undefined) {
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
  return true;
}

/** True when the site clone resolves `name`: Node finds it from the clone, or it is installed in the clone or a folder above. */
export function resolvesInSite(clone: string, name: string): boolean {
  return resolvesFrom(clone, name) || installedAbove(clone, name);
}

export const runCommand: RunCommand = (command, args, timeoutMs, env) => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    // Only a version is read. The refs of a large remote could overflow the output buffer.
    stdio: ['ignore', args[0] === '--version' ? 'pipe' : 'ignore', 'ignore'],
    windowsHide: true,
    timeout: timeoutMs,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      ...env,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    timedOut:
      (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT',
  };
};

async function resolveLoopback(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((entry) => entry.address);
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
  });
}

/** The ports of the two origins, or the defaults when there is no config. */
export function portsOf(config: Pick<CmsConfig, 'origins'> | undefined): {
  cms: number;
  preview: number;
} {
  if (config === undefined) return { ...DEFAULT_PORTS };
  return {
    cms: Number(new URL(config.origins.cms).port),
    preview: Number(new URL(config.origins.preview).port),
  };
}

/**
 * The deployment variables: what is set, and what is wrong with them. No result for a machine that sets
 * none of them.
 */
export function checkDeployment(
  deployment: Deployment,
): Array<[string, CheckResult]> {
  if (!deployment.hosted) {
    if (deployment.ignored.length === 0) return [];
    return [
      [
        'deployment',
        warn(
          `${deployment.ignored.join(', ')} set but ignored: they count only when CMS_PUBLIC_URL or PREVIEW_PUBLIC_URL is set.`,
        ),
      ],
    ];
  }
  const noSignIn: [string, CheckResult] = [
    'hosted mode',
    warn(
      'there is no sign-in yet: anyone who can reach the server can edit and publish.',
    ),
  ];
  const failures = deployment.problems.map((problem): [string, CheckResult] => [
    'deployment',
    fail(problem.message),
  ]);
  return [
    [`deployment variables set: ${deployment.set.join(', ')}`, OK],
    ...failures,
    ...(deployment.authMode === undefined ? [noSignIn] : []),
  ];
}

/**
 * Whether the site's code runs as a user of its own. Only the container image has one: no result elsewhere. A doctor
 * that runs beside the server (`docker exec`) does not have the server's rights, so the running server's are read.
 */
export function checkSiteUser(
  env: Env,
  statuses: () => readonly string[],
): Array<[string, CheckResult]> {
  if (env.CMS_SITE_USER === undefined) return [];
  return [
    [
      "the site's code runs as its own user",
      env.CMS_SITE_USER !== '' && statuses().some(canSwitchUser)
        ? OK
        : warn(
            'it runs as the user of the server, so it can read the git credential and the saved secrets. Leave CMS_SITE_USER as the image sets it, start the container as root, without --user, and leave it the KILL, SETGID, SETPCAP and SETUID capabilities: the start then drops root by itself.',
          ),
    ],
  ];
}

/** The script the server runs from, by its path in the repository or by a full one, as the container image starts it. */
const SERVER_SCRIPT = /(?:^|\/)cms-server\/src\/main\.ts$/;

/** True for the command line of a running server, its words separated by NUL as /proc gives them. */
export function isServerCommand(commandLine: string): boolean {
  return SERVER_SCRIPT.test(commandLine.split('\0')[1] ?? '');
}

// The status of this process and of each server that runs on this system.
function serverStatuses(): string[] {
  const running = readdirSync('/proc').filter((name) => {
    if (!/^\d+$/.test(name)) return false;
    try {
      return isServerCommand(readFileSync(`/proc/${name}/cmdline`, 'utf8'));
    } catch {
      return false;
    }
  });
  return ['self' as const, ...running.map(Number)].map(readProcessStatus);
}

/**
 * The clones that SITE_ID no longer names. A changed SITE_ID starts a new clone, and the old one keeps its
 * unpublished saves, so it must not go unnoticed.
 */
export function checkOtherSites(cmsDir: string, site: string): CheckResult {
  if (!existsSync(cmsDir)) return OK;
  let names: string[];
  try {
    names = readdirSync(cmsDir);
  } catch (error) {
    return fail(
      `${cmsDir} could not be read as a folder: ${(error as Error).message}. The CMS keeps its state there: move what is in its place.`,
    );
  }
  const others = names.filter(
    (name) => name !== site && existsSync(join(cmsDir, name, 'repo')),
  );
  return others.length === 0
    ? OK
    : warn(
        `${cmsDir} also holds the clone of ${others.join(', ')}, which the site name ${site} does not use. A changed SITE_ID leaves the old clone and the browser drafts behind: publish or copy its saves before you delete it.`,
      );
}

/** The effects of main(), so the tests run it without the network, the ports or the real environment. */
export interface DoctorEffects {
  env: Env;
  run: RunCommand;
  resolveHost: (host: string) => Promise<string[]>;
  isPortFree: (port: number) => Promise<boolean>;
  checkDataDir: CheckDataDir;
  /** The `/proc` status of this process and of each running server. */
  serverStatuses: () => readonly string[];
}

function realEffects(): DoctorEffects {
  return {
    env: process.env,
    run: runCommand,
    resolveHost: resolveLoopback,
    isPortFree: portIsFree,
    checkDataDir: (path) => checkDataDir(path),
    serverStatuses,
  };
}

/** Runs every check and returns one labelled result per check. */
export async function main(
  argv: string[],
  root: string,
  effects: DoctorEffects = realEffects(),
): Promise<number> {
  const results: Array<[string, CheckResult]> = [];
  const rootPackage = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  ) as {
    engines?: { node?: string };
  };
  results.push(['node', checkNode(process.version, rootPackage.engines?.node)]);
  results.push(['git', checkGit(effects.run)]);
  results.push(['main packages', checkMainPackagesFrom(root)]);
  const deployment = readDeployment(effects.env, effects.checkDataDir);
  results.push(...checkDeployment(deployment));
  if (deployment.hosted)
    results.push(...checkSiteUser(effects.env, effects.serverStatuses));
  const configPath = resolve(root, argv[0] ?? 'cms.config.ts');
  let config: CmsConfig | undefined;
  if (existsSync(configPath)) {
    try {
      config = await loadConfig(
        configPath,
        deployment.hosted ? deployment.overrides : undefined,
      );
    } catch (error) {
      if (!deployment.hosted) {
        results.push([
          'config',
          fail(`${configPath} did not load: ${(error as Error).message}`),
        ]);
      } else {
        const rest = unreportedError(error, deployment.problems);
        if (rest !== undefined) {
          for (const line of describeError(rest).split('\n')) {
            results.push(['config', fail(line)]);
          }
        }
      }
    }
  }
  // The public names of hosted mode are not loopback names, and the server listens on PORT and on the
  // fixed port of the preview node, not on the ports of the URLs.
  if (!deployment.hosted) {
    for (const host of hostsOf(config)) {
      results.push([host, await checkHost(host, effects.resolveHost)]);
    }
  }
  const ports = deployment.hosted
    ? { cms: deployment.port, preview: PREVIEW_NODE_PORT }
    : portsOf(config);
  for (const [name, port] of Object.entries(ports)) {
    if (port === undefined) continue;
    const change = !deployment.hosted
      ? `change the port in the origins of ${basename(configPath)}`
      : name === 'cms'
        ? 'set PORT to a free port'
        : 'free it: the port of the preview node is fixed';
    results.push([
      `port ${port} (${name})`,
      await checkPort(port, effects.isPortFree, change),
    ]);
  }
  // Where the clone and the builds are. Unknown when DATA_DIR has a problem.
  let cmsDir: string | undefined = join(dirname(configPath), '.cms');
  if (deployment.hosted) {
    cmsDir =
      deployment.dataDir === undefined
        ? undefined
        : join(deployment.dataDir, '.cms');
  }
  if (config !== undefined) {
    results.push(['config in workspace', checkConfigInWorkspace(configPath)]);
    const fromVariable =
      deployment.hosted && deployment.overrides.remote !== undefined;
    const git = deployment.hosted
      ? readGitCredential(effects.env, config.remote)
      : undefined;
    // A refused SITE_REPO leaves the file's remote in the config, which the server would not use.
    const signIn =
      deployment.hosted &&
      !deployment.problems.some(({ variable }) => variable === 'SITE_REPO')
        ? signInProblem(config.remote, Boolean(effects.env.GIT_TOKEN))
        : undefined;
    if (signIn !== undefined)
      results.push(['deployment', fail(`remote ${signIn}`)]);
    for (const problem of git?.problems ?? []) {
      results.push(['deployment', fail(problem.message)]);
    }
    const credential = git?.spec && openGitCredential(git.spec);
    try {
      results.push([
        'remote',
        checkRemote(
          config.remote,
          effects.run,
          fromVariable ? 'SITE_REPO' : undefined,
          basename(configPath),
          credential,
        ),
      ]);
      if (credential !== undefined) {
        results.push([
          'push',
          checkPush(config.remote, effects.run, credential),
        ]);
      }
    } finally {
      credential?.close();
    }
  } else {
    const reason = 'no config to read';
    results.push(['config in workspace', skip(reason)]);
    results.push(['remote', skip(reason)]);
  }
  if (config !== undefined && cmsDir !== undefined) {
    if (deployment.hosted) {
      results.push(['site name', checkOtherSites(cmsDir, config.site)]);
    }
    const clone = join(cmsDir, config.site, 'repo', config.siteDir);
    const sitePackage = join(clone, 'package.json');
    results.push([
      'site packages',
      existsSync(sitePackage)
        ? checkSitePackages(
            JSON.parse(readFileSync(sitePackage, 'utf8')),
            (name) => resolvesInSite(clone, name),
          )
        : skip('no clone yet: it is made on the first start'),
    ]);
    const bundles = join(cmsDir, config.site, 'bundles');
    for (const result of checkPackageVersions(clone, bundles)) {
      results.push(['package versions', result]);
    }
    results.push([
      'body hints',
      await checkSiteBody(configPath, config, cmsDir),
    ]);
    results.push([
      'fixed collections',
      await checkSiteFixedCollections(configPath, config, cmsDir),
    ]);
    results.push([
      'hidden switch',
      await checkSiteVisibility(configPath, config, cmsDir),
    ]);
    for (const result of await checkSiteSettings(configPath, config, cmsDir)) {
      results.push(['site settings', result]);
    }
  } else {
    const reason =
      config === undefined ? 'no config to read' : 'DATA_DIR is not usable';
    results.push(['site packages', skip(reason)]);
    results.push(['body hints', skip(reason)]);
    results.push(['fixed collections', skip(reason)]);
    results.push(['hidden switch', skip(reason)]);
    results.push(['site settings', skip(reason)]);
  }

  const { lines, exitCode } = summarize(results);
  for (const line of lines) console.log(line);
  return exitCode;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = await main(process.argv.slice(2), process.cwd());
}
