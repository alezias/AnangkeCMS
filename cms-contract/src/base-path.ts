// A site's `base`: the folder its pages are served under, as its Astro config writes it (`/docs`, with or without
// slashes around it). Route patterns and permalinks may be written without it, the preview's addresses carry it.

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

/** A site path under `base`. One that is already under it is kept, so it is never added twice. */
export function underBase(base: string | undefined, path: string): string {
  const prefix = prefixOf(base);
  const { pathname, rest } = partsOf(path);
  if (prefix === '' || isUnder(pathname, prefix)) return path;
  return `${prefix}${pathname === '/' ? '' : pathname}${rest}`;
}

/** A site path without `base`. One outside it is kept. */
export function withoutBase(base: string | undefined, path: string): string {
  const prefix = prefixOf(base);
  const { pathname, rest } = partsOf(path);
  if (prefix === '' || !isUnder(pathname, prefix)) return path;
  return `${pathname.slice(prefix.length) || '/'}${rest}`;
}
