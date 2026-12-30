// An image uploaded into the site's `public/` folder. The field holds its final public path from the upload on, and
// the file is written by the next save. The name ends in the first characters of the hash of its bytes, so the staged
// file is found again from the path alone: nothing is kept between the upload and the save.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withBase, withoutBase } from 'cms-contract';
import { errorCode } from '../fs/atomic.ts';
import { linkedPartOf } from './linked.ts';
import { MEDIA_FORMATS, type MediaFormat } from './measure.ts';
import { folderSegmentsOf, IMAGE_EXTENSION } from './public-images.ts';
import { cutQueryAndHash, decodedOf, isRootPath } from './public-path.ts';
import { stagedFormat } from './staging.ts';

/** How many characters of the hash of the bytes end an uploaded file's name. */
const HASH_LENGTH = 8;

/** The most characters of the original name that a file name keeps. */
const SLUG_LENGTH = 60;

/** A file name that ends in `-<hash>.<format>`. */
const HASHED_NAME = new RegExp(
  `-([0-9a-f]{${HASH_LENGTH}})\\.(${MEDIA_FORMATS.join('|')})$`,
);

/** The readable part of a file name, from the original name: lower-case ASCII letters and digits with `-` between. */
export function slugOf(name: string): string {
  const slug = name
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, SLUG_LENGTH)
    .replace(/-$/, '');
  return slug === '' ? 'image' : slug;
}

/**
 * The segments below `public/` of the image file that a value names, with the site's `base` removed. The value comes
 * from content or from a request, so it is read with the path guard of the public listing: no `..` segment, backslash
 * or drive, however it is encoded. Undefined for any other value.
 */
export function publicFileOf(
  value: string,
  base: string | undefined,
): string[] | undefined {
  if (!isRootPath(value)) return undefined;
  const path = decodedOf(cutQueryAndHash(withoutBase(base, value)));
  const segments = folderSegmentsOf(path.slice(1));
  // A colon names a drive or, on Windows, an alternate data stream of a file.
  if (segments === undefined || segments.some((name) => name.includes(':')))
    return undefined;
  return IMAGE_EXTENSION.test(segments.at(-1) ?? '') ? segments : undefined;
}

/**
 * The text a field writes for a file under `public/`: the URL path, with the site's `base` when the value the field
 * holds (`current`) is written with it. A choice of an existing image and an upload both take it from here. A path
 * that starts with the base's own name takes the base too, so that removing it gives the file back.
 */
export function publicValueOf(
  segments: readonly string[],
  current: string | undefined,
  base: string | undefined,
): string {
  const path = `/${segments.map(encodeURIComponent).join('/')}`;
  const based = (text: string) => withoutBase(base, text) !== text;
  return (current !== undefined && isRootPath(current) && based(current)) ||
    based(path)
    ? withBase(base, path)
    : path;
}

/** Whether `public/<segments>` is a folder that no link leads to. */
async function isFolder(
  siteFolder: string,
  segments: readonly string[],
): Promise<boolean> {
  const path = ['public', ...segments].join('/');
  if ((await linkedPartOf(siteFolder, path)) !== undefined) return false;
  try {
    return (await lstat(join(siteFolder, path))).isDirectory();
  } catch {
    return false;
  }
}

/** Whether `public/<folder>` has a file of exactly this name, in the same letter case, that holds `bytes`. */
async function holds(
  siteFolder: string,
  folder: readonly string[],
  name: string,
  bytes: Uint8Array,
): Promise<boolean> {
  if (!(await isFolder(siteFolder, folder))) return false;
  const directory = join(siteFolder, 'public', ...folder);
  const entries = await readdir(directory, { withFileTypes: true });
  if (!entries.some((entry) => entry.name === name && entry.isFile()))
    return false;
  return (await readFile(join(directory, name))).equals(bytes);
}

export interface PublicUpload {
  readonly siteFolder: string;
  /** `media.publicFolder`, from `public/`. */
  readonly publicFolder: string;
  readonly base: string | undefined;
  /** The name of the file the user picked. */
  readonly name: string;
  /** The value the field holds, when it holds one. */
  readonly current: string | undefined;
  /** The bytes that will be written, their hash and their format. */
  readonly bytes: Uint8Array;
  readonly id: string;
  readonly format: MediaFormat;
}

/**
 * The path the field takes for an upload. The folder is that of the current value, when it names a file under `public/`
 * whose folder exists, and else `publicFolder`. A file of the plain name there that holds the same bytes is that image
 * already, so its path is the answer; else the name ends in the hash of the bytes.
 */
export async function publicUploadPath(upload: PublicUpload): Promise<string> {
  const { siteFolder, base, current, bytes, id, format } = upload;
  const from =
    current === undefined
      ? undefined
      : publicFileOf(current, base)?.slice(0, -1);
  const folder =
    from !== undefined && (await isFolder(siteFolder, from))
      ? from
      : upload.publicFolder.split('/').filter((name) => name !== '');
  const slug = slugOf(upload.name);
  const plain = `${slug}.${format}`;
  const name = (await holds(siteFolder, folder, plain, bytes))
    ? plain
    : `${slug}-${id.slice(0, HASH_LENGTH)}.${format}`;
  return publicValueOf([...folder, name], current, base);
}

/** The names in the staging folder; none when there is no folder yet. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  }
}

/**
 * The staged file that an uploaded file's name stands for: the one whose hash starts with the name's hash, in the same
 * format. Undefined for a name with no hash, and when none or more than one staged file fits.
 */
export async function stagedFileOf(
  stagingDir: string,
  fileName: string,
  list: (folder: string) => Promise<string[]> = namesIn,
): Promise<string | undefined> {
  const match = HASHED_NAME.exec(fileName);
  if (match === null) return undefined;
  const [, hash = '', format = ''] = match;
  const found = (await list(stagingDir)).filter(
    (name) => stagedFormat(name) === format && name.startsWith(hash),
  );
  return found.length === 1 ? found[0] : undefined;
}
