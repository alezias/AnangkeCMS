// The packages a site names and does not have. A hosted install gets its site's packages when its image is
// built, so code that imports a newer one fails to build until the install is deployed again. The build's
// error names one import, and this names every package that is behind.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { readInside } from '../fs/read-inside.ts';

const MAX_MANIFEST_BYTES = 1024 * 1024;
const TABLES = ['dependencies', 'devDependencies'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// True when a node_modules folder at or above `folder` holds the package. Presence, not resolution: a package
// with no entry point for Node, such as a types package, is installed all the same.
function isInstalled(folder: string, name: string): boolean {
  let current = folder;
  for (;;) {
    if (existsSync(path.join(current, 'node_modules', name, 'package.json')))
      return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/**
 * The names in the `dependencies` and `devDependencies` of the package.json of `siteDir`, a folder in `worktree`, that
 * no node_modules folder at or above it holds. The build that failed could write there, so no link is followed. Empty
 * when the file is missing or cannot be read as JSON: the build's own error says what is wrong then.
 */
export async function missingPackages(
  worktree: string,
  siteDir: string,
): Promise<string[]> {
  const folder = path.resolve(worktree, siteDir);
  let manifest: unknown;
  try {
    manifest = JSON.parse(
      (
        await readInside(
          worktree,
          path.join(siteDir, 'package.json'),
          MAX_MANIFEST_BYTES,
        )
      ).toString('utf8'),
    );
  } catch {
    return [];
  }
  if (!isRecord(manifest)) return [];
  const names = TABLES.flatMap((table) => {
    const entries = manifest[table];
    return isRecord(entries) ? Object.keys(entries) : [];
  });
  return [...new Set(names)].filter((name) => !isInstalled(folder, name));
}
