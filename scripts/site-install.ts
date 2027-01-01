// `npm run site:install -- <config file> <site folder>`: installs the site's own packages, from the site's own lockfile,
// into `.cms/<site>/node_modules`. That folder is above the site's clone, its builds and its bundles, so each of them
// finds the site's packages by the normal walk up, and nothing is written in the site. With `--to <folder>` they go into
// that folder, and no config is read. The install is made beside the old one and then takes its place, so a failed
// install changes nothing. Only node_modules reaches the target: a package.json of the site there would set the module
// type of the config files beside it. The site's own scripts are left out of the install: the files they use are not in
// the folder that npm runs in.
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { constants } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../cms-server/src/config/load.ts';
import {
  INSTALLED_FILE,
  type Installed,
  LOCKFILE,
  MANIFEST,
  packagesHashOf,
  sourceHash,
} from '../cms-server/src/preview/installed-packages.ts';
import { isLocalSpec } from './site-deps.ts';

const USAGE =
  'Usage: npm run site:install -- <config file> <site folder> [--allow-scripts], or npm run site:install -- <site folder> --to <folder> [--allow-scripts]';
const NPMRC = '.npmrc';
/** The list of the installed packages, which npm leaves in node_modules. */
const NPM_LIST = '.package-lock.json';
/** Where the packages that are replaced wait until the new ones are in place. */
const OLD = 'old';
const IN_MODULES = 'node_modules/';
/** The start of the name of the folder an install is made in. */
const STAGING = '.site-install-';
/** The lockfiles of npm, yarn, pnpm and Bun. Only the first is installed from. */
const LOCKFILES = [
  LOCKFILE,
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
];
/** The scripts of a package.json that exist to run at an install. `prepare` is for the site's own work in its folder. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];
const TABLES = ['dependencies', 'devDependencies', 'optionalDependencies'];

export interface InstallOptions {
  readonly siteFolder: string;
  /** The config whose site gets the packages, or undefined when `to` names the folder. */
  readonly config: string | undefined;
  readonly to: string | undefined;
  readonly allowScripts: boolean;
}

