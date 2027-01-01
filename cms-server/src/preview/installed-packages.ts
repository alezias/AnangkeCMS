// What a site's own packages were installed from. `npm run site:install` puts them in a node_modules folder above the
// site's clone and leaves a small file in it with the hash of the lockfile. When a build fails, the server compares that
// hash with the lockfile of the commit: a difference explains the failure better than the import the build names. A bundle
// records the hash of the packages themselves, so an install of other ones after its build is seen at the next start.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';
import { readInside } from '../fs/read-inside.ts';

/** The file in the installed node_modules folder. npm does not list or remove a file whose name starts with a dot. */
export const INSTALLED_FILE = '.site-packages.json';

/** The files an install can be made from: the lockfile, or the package.json when the site has no npm lockfile. */
export const LOCKFILE = 'package-lock.json';
export const MANIFEST = 'package.json';

const MAX_INSTALLED_BYTES = 64 * 1024;
// A lockfile of a large site is a few MiB.
const MAX_SOURCE_BYTES = 32 * 1024 * 1024;

const InstalledSchema = z.object({
  source: z.enum([LOCKFILE, MANIFEST]),
  hash: z.string().min(1),
  packages: z.string().min(1).optional(),
});

/** The file an install was made from, the hash of its text, and the hash of what npm installed (packagesHashOf). */
export type Installed = z.output<typeof InstalledSchema>;

/** The hash of a lockfile or package.json. Line endings do not count: a checkout on Windows can have others. */
export function sourceHash(bytes: Buffer): string {
  // latin1 keeps every byte as it is, so only the line endings are changed.
  const text = bytes.toString('latin1').replaceAll('\r\n', '\n');
  return createHash('sha256').update(text, 'latin1').digest('hex');
}

/**
 * The hash of the packages npm installed, from the text of the lockfile it leaves in node_modules, or undefined when that
 * names none. Only its `packages` count: the rest names the site. The same package.json can bring other versions later.
 */
export function packagesHashOf(text: string): string | undefined {
  try {
    const { packages } = z
      .object({ packages: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(text));
    return createHash('sha256').update(JSON.stringify(packages)).digest('hex');
  } catch {
    return undefined;
  }
}

/** What the packages that `siteFolder` resolves were installed from, or undefined when the command did not install them. */
async function installedFor(
  siteFolder: string,
): Promise<Installed | undefined> {
  try {
    const manifest = createRequire(
      path.join(siteFolder, 'package.json'),
    ).resolve('astro/package.json');
    const nodeModules = path.dirname(path.dirname(manifest));
    const text = await readInside(
      nodeModules,
      INSTALLED_FILE,
      MAX_INSTALLED_BYTES,
    );
    return InstalledSchema.parse(JSON.parse(text.toString('utf8')));
  } catch {
    return undefined;
  }
}

/**
 * The hash of the installed packages seen from `folder`, or of the file they were installed from when npm left no list of
 * them. Undefined when the command did not install them.
 */
export async function installedHash(
  folder: string,
): Promise<string | undefined> {
  const installed = await installedFor(folder);
  return installed?.packages ?? installed?.hash;
}

const CHANGED = "The site's packages have changed since they were installed.";

/** What to do about changed packages: a deploy installs them in hosted mode, and the command does on a computer. */
export function packageChangeText(hosted: boolean, configFile: string): string {
  return hosted
    ? `${CHANGED} Deploy again, so that the image installs them.`
    : `${CHANGED} Stop the CMS, run npm run site:install -- "${configFile}" <site folder>, and start it again.`;
}

/** The bytes of `file` in the worktree, or undefined when it is not a regular file there or is too large. */
function sourceIn(worktree: string, file: string): Promise<Buffer | undefined> {
  return readInside(worktree, file, MAX_SOURCE_BYTES).catch(() => undefined);
}

/**
 * True when the packages that `siteDir`, a folder in `worktree`, resolves were installed from another lockfile than the
 * one there. False when they are the workspace's own, and when neither file can be read. A site that gained or lost its
 * lockfile has changed. The build that failed could write in the worktree, so no link is followed.
 */
export async function packagesChanged(
  worktree: string,
  siteDir: string,
): Promise<boolean> {
  const installed = await installedFor(path.resolve(worktree, siteDir));
  if (installed === undefined) return false;
  const lockfile = await sourceIn(worktree, path.join(siteDir, LOCKFILE));
  const source = lockfile === undefined ? MANIFEST : LOCKFILE;
  const bytes =
    lockfile ?? (await sourceIn(worktree, path.join(siteDir, MANIFEST)));
  if (bytes === undefined) return false;
  return source !== installed.source || sourceHash(bytes) !== installed.hash;
}
