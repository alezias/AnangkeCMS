// `npm run site:deps -- <site folder> [--dev]`: installs in one command the packages that a site names in its
// dependencies (and with --dev its devDependencies) and the workspace lacks. The workspace holds the packages a site
// imports, so the install runs at the repo root with --no-save: it leaves package.json alone, and `npm ci` removes
// the packages it added. The command names every package the workspace already has, so npm keeps them: at its version
// for a registry range or tag, at the site's own spec for a git repository, a tarball, an alias or a local path.
// Relative paths are read from the repo root, where npm runs.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = resolve(import.meta.dirname, '..');
const REPLACED =
  "site:deps goes away in the next version. site:install replaces it: it installs the site's own packages, from its own lockfile, beside the CMS's. See docs/own-site.md.";
const USAGE = 'Usage: npm run site:deps -- <site folder> [--dev]';
/** npm's local prefixes: a file, a link, a workspace, or a git repository on this disk. */
const LOCAL_PREFIX = /^(?:file:|link:|workspace:|git\+file:)/i;
/** A drive: `C:\x`, `c:/x`, or the drive-relative `C:vendor`. One letter, so not a URL scheme. */
const DRIVE_SPEC = /^[a-z]:/i;
/** A name that starts with `.`, `/`, `\` (a UNC path) or `~/`. A `~` with no slash is a version range, such as `~6.0.3`. */
const PATH_SPEC = /^(?:[.\\/]|~[\\/])/;
/** Any other `scheme:` (`https:`, `git+https:`, `github:`, `npm:`, `NPM:`): a remote, a hosted git repository, or an alias. */
const SCHEME_SPEC = /^[a-z][a-z0-9+.-]+:/i;
/** The scp-like form `user@host:path` (`git@github.com:u/r.git`), which is git. */
const SCP_SPEC = /^[^/\\]+@[^/\\]+:/;
/** The GitHub shorthand `owner/repo`, with an optional `#ref`. npm reads it as git. A leading `@` is not shorthand: `@scope/name` is a folder. */
const SHORTHAND_SPEC = /^[a-z0-9._~-]+\/[a-z0-9._~-]+(?:#.*)?$/i;
/** A bare tarball file name (no folder), which npm reads as a local file. */
const BARE_TARBALL_SPEC = /^[^/\\:]+\.(?:tgz|tar|tar\.gz)$/i;

/**
 * True when npm would resolve the spec from the repo root, not from the site, as npm-package-arg classifies it: a file, a
 * link, a workspace or a path (relative, absolute, a drive, UNC), or a folder with a slash that is not `owner/repo`. Any
 * other `scheme:`, a scp-like address, `owner/repo`, a registry range or an alias is not local. The explicit local prefixes
 * come first, so a `file://` URL is local. site-deps.test.ts checks these cases against npm's own parser.
 */
export function isLocalSpec(spec: string): boolean {
  if (
    LOCAL_PREFIX.test(spec) ||
    DRIVE_SPEC.test(spec) ||
    PATH_SPEC.test(spec)
  ) {
    return true;
  }
  if (SCHEME_SPEC.test(spec) || SCP_SPEC.test(spec)) return false;
  if (SHORTHAND_SPEC.test(spec)) return false;
  if (/[\\/]/.test(spec)) return true;
  return BARE_TARBALL_SPEC.test(spec);
}

/**
 * True when the spec is a registry range or tag (`^1.2.3`, `1.0.0`, `>=1 <2`, `latest`): not a local path, a remote, a
 * hosted git repository or an alias. Only such a spec may be replaced by the version the workspace has.
 */
export function isRegistrySpec(spec: string): boolean {
  return (
    !isLocalSpec(spec) &&
    !SCHEME_SPEC.test(spec) &&
    !SCP_SPEC.test(spec) &&
    !SHORTHAND_SPEC.test(spec)
  );
}

/** A package a site names: its name, the version range (or other spec) the site gives it, and whether only devDependencies name it. */
export interface SitePackage {
  readonly name: string;
  readonly spec: string;
  readonly dev: boolean;
}

/** The fields of a package.json, read as a record when the value is an object (not an array, not null). */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** One dependency table of the package.json, as name and spec pairs. A missing table is empty; a table that is not an object of strings throws. */
function tableOf(
  packageJson: Record<string, unknown>,
  field: string,
): Array<[string, string]> {
  if (!Object.hasOwn(packageJson, field)) return [];
  const table = recordOf(packageJson[field]);
  if (table === undefined)
    throw new Error(`${field} in the package.json is not an object.`);
  const entries: Array<[string, unknown]> = Object.entries(table);
  return entries.map(([name, spec]) => {
    if (typeof spec !== 'string')
      throw new Error(`${field}.${name} in the package.json is not a string.`);
    return [name, spec];
  });
}

/**
 * The packages a site's package.json names: dependencies first, then devDependencies. A name in both keeps the
 * dependencies entry. Throws when the file is not an object or a table is not an object of strings.
 */
export function sitePackagesOf(packageJson: unknown): SitePackage[] {
  const record = recordOf(packageJson);
  if (record === undefined)
    throw new Error('The package.json is not a JSON object.');
  const found = new Map<string, SitePackage>();
  for (const [field, dev] of [
    ['dependencies', false],
    ['devDependencies', true],
  ] as const) {
    for (const [name, spec] of tableOf(record, field)) {
      if (!found.has(name)) found.set(name, { name, spec, dev });
    }
  }
  return [...found.values()];
}

/** The packages a run selects: the dependencies, and with `includeDev` the devDependencies too. */
export function selectedOf(
  packages: readonly SitePackage[],
  includeDev: boolean,
): SitePackage[] {
  return packages.filter((pkg) => includeDev || !pkg.dev);
}

/** A name and the spec npm gets: a range the site gives, or the version the workspace has. */
type NamedSpec = Pick<SitePackage, 'name' | 'spec'>;

/** What one run does with the site's packages. */
export interface InstallPlan {
  /** The selected packages the workspace lacks. They are installed at the spec the site gives. */
  readonly lacking: SitePackage[];
  /**
   * The packages the workspace has. Each keeps the version it has when the site gives a registry range or tag; otherwise
   * (a git repository, a tarball, an alias, a local path) it keeps the site's own spec, so npm never asks the registry
   * for a package of that name.
   */
  readonly kept: NamedSpec[];
  /** Every package of the one install, in the site's order: the kept ones as above, the lacking ones at their spec. */
  readonly install: NamedSpec[];
}

/**
 * The plan of a run. A devDependency the workspace has is kept even without `includeDev`: the install would otherwise
 * remove it, as it removes every package it does not name.
 */
export function planOf(
  packages: readonly SitePackage[],
  includeDev: boolean,
  installedVersion: (name: string) => string | undefined,
): InstallPlan {
  const lacking: SitePackage[] = [];
  const kept: NamedSpec[] = [];
  const install: NamedSpec[] = [];
  for (const pkg of packages) {
    const version = installedVersion(pkg.name);
    if (version !== undefined) {
      const spec = isRegistrySpec(pkg.spec) ? version : pkg.spec;
      kept.push({ name: pkg.name, spec });
      install.push({ name: pkg.name, spec });
    } else if (includeDev || !pkg.dev) {
      lacking.push(pkg);
      install.push({ name: pkg.name, spec: pkg.spec });
    }
  }
  return { lacking, kept, install };
}

/** The npm arguments of the one install: every package as `name@spec`, with --no-save. */
export function installArgsOf(packages: readonly NamedSpec[]): string[] {
  return [
    'install',
    '--no-save',
    ...packages.map(({ name, spec }) => `${name}@${spec}`),
  ];
}

/**
 * The version of a package the workspace has installed, read from its folder in `workspace`'s node_modules, or undefined
 * when the folder has no package.json with a version. The folder is read, not resolved: a package whose exports have
 * only an `import` condition is found, where `require.resolve` does not find it.
 */
export function installedVersionOf(
  workspace: string,
  name: string,
): string | undefined {
  const file = join(
    workspace,
    'node_modules',
    ...name.split('/'),
    'package.json',
  );
  if (!existsSync(file)) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const version = recordOf(value)?.version;
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

/** The folder of a run and whether `--dev` is given. Undefined for an unknown flag, or when there is not exactly one folder. */
export function optionsOf(
  argv: readonly string[],
): { folder: string; includeDev: boolean } | undefined {
  const flags = argv.filter((arg) => arg.startsWith('--'));
  const [folder, ...others] = argv.filter((arg) => !arg.startsWith('--'));
  if (folder === undefined || others.length > 0) return undefined;
  if (flags.some((flag) => flag !== '--dev')) return undefined;
  return { folder, includeDev: flags.includes('--dev') };
}

/** The effects of the command. `realSiteDepsDeps` holds the real ones. */
export interface SiteDepsDeps {
  /** The text of a file, or undefined when there is no file. */
  readFile(path: string): string | undefined;
  /** The version of `name` the workspace has installed, or undefined when it has none (the rule `installedVersionOf` uses). */
  installedVersion(name: string): string | undefined;
  /** Runs npm with `args` at the repo root and returns its exit code. */
  npm(args: string[]): number;
  print(line: string): void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Parses a package.json text. Throws with the file's name when it is not JSON. */
function parsedOf(text: string, file: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    throw new Error(`${file} is not valid JSON.`);
  }
}

function listOf(packages: readonly NamedSpec[]): string {
  return packages.map(({ name, spec }) => `${name}@${spec}`).join(', ');
}

/** The refusal for packages whose spec is a local path: npm would resolve it from the repo root, so the command installs nothing. */
function localRefusalOf(packages: readonly NamedSpec[]): string {
  return `These packages name a local path, which npm would resolve from the repo root: ${listOf(packages)}. Install them by hand.`;
}

/** Runs the command and returns its exit code: 0 when every selected package is installed, or after one install that worked. */
export function runSiteDeps(
  argv: readonly string[],
  deps: SiteDepsDeps,
): number {
  const options = optionsOf(argv);
  if (options === undefined) {
    deps.print(USAGE);
    return 1;
  }
  const { includeDev } = options;
  const folder = resolve(options.folder);
  const file = join(folder, 'package.json');
  const text = deps.readFile(file);
  if (text === undefined) {
    deps.print(`No package.json in ${folder}. ${USAGE}`);
    return 1;
  }
  let packages: SitePackage[];
  try {
    packages = sitePackagesOf(parsedOf(text, file));
  } catch (error) {
    deps.print(messageOf(error));
    return 1;
  }
  const selected = selectedOf(packages, includeDev);
  const local = selected.filter((pkg) => isLocalSpec(pkg.spec));
  if (local.length > 0) {
    deps.print(localRefusalOf(local));
    return 1;
  }
  const plan = planOf(packages, includeDev, deps.installedVersion);
  if (plan.lacking.length === 0) {
    deps.print(
      `All ${selected.length} packages of ${folder} resolve from the workspace. Nothing to install.`,
    );
    return 0;
  }
  const installedLocal = plan.install.filter((entry) =>
    isLocalSpec(entry.spec),
  );
  if (installedLocal.length > 0) {
    deps.print(localRefusalOf(installedLocal));
    return 1;
  }
  const keeping =
    plan.kept.length > 0
      ? `. Keeping ${plan.kept.length} installed package(s): ${listOf(plan.kept)}`
      : '';
  deps.print(
    `Installing ${plan.lacking.length} package(s) the workspace lacks, in one npm install --no-save: ${listOf(plan.lacking)}${keeping}`,
  );
  const code = deps.npm(installArgsOf(plan.install));
  if (code !== 0) {
    deps.print(
      `npm install failed with exit code ${code}. Read the lines above.`,
    );
    return code;
  }
  deps.print(
    `Installed ${plan.lacking.length} package(s). npm ci removes them: run this command again after an npm ci.`,
  );
  return 0;
}

/**
 * Runs npm the way `npm run` started it: its CLI file under this Node, with the arguments as an argv array (no shell, so
 * a spec from a site's package.json is never read by one). Without `npm_execpath` (the command was run with Node
 * directly) the CLI cannot be located, so it says to use `npm run` and returns 1.
 */
export function npmOf(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  run: typeof spawnSync = spawnSync,
): number {
  const npmCli = env.npm_execpath;
  if (npmCli === undefined) {
    console.log(
      `Run this command through npm: ${USAGE.replace('Usage: ', '')}`,
    );
    return 1;
  }
  return (
    run(process.execPath, [npmCli, ...args], {
      cwd: REPO,
      stdio: 'inherit',
      windowsHide: true,
    }).status ?? 1
  );
}

export const realSiteDepsDeps: SiteDepsDeps = {
  readFile: (path) =>
    existsSync(path) ? readFileSync(path, 'utf8') : undefined,
  installedVersion: (name) => installedVersionOf(REPO, name),
  npm: npmOf,
  print: (line) => console.log(line),
};

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  console.log(REPLACED);
  process.exitCode = runSiteDeps(process.argv.slice(2), realSiteDepsDeps);
}
