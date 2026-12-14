// The model of the public image chooser (WORKPLAN 3.10f): what kind of value a public-image field holds, the web address a
// user may type, and the search and the pages of the picker's grid. No DOM type: the widget and its tests call these.
import type { PublicMediaFile } from 'cms-contract';

/** How many images one page of the picker shows. */
export const PAGE_SIZE = 24;

/** What a public-image field holds: nothing, a path of the site's `public/` folder, an https address, or something else a
 *  file already holds (kept as it is, with no thumbnail and no link). */
export type PublicImageKind = 'empty' | 'local' | 'external' | 'other';

/** The kind of a value. A path starts with one `/` (`//host/x` is another site's address); an external address is `https://`. */
export function kindOf(value: string): PublicImageKind {
  if (value === '') return 'empty';
  if (/^\/(?!\/)/.test(value)) return 'local';
  return hostOf(value) === undefined ? 'other' : 'external';
}

/** The host of an `https://` address, or undefined when the text is not one. */
export function hostOf(value: string): string | undefined {
  // `https:///a.png` would read as the host `a.png`, so a host must start right after the slashes.
  if (!/^https:\/\/(?![/?#\\])/i.test(value)) return undefined;
  try {
    const { host } = new URL(value);
    return host === '' ? undefined : host;
  } catch {
    return undefined;
  }
}

/** A typed web address: accepted (the text the user typed, trimmed) or refused. Only `https://` is accepted, so `http:`,
 *  `javascript:`, `data:` and a text with no scheme are refused. */
export type WebAddress =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false };

/** Reads a typed web address. */
export function webAddressOf(text: string): WebAddress {
  const value = text.trim();
  if (/\s/.test(value) || hostOf(value) === undefined) return { ok: false };
  return { ok: true, value };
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
