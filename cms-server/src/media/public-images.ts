// The listing of the image files under the site's `public/` folder (WORKPLAN 3.10f, GET /api/media/public). A live walk of
// the working copy, never a bundle field, so a pull is seen at once. The walk never follows a symlink or a junction: not
// in the tree, not as `public/` itself, and not as a component of the requested sub-folder, each of which is checked with
// `lstat`. A sub-folder with a `..` segment or a backslash is refused as it is written, not normalized. The output is
// capped, the walk stops at the first eligible image after the cap (which makes `truncated` exact; each folder it visits is
// still read and sorted in full), and a file that vanishes or changes type while the
// walk runs is skipped.
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { PublicMediaBody } from 'cms-contract';

/** The most files one listing holds. */
export const PUBLIC_IMAGE_CAP = 5000;

/** How many files are looked at (`lstat`) at once. */
const STAT_CONCURRENCY = 16;

/** An image extension at the end of a name, in any case. The same list as the missing-image warning (save/warnings.ts). */
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

/** A Windows drive prefix (`C:`), which makes a path absolute there. */
const DRIVE_PREFIX = /^[a-z]:/i;

/**
 * The segments of a sub-folder of `public/` as the caller wrote it, or undefined when the folder is refused. A folder
 * with a backslash, a `..` segment anywhere, a leading `/`, a drive or a NUL is refused. `.` and empty segments are
 * dropped. An empty folder is `public/` itself.
 */
export function folderSegmentsOf(folder: string): string[] | undefined {
  if (
    folder.startsWith('/') ||
    DRIVE_PREFIX.test(folder) ||
    folder.includes('\\') ||
    folder.includes('\0')
  )
    return undefined;
  const parts = folder.split('/');
  if (parts.includes('..')) return undefined;
  return parts.filter((part) => part !== '' && part !== '.');
}

/** What `lstat` says about a path: a real folder, a link of any kind, something else, or nothing. */
async function kindOf(
  path: string,
): Promise<'folder' | 'link' | 'other' | 'missing'> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return 'link';
    return info.isDirectory() ? 'folder' : 'other';
  } catch {
    return 'missing';
  }
}

/** The real path of a folder, or undefined when it cannot be resolved. */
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

/** The size of a regular file, or undefined when it is gone or is no longer a regular file. */
async function sizeOfFile(path: string): Promise<number | undefined> {
  try {
    const info = await lstat(path);
    return info.isFile() ? info.size : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The image files under `<siteFolder>/public/<folder>`, in path order, at most `cap`. Returns undefined when the listing
 * is refused: the folder is refused by `folderSegmentsOf`, `public/` or a component of the folder is a link, or the
 * real path leaves the site's `public/`. A missing `public/` or folder is an empty listing. Links inside the tree are
 * skipped.
 */
export async function listPublicImages(
  siteFolder: string,
  folder = '',
  cap = PUBLIC_IMAGE_CAP,
): Promise<PublicMediaBody | undefined> {
  const base = folderSegmentsOf(folder);
  if (base === undefined) return undefined;
  const publicPath = join(siteFolder, 'public');
  const rootKind = await kindOf(publicPath);
  if (rootKind === 'link' || rootKind === 'other') return undefined;
  if (rootKind === 'missing') return { files: [], truncated: false };
  let start = publicPath;
  for (const segment of base) {
    start = join(start, segment);
    const kind = await kindOf(start);
    if (kind === 'link') return undefined;
    if (kind !== 'folder') return { files: [], truncated: false };
  }
  // The links are refused above; this also catches a link in a folder above the site, and keeps the walk inside public/.
  const site = await realFolder(siteFolder);
  const real = await realFolder(start);
  if (site === undefined || real === undefined) return undefined;
  const publicReal = join(site, 'public');
  if (real !== publicReal && !real.startsWith(publicReal + sep))
    return undefined;
  const files: { path: string; size: number }[] = [];
  let truncated = false;
  const walk = async (
    directory: string,
    segments: readonly string[],
  ): Promise<void> => {
    const entries = await entriesOf(directory);
    for (
      let at = 0;
      at < entries.length && !truncated;
      at += STAT_CONCURRENCY
    ) {
      const window = entries.slice(at, at + STAT_CONCURRENCY);
      const sizes = await Promise.all(
        window.map((entry) =>
          entry.isFile() &&
          !entry.name.includes('\\') &&
          IMAGE_EXTENSION.test(entry.name)
            ? sizeOfFile(join(directory, entry.name))
            : Promise.resolve(undefined),
        ),
      );
      for (const [index, entry] of window.entries()) {
        if (truncated) return;
        if (entry.isSymbolicLink() || entry.name.includes('\\')) continue;
        const next = [...segments, entry.name];
        if (entry.isDirectory()) {
          await walk(join(directory, entry.name), next);
          continue;
        }
        const size = sizes[index];
        if (size === undefined) continue;
        if (files.length === cap) {
          truncated = true;
          return;
        }
        files.push({ path: urlPathOf(next), size });
      }
    }
  };
  await walk(start, base);
  return { files, truncated };
}
