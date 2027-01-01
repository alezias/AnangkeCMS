// The versions of the packages that the site's Astro and this workspace both load, as each side resolves them. The
// preview build (build.ts) and `npm run doctor` (scripts/doctor.ts) print the differences, because the preview can then
// run another copy of a package than the site's own build does. Only node builtins are imported, so both callers can
// use it.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The packages that Astro and the preview code both load. */
const SHARED_PACKAGES = ['vite', 'shiki', 'zod', 'unstorage'] as const;

/** A shared package that the site's Astro and this workspace resolve at different versions. */
export interface VersionDifference {
  readonly name: string;
  /** The version the site's Astro resolves. */
  readonly site: string;
  /** The version this workspace resolves. */
  readonly workspace: string;
}

/** Resolves a request (a package name or `name/package.json`) to a file; throws when there is none. */
type Resolver = (request: string) => string;

interface Manifest {
  readonly name: string | undefined;
  readonly version: string | undefined;
}

/** The name and version of a package.json, or undefined when the file is missing or does not hold a JSON object. */
function readManifest(file: string): Manifest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const name: unknown = Reflect.get(parsed, 'name');
  const version: unknown = Reflect.get(parsed, 'version');
  return {
    name: typeof name === 'string' ? name : undefined,
    version: typeof version === 'string' ? version : undefined,
  };
}

/**
 * The package.json of `name` when its exports leave out `./package.json` (unstorage does): the nearest one above the
 * package's entry whose name is `name`. Files such as dist/package.json that name no package are passed over.
 */
function manifestAboveEntry(
  name: string,
  resolve: Resolver,
): string | undefined {
  let entry: string;
  try {
    entry = resolve(name);
  } catch {
    return undefined;
  }
  let folder = dirname(entry);
  let file = join(folder, 'package.json');
  while (readManifest(file)?.name !== name) {
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
    file = join(folder, 'package.json');
  }
  return file;
}

/** The version of `name` that `resolve` finds, or undefined when it finds none or its package.json cannot be read. */
function installedVersion(name: string, resolve: Resolver): string | undefined {
  let file: string | undefined;
  try {
    file = resolve(`${name}/package.json`);
  } catch {
    file = manifestAboveEntry(name, resolve);
  }
  return file === undefined ? undefined : readManifest(file)?.version;
}

/**
 * The shared packages that differ between the site's Astro and this workspace. `siteAstro` is the astro package's
 * folder; its own packages come first, then the packages above it, as Node resolves them. `workspaceFile` is a file of
 * the workspace whose resolution the preview uses; the default is this module, which sits beside the build's files. A
 * package missing on either side has no version to compare, so it is no difference.
 */
export function versionDifferences(
  siteAstro: string,
  workspaceFile: string = fileURLToPath(import.meta.url),
): VersionDifference[] {
  const fromSite = createRequire(join(siteAstro, 'package.json'));
  const fromWorkspace = createRequire(workspaceFile);
  const differences: VersionDifference[] = [];
  for (const name of SHARED_PACKAGES) {
    const site = installedVersion(name, (request) => fromSite.resolve(request));
    const workspace = installedVersion(name, (request) =>
      fromWorkspace.resolve(request),
    );
    if (site !== undefined && workspace !== undefined && site !== workspace) {
      differences.push({ name, site, workspace });
    }
  }
  return differences;
}

/** The package.json of the astro that `folder` resolves, or undefined when it resolves none. */
function astroManifestFrom(folder: string): string | undefined {
  try {
    return createRequire(join(folder, 'package.json')).resolve(
      'astro/package.json',
    );
  } catch {
    return undefined;
  }
}

/**
 * One line that names every shared package that differs, for the site at `siteFolder` whose bundles are in
 * `bundlesFolder`, or no line. A bundle finds its packages in the folders above it. When those give the Astro that the
 * site resolves, the build and the render both run on the site's packages, and there is nothing to warn of. Otherwise
 * the site has an Astro that its bundles do not reach, and they load the other packages from this workspace. No line
 * either when the folder resolves no Astro at all.
 */
export function packageVersionWarnings(
  siteFolder: string,
  bundlesFolder: string,
  workspaceFile?: string,
): string[] {
  const siteAstro = astroManifestFrom(siteFolder);
  if (siteAstro === undefined || siteAstro === astroManifestFrom(bundlesFolder))
    return [];
  const differences = versionDifferences(dirname(siteAstro), workspaceFile).map(
    ({ name, site, workspace }) => `${name} ${site} (${workspace})`,
  );
  return differences.length === 0
    ? []
    : [
        `the site's Astro uses other versions than the workspace (in brackets), so the preview can differ from the site's own build: ${differences.join(', ')}`,
      ];
}
