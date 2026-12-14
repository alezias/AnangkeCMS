// The model of the public image chooser (WORKPLAN 3.10f): what kind of value a public-image field holds, the web address a
// user may type, and the search and the pages of the picker's grid. No DOM type: the widget and its tests call these.
import type { PublicMediaFile } from 'cms-contract';

/** How many images one page of the picker shows. */
export const PAGE_SIZE = 24;

/** What a public-image field holds: nothing, a path of the site's `public/` folder, an https address, or something else a
 *  file already holds (kept as it is, with no thumbnail and no link). */
export type PublicImageKind = 'empty' | 'local' | 'external' | 'other';

/** Whether the text holds a control character (U+0000 to U+001F, U+007F). */
function hasControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** The kind of a value. A local path starts with one `/` (`//host/x` is another site's address), holds no backslash, no
 *  control character and no `..` segment, even percent-encoded; an external address is a valid `https://` one. */
export function kindOf(value: string): PublicImageKind {
  if (value === '') return 'empty';
  if (isLocalPath(value)) return 'local';
  return hostOf(value) === undefined ? 'other' : 'external';
}

/** Whether the value is a safe path of the site's `public/` folder, one the preview can be asked for. */
function isLocalPath(value: string): boolean {
  if (!/^\/(?!\/)/.test(value) || value.includes('\\')) return false;
  if (hasControl(value)) return false;
  const path = value.split(/[?#]/, 1)[0] ?? '';
  return !path
    .split('/')
    .some((part) => decoded(part).split('/').includes('..'));
}

/** The host of a valid `https://` address, from the parsed URL, or undefined when the text is not one. A text with
 *  whitespace or a control character, a user name or a password, or no host is not one. */
export function hostOf(value: string): string | undefined {
  if (hasControl(value) || /\s/.test(value)) return undefined;
  // `https:///a.png` would read as the host `a.png`, so a host must start right after the slashes.
  if (!/^https:\/\/(?![/?#\\])/i.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return undefined;
    if (url.username !== '' || url.password !== '') return undefined;
    return url.host === '' ? undefined : url.host;
  } catch {
    return undefined;
  }
}

/** A typed web address: accepted (in its normalized form, `new URL(text).href`) or refused. Only `https://` is
 *  accepted, so `http:`, `javascript:`, `data:` and a text with no scheme are refused. */
export type WebAddress =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false };

/** Reads a typed web address. The text is trimmed first; the address itself holds no whitespace. */
export function webAddressOf(text: string): WebAddress {
  const value = text.trim();
  if (hostOf(value) === undefined) return { ok: false };
  return { ok: true, value: new URL(value).href };
}

/** The text percent-decoded; text that is not valid percent-encoding stays as it is. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The file name of a listed path, decoded, for a caption. */
export function fileNameOf(path: string): string {
  return decoded(path.slice(path.lastIndexOf('/') + 1));
}

/** The files whose decoded path holds every word of the query, in any case. An empty query keeps them all. */
export function matchingFiles(
  files: readonly PublicMediaFile[],
  query: string,
): readonly PublicMediaFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return files;
  return files.filter((file) => {
    const path = decoded(file.path).toLowerCase();
    return words.every((word) => path.includes(word));
  });
}

/** How many pages `total` items fill. At least one, so that an empty list still has a page 1 of 1. */
export function pageCountOf(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** The page (from 0) that holds the item at `index`. */
export function pageOfIndex(index: number): number {
  return Math.floor(index / PAGE_SIZE);
}

/** One page (from 0) of a list. A page past the end is the last page. */
export function pageOf<T>(items: readonly T[], page: number): readonly T[] {
  const last = pageCountOf(items.length) - 1;
  const start = Math.min(Math.max(page, 0), last) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}
