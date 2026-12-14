// The listing of the image files under the site's `public/` folder (WORKPLAN 3.10f, GET /api/media/public). A live walk of
// the working copy, never a bundle field, so a pull is seen at once. The walk never follows a symlink and never leaves
// `public/`: an optional sub-folder is checked on its segments first and on its real path after, and a file name with a
// backslash is not listed (its URL would be ambiguous). The output is capped, and a flag says when the cap cut the list.
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { PublicMediaBody } from 'cms-contract';

/** The most files one listing holds. */
export const PUBLIC_IMAGE_CAP = 5000;

/** An image extension at the end of a name, in any case. The same list as the missing-image warning (save/warnings.ts). */
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

/** A Windows drive prefix (`C:`), which makes a path absolute there. */
const DRIVE_PREFIX = /^[a-z]:/i;

/**
 * The segments of a sub-folder of `public/` as the caller wrote it, or undefined when the folder is refused. Backslashes
 * count as `/`. A folder that is absolute (a leading `/` or a drive), holds a NUL, or climbs above `public/` is refused;
 * `a/../b` stays inside and is allowed. An empty folder is `public/` itself.
 */
export function folderSegmentsOf(folder: string): string[] | undefined {
  const text = folder.replaceAll('\\', '/');
  if (text.startsWith('/') || DRIVE_PREFIX.test(text) || text.includes('\0'))
    return undefined;
  const segments: string[] = [];
  for (const part of text.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') segments.push(part);
    else if (segments.length > 0) segments.pop();
    else return undefined;
  }
  return segments;
}

/** The real path of a folder, or undefined when it does not exist. */
async function realFolder(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch {
    return undefined;
  }
}

/** The URL path of a file: each segment percent-encoded, as the site serves it. */
function urlPathOf(segments: readonly string[]): string {
  return `/${segments.map(encodeURIComponent).join('/')}`;
}

/** The directory entries of a folder, in name order. A folder that cannot be read has none. */
async function entriesOf(path: string) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
  } catch {
    return [];
  }
}

/**
 * The image files under `<siteFolder>/public/<folder>`, in path order, at most `cap`. Returns undefined when `folder` is
 * refused (see `folderSegmentsOf`) or resolves outside `public/` through a symlink. A missing `public/` or folder is an
 * empty listing. Symlinks, files and folders alike, are skipped.
 */
export async function listPublicImages(
  siteFolder: string,
  folder = '',
  cap = PUBLIC_IMAGE_CAP,
): Promise<PublicMediaBody | undefined> {
  const base = folderSegmentsOf(folder);
  if (base === undefined) return undefined;
  const publicRoot = await realFolder(join(siteFolder, 'public'));
  if (publicRoot === undefined) return { files: [], truncated: false };
  const start = await realFolder(join(publicRoot, ...base));
  if (start === undefined) return { files: [], truncated: false };
  if (start !== publicRoot && !start.startsWith(publicRoot + sep))
    return undefined;
  const files: { path: string; size: number }[] = [];
  let truncated = false;
  const walk = async (
    directory: string,
    segments: readonly string[],
  ): Promise<void> => {
    for (const entry of await entriesOf(directory)) {
      if (truncated) return;
      if (entry.isSymbolicLink() || entry.name.includes('\\')) continue;
      const next = [...segments, entry.name];
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full, next);
      } else if (entry.isFile() && IMAGE_EXTENSION.test(entry.name)) {
        if (files.length === cap) {
          truncated = true;
          return;
        }
        files.push({ path: urlPathOf(next), size: (await lstat(full)).size });
      }
    }
  };
  await walk(start, base);
  return { files, truncated };
}
