// Which file a copy of a document is written to, and whether it can be copied at all. A copy keeps the shape and the
// extension of its source, and every relative path in it has to name the same file as in the source.
import type { SchemaBody } from 'cms-contract';

type SchemaEntry = SchemaBody['collections'][number];

/** How the source lies below its loader: its folder there, its extension, and whether it is the `index` of a folder of
 *  its own. */
export interface CopyLayout {
  readonly folder: string;
  readonly extension: string;
  readonly nested: boolean;
}

/** A path as its parts, without the empty and `.` ones. */
const clean = (path: string): string =>
  path
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/');

const parentOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf('/'), 0));

const folderOfKey = (key: string): string =>
  parentOf(key.slice(key.indexOf('/') + 1));

/** The id the build gives a folder, for the names whose answer is certain: letters, digits, spaces, `_` and `-`. */
function idFolderOf(folder: string): string | undefined {
  const parts = folder === '' ? [] : folder.split('/');
  return parts.every((part) => /^[A-Za-z0-9 _-]+$/.test(part))
    ? parts.map((part) => part.toLowerCase().replaceAll(' ', '-')).join('/')
    : undefined;
}

/** The layout of the document `key`, held in `file` (from the site folder). Undefined when a copy beside it would not be
 *  in the folder of its id, so that no copy can be named: its entries share a file, say. */
export function copyLayoutOf(
  entry: SchemaEntry | undefined,
  key: string,
  file: string | undefined,
): CopyLayout | undefined {
  const loader = entry?.loader;
  if (loader?.kind !== 'glob' || loader.customId === true) return undefined;
  if (file === undefined) return undefined;
  const base = clean(loader.base ?? '');
  const path = clean(file);
  if (base !== '' && !path.startsWith(`${base}/`)) return undefined;
  const rel = base === '' ? path : path.slice(base.length + 1);
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const nested = name.slice(0, dot) === 'index' && rel.includes('/');
  const folder = nested ? parentOf(parentOf(rel)) : parentOf(rel);
  const ids = folderOfKey(key);
  return folder === ids || idFolderOf(folder) === ids
    ? { folder, extension: name.slice(dot + 1), nested }
    : undefined;
}

/** The file of the copy `key` of a source with this layout, from the site folder: beside it, or as the `index` of a folder
 *  beside its folder. */
export function copyFileOf(
  entry: SchemaEntry | undefined,
  layout: CopyLayout,
  key: string,
): string {
  const name = key.slice(key.lastIndexOf('/') + 1);
  const leaf = layout.nested
    ? `${name}/index.${layout.extension}`
    : `${name}.${layout.extension}`;
  return clean(`${entry?.loader?.base ?? ''}/${layout.folder}/${leaf}`);
}

const ABSOLUTE = /^(?:\/|#|[~@]|[a-z][a-z0-9+.-]*:)/i;
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg|tiff?)$/i;

/** What a Markdown or MDX text points at: links, pictures, definitions, HTML addresses and imports. */
const DESTINATIONS = [
  /\]\(\s*<?([^)\s>]+)/g,
  /^ {0,3}\[[^\]\n]+\]:\s*<?([^\s>]+)/gm,
  /\b(?:src|href|poster|srcset)\s*=\s*\{?\s*["'`]([^"'`]+)/gi,
  /\b(?:from|import)\s*\(?\s*["'](\.[^"']*)["']/g,
];

/** Whether a text is, whole, a relative path of a file: `./` or `../` with an extension, or a bare picture name. */
function namesFile(text: string): boolean {
  const path = text.replace(/[?#].*$/, '');
  if (path.includes('\n') || ABSOLUTE.test(path)) return false;
  return /^\.\.?\//.test(path)
    ? /\.[a-z0-9]+$/i.test(path)
    : PICTURE.test(path);
}

const pointsAway = (text: string): boolean =>
  DESTINATIONS.some((pattern) =>
    [...text.matchAll(pattern)].some(
      ([, destination = '']) => !ABSOLUTE.test(destination),
    ),
  );

/** Whether a document's value holds a path that starts from the folder of its file. It errs towards yes: a copy in
 *  another folder would name other files with it. */
export function hasRelativePath(value: unknown): boolean {
  if (typeof value === 'string') return namesFile(value) || pointsAway(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).some(hasRelativePath);
}
