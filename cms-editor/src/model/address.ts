// An address a person types, read as a path of the site the preview shows.
import { underBase, withoutBase } from 'cms-contract';
import { isAddress } from './field-text-match.ts';
import { normalizePagePath } from './page-owner.ts';

/** Stands for the preview's origin while it is not known: a path still reads, and a full address of a host does not. */
const UNKNOWN_ORIGIN = 'http://site.invalid';

/**
 * The path (with its query and fragment) of the site at `origin` that `text` names, or undefined when it names another
 * origin or is not an address. An address of the live site, at `liveOrigin`, names its path too. A path with no leading
 * slash is read from the site's root. The URL parser decides, so every spelling of another host (`//host`, `/\host`,
 * `javascript:`) is refused.
 */
export function sitePathOf(
  text: string,
  origin: string | undefined,
  liveOrigin?: string,
): string | undefined {
  const site = origin ?? UNKNOWN_ORIGIN;
  let url: URL;
  try {
    url = new URL(text.trim(), `${site}/`);
  } catch {
    return undefined;
  }
  if (url.origin !== new URL(site).origin && url.origin !== liveOrigin)
    return undefined;
  // A path that starts with two slashes would be read as a host by the next reader.
  return `${url.pathname.replace(/^\/{2,}/, '/')}${url.search}${url.hash}`;
}

/** What "Go to this page" needs of the frame: the preview's origin, the live site's, the site's base, and the page the
 *  frame shows, without the base (undefined while it is not known). */
export interface PageLinkFrame {
  readonly origin: string | undefined;
  readonly liveOrigin: string | undefined;
  readonly base: string | undefined;
  readonly shown: string | undefined;
}

/**
 * The address to open for a field's value that names another page of the site, with the site's base added as the page
 * picker adds it to a typed address; undefined for a value that names no such page. That is a value which is no address,
 * a fragment alone, a relative path (./ or ../), a path ending in a file extension (an image, a file), an address of another site (mailto: and tel:
 * included), and the page the frame already shows.
 */
export function pageAddressOf(
  text: string,
  frame: PageLinkFrame,
): string | undefined {
  // A fragment, or a path relative to the page that links it: neither names a page from here.
  if (!isAddress(text) || /^[#.]/.test(text.trim())) return undefined;
  const path = sitePathOf(text, frame.origin, frame.liveOrigin);
  if (path === undefined) return undefined;
  const pathname = path.replace(/[?#].*$/s, '');
  if (/\.[a-z0-9]+$/i.test(pathname)) return undefined;
  const page = withoutBase(frame.base, pathname);
  if (
    frame.shown !== undefined &&
    normalizePagePath(page) ===
      normalizePagePath(frame.shown.replace(/[?#].*$/s, ''))
  )
    return undefined;
  return underBase(frame.base, path);
}
