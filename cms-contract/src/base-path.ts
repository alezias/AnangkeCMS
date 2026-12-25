// A site's `base`: the folder its pages are served under, as its Astro config writes it (`/docs`, with or without
// slashes around it). Route patterns and permalinks are written without it, the preview's addresses carry it.

/** The base as `/docs`, or the empty string for a site at the root. */
function prefixOf(base: string | undefined): string {
  const segments = (base ?? '').split('/').filter((segment) => segment !== '');
  return segments.length === 0 ? '' : `/${segments.join('/')}`;
}

/** The path (with its query and fragment) as two parts: the pathname, and the rest. */
function partsOf(path: string): { pathname: string; rest: string } {
  const at = path.search(/[?#]/);
  return at === -1
    ? { pathname: path, rest: '' }
    : { pathname: path.slice(0, at), rest: path.slice(at) };
}

/** True when `pathname` is the folder `prefix` or lies in it. */
function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** A path written without `base`, such as a route or a permalink, as the address the site serves: the base is always
 *  added, since such a path may itself start with the same text. */
export function withBase(base: string | undefined, path: string): string {
  const prefix = prefixOf(base);
  if (prefix === '') return path;
  const { pathname, rest } = partsOf(path);
  return `${prefix}${pathname === '/' ? '' : pathname}${rest}`;
}

/** A path a person typed, which may be written either way: one already under `base` is kept. */
export function underBase(base: string | undefined, path: string): string {
  const prefix = prefixOf(base);
  return prefix !== '' && isUnder(partsOf(path).pathname, prefix)
    ? path
    : withBase(base, path);
}

/** The path (with its query and fragment) without one trailing slash of its pathname. `/` is kept. */
export function withoutTrailingSlash(path: string): string {
  const { pathname, rest } = partsOf(path);
  return pathname.length > 1 && pathname.endsWith('/')
    ? `${pathname.slice(0, -1)}${rest}`
    : path;
}

/** A site path without `base`. One outside it is kept. */
export function withoutBase(base: string | undefined, path: string): string {
  const prefix = prefixOf(base);
  const { pathname, rest } = partsOf(path);
  if (prefix === '' || !isUnder(pathname, prefix)) return path;
  return `${pathname.slice(prefix.length) || '/'}${rest}`;
}
