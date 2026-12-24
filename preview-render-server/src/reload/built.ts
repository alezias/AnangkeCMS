// The built page that a reload starts from. The build writes one HTML file per prerendered page (`index.html` in a
// folder named after the URL). A path with no built file, such as a new entry, uses the built page of the same
// route, so its head and scripts are the route's own.
import fs from 'node:fs';
import path from 'node:path';
import { withoutBase } from 'cms-contract';
import type { RouteRecord } from '../manifest/types.ts';
import { matchRoutes, type UrlRules } from '../render/match-route.ts';

/** The routes of the build, from routes.json in the manifest folder. A build with no routes file has none. */
export function readBuiltRoutes(manifestDir: string): RouteRecord[] {
  const file = path.join(manifestDir, 'routes.json');
  if (!fs.existsSync(file)) return [];
  const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(value)) {
    throw new Error(`${file} is not a list of routes`);
  }
  return value as RouteRecord[];
}

/** The URL rules the sibling lookup uses: paths here have no base, and keep their trailing slash as written. */
const RULES: UrlRules = { base: '/', trailingSlash: 'ignore' };

interface BuiltPagesOptions {
  /** The client folder of the build. */
  readonly clientDir: string;
  /** The routes of the build (routes.json). */
  readonly routes: readonly RouteRecord[];
  /** The site's `base`: the asked paths carry it, the built files do not. Default: the root. */
  readonly base?: string | undefined;
  /** Reads a file as text. Default: the file system. */
  readonly read?: (file: string) => string;
}

/** The built HTML of a URL path, or undefined when the build has neither a page for it nor one of its route. */
export function createBuiltPages(
  options: BuiltPagesOptions,
): (pathname: string) => string | undefined {
  const root = path.resolve(options.clientDir);
  const read = options.read ?? ((file) => fs.readFileSync(file, 'utf8'));
  let pages: Array<{ url: string; file: string }> | undefined;

  const allPages = () => {
    pages ??= listPages(root);
    return pages;
  };

  return (asked) => {
    const pathname = withoutBase(options.base, asked);
    const own = fileOf(root, pathname);
    if (own !== undefined) return read(own);
    const route = routeOf(options.routes, pathname);
    if (route === undefined) return undefined;
    const sibling = allPages().find(
      ({ url }) => routeOf(options.routes, url) === route,
    );
    return sibling === undefined ? undefined : read(sibling.file);
  };
}

/** The route pattern a URL path belongs to: the first of the matches in precedence order. */
function routeOf(
  routes: readonly RouteRecord[],
  pathname: string,
): string | undefined {
  for (const { route } of matchRoutes([...routes], pathname, RULES)) {
    return route.pattern;
  }
  return undefined;
}

/** The file of a URL path inside `root`, when it exists. A path that leaves the folder has none. */
function fileOf(root: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const relative = decoded.replace(/^\/+|\/+$/g, '');
  const candidates =
    relative === ''
      ? [path.join(root, 'index.html')]
      : [
          path.join(root, relative, 'index.html'),
          path.join(root, `${relative}.html`),
        ];
  for (const file of candidates) {
    const inside = path.relative(root, file);
    if (
      inside === '..' ||
      inside.startsWith(`..${path.sep}`) ||
      path.isAbsolute(inside)
    ) {
      continue;
    }
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return undefined;
}

/** Every built HTML page under `root`, with its URL path. The 404 page is not a page of any route. */
function listPages(root: string): Array<{ url: string; file: string }> {
  const found: Array<{ url: string; file: string }> = [];
  const visit = (folder: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith('.html')) {
        const relative = path.relative(root, file).split(path.sep);
        const url = urlOf(relative);
        if (url !== undefined) found.push({ url, file });
      }
    }
  };
  if (fs.existsSync(root)) visit(root);
  return found.sort((a, b) => a.url.localeCompare(b.url));
}

/** The URL path a built file serves, from its folders: `blog/a/index.html` is `/blog/a`. */
function urlOf(segments: string[]): string | undefined {
  if (segments.length === 1 && segments[0] === '404.html') return undefined;
  const last = segments[segments.length - 1] ?? '';
  const folders =
    last === 'index.html'
      ? segments.slice(0, -1)
      : [...segments.slice(0, -1), last.replace(/\.html$/, '')];
  return `/${folders.join('/')}`;
}
