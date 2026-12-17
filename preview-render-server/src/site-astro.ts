// The Astro a site is built and rendered with: the one the site's folder resolves, as cms-server's start-up check
// resolves it (cms-server/src/preview/dependencies.ts). It is never this workspace's copy unless the site resolves to
// that copy. A site with no Astro in reach, or one outside the supported range, is refused.
import fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The Astro versions the preview supports: from 7.3.1, the oldest version a real site uses (the e2e fixture
 * test/fixtures/own-astro-site pins it), up to the next major. The package that loads into the site declares the
 * same range as its peerDependency, and a unit test keeps the two equal.
 */
export const SUPPORTED_ASTRO_RANGE = '>=7.3.1 <8.0.0';
const LOWEST_SUPPORTED: Version = [7, 3, 1];
const NEXT_MAJOR: Version = [8, 0, 0];

type Version = readonly [number, number, number];
interface ParsedVersion {
  readonly core: Version;
  readonly prerelease: boolean;
}
type SiteAstroErrorCode = 'no-astro' | 'unsupported-version';

/** The Astro that the preview builds and renders with, as the site resolves it. */
export interface SiteAstro {
  /** The astro package folder that the site resolves (`node_modules/astro`). */
  readonly packageRoot: string;
  /** The file that `import 'astro'` loads. */
  readonly entry: string;
  /** The `version` in the package's package.json. */
  readonly version: string;
}

/** Thrown when the site has no Astro in reach (`no-astro`) or its Astro is outside the supported range (`unsupported-version`). */
export class SiteAstroError extends Error {
  readonly code: SiteAstroErrorCode;

  constructor(code: SiteAstroErrorCode, message: string) {
    super(message);
    this.name = 'SiteAstroError';
    this.code = code;
  }
}

/**
 * The Astro that `siteRoot` resolves, with its folder, entry and version. Throws `SiteAstroError` when Node finds no
 * astro package from the folder upward (`no-astro`), or when the version is not in SUPPORTED_ASTRO_RANGE
 * (`unsupported-version`). The message names the folder, and for a version both the site's version and the range.
 * A pre-release of a supported version is refused unless PREVIEW_ALLOW_PRERELEASE_ASTRO is `1` (the canary's override),
 * and then one line naming the version is written to stderr.
 */
export function resolveSiteAstro(siteRoot: string): SiteAstro {
  const folder = path.resolve(siteRoot);
  const requireFromSite = createRequire(path.join(folder, 'package.json'));
  let manifestFile: string;
  let entry: string;
  try {
    manifestFile = requireFromSite.resolve('astro/package.json');
    entry = requireFromSite.resolve('astro');
  } catch {
    throw new SiteAstroError(
      'no-astro',
      `No astro is installed for the site at ${folder}: Node finds none in that folder or above it. Install the Astro version the site's package.json names before the preview is built.`,
    );
  }
  const packageRoot = path.dirname(manifestFile);
  const version = versionOf(manifestFile);
  if (version === undefined)
    throw new SiteAstroError('no-astro', `${manifestFile} has no version`);
  const found = parseVersion(version);
  if (
    found === undefined ||
    compareVersions(found.core, LOWEST_SUPPORTED) < 0 ||
    compareVersions(found.core, NEXT_MAJOR) >= 0 ||
    (found.prerelease && process.env.PREVIEW_ALLOW_PRERELEASE_ASTRO !== '1')
  ) {
    throw new SiteAstroError(
      'unsupported-version',
      `The site's Astro is ${version} (${packageRoot}), but the preview supports Astro ${SUPPORTED_ASTRO_RANGE}. Install a supported version in the site's folder and build again.`,
    );
  }
  if (found.prerelease)
    process.stderr.write(
      `Astro ${version} is a pre-release, accepted because PREVIEW_ALLOW_PRERELEASE_ASTRO=1 (canary only).\n`,
    );
  return { packageRoot, entry, version };
}

/**
 * Links the site's Astro package into a bundle folder as `node_modules/astro`. The bundle's own imports of `astro/...`
 * (its server entry and the adapter) resolve through that folder, so the render runs the copy the build ran, and no
 * copy is made. A junction on Windows (no administrator rights needed), a symlink elsewhere. Node removes a link as a
 * link, so deleting a bundle leaves the site's Astro in place.
 */
export function linkSiteAstro(outDir: string, packageRoot: string): void {
  const nodeModules = path.join(outDir, 'node_modules');
  fs.mkdirSync(nodeModules, { recursive: true });
  fs.symlinkSync(packageRoot, path.join(nodeModules, 'astro'), 'junction');
}

/**
 * Makes the `astro` imports of the modules under `packageDir` resolve from the site's folder, so code that the CMS loads
 * from its own node_modules and runs in the build (the Node adapter's build-time hooks) uses the site's Astro. The
 * imports of every other module keep their own resolution. Returns the hook's handle: `deregister()` removes it.
 */
export function resolveAstroFromSite(
  siteRoot: string,
  packageDir: string,
): { deregister(): void } {
  const siteManifest = pathToFileURL(
    path.join(path.resolve(siteRoot), 'package.json'),
  ).href;
  const packagePrefix = `${pathToFileURL(path.resolve(packageDir)).href}/`;
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier === 'astro' || specifier.startsWith('astro/')) &&
        context.parentURL?.startsWith(packagePrefix) === true
      ) {
        return nextResolve(specifier, { ...context, parentURL: siteManifest });
      }
      return nextResolve(specifier, context);
    },
  });
}

/** The `version` of a package.json, or undefined when the file has none as a string. */
function versionOf(manifestFile: string): string | undefined {
  const parsed: unknown = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const version: unknown = Reflect.get(parsed, 'version');
  return typeof version === 'string' ? version : undefined;
}

// `X.Y.Z`, then an optional pre-release tag (`-beta.0`) and optional build metadata (`+build.5`). npm's range
// `>=7.3.1 <8.0.0` excludes pre-releases, so resolveSiteAstro refuses a pre-release unless the canary override is on.
const VERSION =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(version: string): ParsedVersion | undefined {
  const match = VERSION.exec(version);
  if (match === null) return undefined;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] !== undefined,
  };
}

function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