/** The command line, or undefined when it is not one of the two forms. */
export function installOptions(
  argv: readonly string[],
): InstallOptions | undefined {
  let parsed: {
    values: { to?: string | undefined; 'allow-scripts'?: boolean | undefined };
    positionals: string[];
  };
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        to: { type: 'string' },
        'allow-scripts': { type: 'boolean' },
      },
    });
  } catch {
    return undefined;
  }
  const { values, positionals } = parsed;
  const folders = values.to === undefined ? 2 : 1;
  const siteFolder = positionals.at(-1);
  if (
    positionals.length !== folders ||
    siteFolder === undefined ||
    siteFolder === '' ||
    values.to === ''
  )
    return undefined;
  return {
    siteFolder,
    config: values.to === undefined ? positionals[0] : undefined,
    to: values.to,
    allowScripts: values['allow-scripts'] === true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The JSON object in `text`. Throws with the file's name when it holds something else. */
function objectIn(text: string, file: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON.`);
  }
  if (!isRecord(value)) throw new Error(`${file} is not a JSON object.`);
  return value;
}

/**
 * The packages that come from a path on this disk, as `name (spec)`: those package.json names, and those the lockfile
 * links or unpacks from a file, such as the workspaces of a monorepo. They are not in the folder that is installed.
 */
export function localPackages(
  manifest: Record<string, unknown>,
  lockfile: Record<string, unknown> | undefined,
): string[] {
  const found = new Map<string, string>();
  for (const table of TABLES) {
    const entries = manifest[table];
    if (!isRecord(entries)) continue;
    for (const [name, spec] of Object.entries(entries))
      if (typeof spec === 'string' && isLocalSpec(spec)) found.set(name, spec);
  }
  const packages = lockfile?.packages;
  for (const [folder, entry] of Object.entries(
    isRecord(packages) ? packages : {},
  )) {
    if (!isRecord(entry)) continue;
    // An entry outside node_modules is the folder that a linked entry points to.
    const at = folder.lastIndexOf(IN_MODULES);
    if (at === -1) continue;
    const name = folder.slice(at + IN_MODULES.length);
    const { resolved } = entry;
    const from = typeof resolved === 'string' ? resolved : '';
    if (entry.link !== true && !/^file:/i.test(from)) continue;
    if (!found.has(name)) found.set(name, from);
  }
  return [...found].map(([name, spec]) => `${name} (${spec})`);
}

/** The first lockfile of any kind in `folder`, by its path. */
function lockfileIn(folder: string): string | undefined {
  return LOCKFILES.map((name) => join(folder, name)).find((file) =>
    existsSync(file),
  );
}

/** The lockfile of the nearest folder above the site that has one, inside the site's repository. */
function lockfileAbove(siteFolder: string): string | undefined {
  let folder = siteFolder;
  while (!existsSync(join(folder, '.git'))) {
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
    const found = lockfileIn(folder);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** What npm is run with. Development packages are always included: many sites name their Astro integrations there. */
export function npmArguments(
  folder: string,
  hasLockfile: boolean,
  allowScripts: boolean,
): string[] {
  return [
    hasLockfile ? 'ci' : 'install',
    '--prefix',
    folder,
    '--include=dev',
    allowScripts ? '--no-ignore-scripts' : '--ignore-scripts',
    // The links of a linked install name the folder they were made in, and the packages are moved.
    '--install-strategy=hoisted',
    // A setting of the user or of the site's .npmrc can turn these on, and then npm installs nothing here.
    '--dry-run=false',
    '--global=false',
    '--no-audit',
    '--no-fund',
  ];
}

/**
 * The environment of npm: this one, without what `npm run` puts in it for this repository. npm passes the settings of this
 * repository's own .npmrc on as variables, and those win over the site's .npmrc.
 */
export function npmEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own =
    /^npm_(?:package_|lifecycle_|config_(?:legacy_peer_deps|local_prefix)$)/i;
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !own.test(name)),
  );
}

const SECRET_NAME = /^\/\/|^_|token|auth|passw|secret|key|cert|user|email|otp/i;
const URL_SIGN_IN = /^[a-z][a-z0-9+.-]*:\/\/([^/@\s]+)@/i;

/**
 * The values of a .npmrc that no output may hold, longest first: those of the settings that sign in, and the sign-in part
 * of an address. A value that names a variable counts with the variable's value, as npm reads it.
 */
export function npmrcSecrets(text: string, env: NodeJS.ProcessEnv): string[] {
  const secrets = new Set<string>();
  const add = (value: string): void => {
    if (value !== '' && value !== 'true' && value !== 'false')
      secrets.add(value);
  };
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[#;]/.test(line)) continue;
    const at = line.indexOf('=');
    if (at === -1) continue;
    const name = line.slice(0, at).trim();
    const written = line
      .slice(at + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2');
    const read = written.replace(
      /\$\{([^}?]+)\??\}/g,
      (whole, variable: string) => env[variable] ?? whole,
    );
    for (const value of [written, read]) {
      if (SECRET_NAME.test(name)) add(value);
      const signIn = URL_SIGN_IN.exec(value)?.[1];
      if (signIn === undefined) continue;
      add(signIn);
      add(signIn.slice(signIn.indexOf(':') + 1));
    }
  }
  return [...secrets].sort((a, b) => b.length - a.length);
}

/** `line` with `***` in the place of every secret. */
export function withoutSecrets(
  line: string,
  secrets: readonly string[],
): string {
  return secrets.reduce((text, secret) => text.replaceAll(secret, '***'), line);
}

/** The effects of the command that a test replaces. */
export interface InstallDeps {
  /** Runs npm in `folder`, gives each line it prints to `print`, and answers its exit code. */
  npm(
    args: readonly string[],
    folder: string,
    print: (line: string) => void,
  ): Promise<number>;
  rename(from: string, to: string): void;
  print(line: string): void;
  env: NodeJS.ProcessEnv;
}

/** Why nothing was installed. Its message is the whole answer, so no stack is printed. */
class RefusedError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function namesWorkspaces(manifest: Record<string, unknown>): boolean {
  const { workspaces } = manifest;
  return Array.isArray(workspaces)
    ? workspaces.length > 0
    : isRecord(workspaces);
}

/** True when package.json names a package that an install brings. */
function namesPackages(manifest: Record<string, unknown>): boolean {
  return TABLES.some((table) => {
    const entries = manifest[table];
    return isRecord(entries) && Object.keys(entries).length > 0;
  });
}

/** The site's files that npm reads. Throws a `RefusedError` for a site that cannot be installed alone. */
function readSite(siteFolder: string): {
  manifest: Record<string, unknown>;
  lockfile: boolean;
  source: Buffer;
} {
  const manifestFile = join(siteFolder, MANIFEST);
  if (!existsSync(manifestFile))
    throw new RefusedError(`No package.json in ${siteFolder}. ${USAGE}`);
  const bytes = readFileSync(manifestFile);
  const manifest = objectIn(bytes.toString('utf8'), manifestFile);
  const lockfile = join(siteFolder, LOCKFILE);
  const hasLockfile = existsSync(lockfile);
  const source = hasLockfile ? readFileSync(lockfile) : bytes;
  const local = localPackages(
    manifest,
    hasLockfile ? objectIn(source.toString('utf8'), lockfile) : undefined,
  );
  if (local.length > 0)
    throw new RefusedError(
      `These packages of the site come from a local path, which this command does not install: ${local.join(', ')}. Nothing was installed.`,
    );
  if (!hasLockfile && namesWorkspaces(manifest))
    throw new RefusedError(
      `The site's package.json has "workspaces": packages in other folders, which this command does not install. Nothing was installed.`,
    );
  if (lockfileIn(siteFolder) === undefined) {
    const above = lockfileAbove(siteFolder);
    if (above !== undefined)
      throw new RefusedError(
        `The site has no lockfile of its own, and one is in a folder above it: ${above}. This command installs only a site with its own lockfile. Nothing was installed.`,
      );
  }
  return { manifest, lockfile: hasLockfile, source };
}

