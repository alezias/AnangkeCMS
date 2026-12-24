// An address a person types, read as a path of the site the preview shows.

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
