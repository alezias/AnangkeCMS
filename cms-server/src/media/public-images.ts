// The listing of the image files of the site's folders: `public/` for GET /api/media/public, and `public/` and `src/`
// for the image usage index. A live walk of the working copy, never a bundle field, so a pull is seen at once. The walk
// never follows a symlink or a junction: not in the tree, not as the listed folder itself, and not as a component of the
// requested sub-folder, each of which is checked with `lstat`. A sub-folder with a `..` segment or a backslash is refused
// as it is written, not normalized. The public listing is capped, the walk stops at the first eligible image after the
// cap (which makes `truncated` exact; each folder it visits is still read and sorted in full), and a file that vanishes
// or changes type while the walk runs is skipped.
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { PublicMediaBody } from 'cms-contract';

/** The most files one listing holds. */
export const PUBLIC_IMAGE_CAP = 5000;

/** How many files are looked at (`lstat`) at once. */
const STAT_CONCURRENCY = 16;

/** An image extension at the end of a name, in any case. The same list as the missing-image warning (save/warnings.ts). */
export const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

/** Whether a path from the site folder names an image file of `public/`. */
export function isPublicImage(path: string): boolean {
  return path.startsWith('public/') && IMAGE_EXTENSION.test(path);
}

/** The same list, and TIFF, which an `image()` field of Astro also takes. */
export const SOURCE_IMAGE_EXTENSION =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|tiff)$/i;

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
 * The image files under `<siteFolder>/public/<folder>`, in path order, at most `cap`, with the URL the site serves each
 * one at. Returns undefined when the listing is refused (see `walkImages`).
 */
export async function listPublicImages(
  siteFolder: string,
  folder = '',
  cap = PUBLIC_IMAGE_CAP,
  pathOf: (segments: readonly string[]) => string = urlPathOf,
): Promise<PublicMediaBody | undefined> {
  const found = await walkImages(siteFolder, 'public', folder, cap);
  if (found === undefined) return undefined;
  return {
    files: found.files.map(({ segments, size }) => ({
      path: pathOf(segments),
      size,
    })),
    truncated: found.truncated,
  };
}

/**
 * Every image file under `<siteFolder>/public/` and `<siteFolder>/src/`, as paths from the site folder, sorted. Links
 * are not followed, so a folder that is itself a link gives nothing. `src/` also counts TIFF, which `image()` takes.
 */
export async function listSiteImages(siteFolder: string): Promise<string[]> {
  const files: string[] = [];
  for (const [top, extension] of [
    ['public', IMAGE_EXTENSION],
    ['src', SOURCE_IMAGE_EXTENSION],
  ] as const) {
    const found = await walkImages(siteFolder, top, '', Infinity, extension);
    for (const { segments } of found?.files ?? [])
      files.push([top, ...segments].join('/'));
  }
  return files.sort();
}

/** The extensions an `image()` field of Astro takes. */
export const SCHEMA_IMAGE_EXTENSION =
  /\.(?:png|jpe?g|gif|webp|avif|svg|tiff)$/i;

/** The files under `<siteFolder>/src/` that an `image()` field can name, as paths from the site folder, in path order,
 *  at most `cap`. A `src/` that is a link gives nothing. */
export async function listSourceImages(
  siteFolder: string,
  cap = PUBLIC_IMAGE_CAP,
): Promise<{ files: string[]; truncated: boolean }> {
  const found = await walkImages(
    siteFolder,
    'src',
    '',
    cap,
    SCHEMA_IMAGE_EXTENSION,
  );
  return {
    // A `?` or `#` starts a query in an import, so no field can name such a file.
    files: (found?.files ?? [])
      .map(({ segments }) => ['src', ...segments].join('/'))
      .filter((file) => !/[?#]/.test(file)),
    truncated: found?.truncated ?? false,
  };
}

/** One image file: its path below the walked top folder, and its size in bytes. */
interface FoundImage {
  readonly segments: readonly string[];
  readonly size: number;
}

/**
 * The image files under `<siteFolder>/<top>/<folder>`, in path order, at most `cap`. Returns undefined when the walk
 * is refused: the folder is refused by `folderSegmentsOf`, `<top>/` or a component of the folder is a link, or the
 * real path leaves the site's `<top>/`. A missing `<top>/` or folder has no files. Links inside the tree are
 * skipped.
 */
async function walkImages(
  siteFolder: string,
  top: 'public' | 'src',
  folder: string,
  cap: number,
  extension = IMAGE_EXTENSION,
): Promise<{ files: FoundImage[]; truncated: boolean } | undefined> {
  const base = folderSegmentsOf(folder);
  if (base === undefined) return undefined;
  const topPath = join(siteFolder, top);
  const rootKind = await kindOf(topPath);
  if (rootKind === 'link' || rootKind === 'other') return undefined;
  if (rootKind === 'missing') return { files: [], truncated: false };
  let start = topPath;
  for (const segment of base) {
    start = join(start, segment);
    const kind = await kindOf(start);
    if (kind === 'link') return undefined;
    if (kind !== 'folder') return { files: [], truncated: false };
  }
  // The links are refused above; this also catches a link in a folder above the site, and keeps the walk inside
  // the top folder.
  const site = await realFolder(siteFolder);
  const real = await realFolder(start);
  if (site === undefined || real === undefined) return undefined;
  const topReal = join(site, top);
  if (real !== topReal && !real.startsWith(topReal + sep)) return undefined;
  const files: FoundImage[] = [];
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
          extension.test(entry.name)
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
        files.push({ segments: next, size });
      }
    }
  };
  await walk(start, base);
  return { files, truncated };
}