/** Refuses a node_modules in the target that this command did not make, such as the one of this repository. */
function checkTarget(nodeModules: string): void {
  const there = lstatSync(nodeModules, { throwIfNoEntry: false });
  if (there === undefined) return;
  if (there.isDirectory() && existsSync(join(nodeModules, INSTALLED_FILE)))
    return;
  throw new RefusedError(
    `${nodeModules} was not made by this command, so it is not replaced. Name another folder, or remove it first.`,
  );
}

/** Puts the new packages in the place of the old ones. When that fails, the old ones are back in place. */
function swap(
  fresh: string,
  nodeModules: string,
  old: string,
  rename: InstallDeps['rename'],
): void {
  const replaces = existsSync(nodeModules);
  if (replaces) rename(nodeModules, old);
  try {
    rename(fresh, nodeModules);
  } catch (error) {
    if (replaces) rename(old, nodeModules);
    throw error;
  }
}

async function install(
  options: InstallOptions,
  deps: InstallDeps,
): Promise<number> {
  const siteFolder = resolve(options.siteFolder);
  const site = readSite(siteFolder);
  let target: string;
  if (options.config === undefined) target = resolve(options.to ?? '');
  else {
    const configFile = resolve(options.config);
    const config = await loadConfig(configFile);
    target = join(dirname(configFile), '.cms', config.site);
  }
  const nodeModules = join(target, 'node_modules');
  checkTarget(nodeModules);
  if (!site.lockfile)
    deps.print(
      `Warning: the site has no ${LOCKFILE}, so the packages are installed from the ranges in package.json. Their versions can differ from those of the site's own build.`,
    );

  mkdirSync(target, { recursive: true });
  // Beside the target's node_modules, so that the packages are moved and not copied.
  const staging = mkdtempSync(join(target, STAGING));
  const stopListening = onStop(() =>
    rmSync(join(staging, NPMRC), { force: true }),
  );
  try {
    const { scripts: siteScripts, ...manifest } = site.manifest;
    writeFileSync(join(staging, MANIFEST), JSON.stringify(manifest, null, 2));
    for (const file of [LOCKFILE, NPMRC])
      if (existsSync(join(siteFolder, file)))
        copyFileSync(join(siteFolder, file), join(staging, file));
    const npmrc = join(staging, NPMRC);
    const secrets = existsSync(npmrc)
      ? npmrcSecrets(readFileSync(npmrc, 'utf8'), deps.env)
      : [];
    deps.print(`Installing the packages of ${siteFolder} into ${nodeModules}`);
    const code = await deps.npm(
      npmArguments(staging, site.lockfile, options.allowScripts),
      staging,
      (line) => deps.print(withoutSecrets(line, secrets)),
    );
    if (code !== 0) {
      const scripts = options.allowScripts
        ? ''
        : ' Install scripts are off: if a package needs its own, run the command again with --allow-scripts.';
      deps.print(
        `The install failed with exit code ${code}, and nothing was changed. Read the lines above.${scripts}`,
      );
      return code;
    }
    const fresh = join(staging, 'node_modules');
    if (!existsSync(fresh) && namesPackages(manifest))
      throw new RefusedError(
        'npm ended without an error but installed no package, and nothing was changed. Read the lines above, and check the settings of npm.',
      );
    // npm makes no folder for a site that names no package.
    mkdirSync(fresh, { recursive: true });
    const list = join(fresh, NPM_LIST);
    const packages = existsSync(list)
      ? packagesHashOf(readFileSync(list, 'utf8'))
      : undefined;
    const installed: Installed = {
      source: site.lockfile ? LOCKFILE : MANIFEST,
      hash: sourceHash(site.source),
      ...(packages === undefined ? {} : { packages }),
    };
    writeFileSync(
      join(fresh, INSTALLED_FILE),
      `${JSON.stringify(installed)}\n`,
    );
    try {
      swap(fresh, nodeModules, join(staging, OLD), deps.rename);
    } catch (error) {
      throw new RefusedError(
        `The new packages could not take the place of ${nodeModules} (${messageOf(error)}). Stop the CMS, which can hold the old ones open, and run the command again.`,
      );
    }
    removeOlderStaging(target, staging);
    const notRun = INSTALL_SCRIPTS.filter(
      (name) => isRecord(siteScripts) && name in siteScripts,
    );
    if (notRun.length > 0)
      deps.print(
        `The site's own install scripts were not run: ${notRun.join(', ')}.`,
      );
    deps.print(
      `Installed the site's packages in ${nodeModules}. Start the CMS again to use them.`,
    );
    return 0;
  } finally {
    stopListening();
    removeStaging(staging, nodeModules, deps);
  }
}

/** Runs `clean` and ends the process when it is told to stop. Returns what takes that back. */
function onStop(clean: () => void): () => void {
  const stop = (signal: NodeJS.Signals): void => {
    clean();
    process.exit(128 + constants.signals[signal]);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return () => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  };
}

/** Deletes what earlier installs left in the target when they were killed. One that cannot be deleted is left. */
function removeOlderStaging(target: string, staging: string): void {
  for (const name of readdirSync(target)) {
    const folder = join(target, name);
    if (!name.startsWith(STAGING) || folder === staging) continue;
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // The next install tries again.
    }
  }
}

/** Deletes the folder of the install. It can hold the old packages, which another program may have open. */
function removeStaging(
  staging: string,
  nodeModules: string,
  deps: InstallDeps,
): void {
  // First, and on its own: it can hold a token.
  rmSync(join(staging, NPMRC), { force: true });
  const old = join(staging, OLD);
  if (existsSync(old) && !existsSync(nodeModules)) {
    deps.print(
      `The old packages are in ${old}: move that folder back to ${nodeModules}, or run the command again.`,
    );
    return;
  }
  try {
    rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    deps.print(
      `Warning: ${staging} could not be deleted (${messageOf(error)}). Nothing uses it: delete it by hand.`,
    );
  }
}

/** Runs the command and returns its exit code. */
export async function runSiteInstall(
  argv: readonly string[],
  deps: InstallDeps = realInstallDeps,
): Promise<number> {
  const options = installOptions(argv);
  if (options === undefined) {
    deps.print(USAGE);
    return 1;
  }
  try {
    return await install(options, deps);
  } catch (error) {
    deps.print(messageOf(error));
    return 1;
  }
}

/** Runs npm as `npm run` started it: its CLI file under this Node, with no shell. */
function runNpm(
  args: readonly string[],
  folder: string,
  print: (line: string) => void,
): Promise<number> {
  const npmCli = process.env.npm_execpath;
  if (npmCli === undefined) {
    print('Run this command through npm: npm run site:install');
    return Promise.resolve(1);
  }
  return new Promise((done) => {
    const child = spawn(process.execPath, [npmCli, ...args], {
      cwd: folder,
      env: npmEnvironment(process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // A command that is told to stop leaves no npm at work.
    const kill = (): void => {
      child.kill();
    };
    process.once('exit', kill);
    // Whole lines, so that no secret is cut in two.
    for (const stream of [child.stdout, child.stderr])
      createInterface({ input: stream }).on('line', print);
    child.once('error', (error) => {
      print(error.message);
      done(1);
    });
    child.once('close', (code) => {
      process.off('exit', kill);
      done(code ?? 1);
    });
  });
}

export const realInstallDeps: InstallDeps = {
  npm: runNpm,
  rename: renameSync,
  print: (line) => console.log(line),
  env: process.env,
};

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = await runSiteInstall(process.argv.slice(2));
}
