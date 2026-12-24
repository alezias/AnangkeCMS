import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { createBuiltPages, readBuiltRoutes } from './built.ts';

// Each test has a folder of its own. `root` is the client folder; `base` holds what lies outside it.
let base: string;
let root: string;
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'built-pages-'));
  root = path.join(base, 'client');
  fs.mkdirSync(root);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(base, { recursive: true, force: true });
});

function writePage(url: string, html: string): void {
  const file =
    url === '/'
      ? path.join(root, 'index.html')
      : path.join(root, url, 'index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

function route(pattern: string, dynamic = pattern.includes('[')): RouteRecord {
  return {
    pattern,
    component: `src/pages${pattern}.astro`,
    type: 'page',
    dynamic,
    params: [],
    restParams: [],
    hasStaticPaths: dynamic,
  } as RouteRecord;
}

const ROUTES: RouteRecord[] = [
  route('/'),
  route('/contact'),
  route('/landing/[slug]'),
  route('/[regular]'),
];

describe('readBuiltRoutes', () => {
  it('has no routes when the build wrote no routes file', () => {
    expect(readBuiltRoutes(root)).toEqual([]);
  });

  it('reads the list of routes', () => {
    fs.writeFileSync(path.join(root, 'routes.json'), JSON.stringify(ROUTES));
    expect(readBuiltRoutes(root)).toEqual(ROUTES);
  });

  it('refuses a routes file that is not a list', () => {
    fs.writeFileSync(path.join(root, 'routes.json'), '{"pattern":"/"}');
    expect(() => readBuiltRoutes(root)).toThrow(
      `${path.join(root, 'routes.json')} is not a list of routes`,
    );
  });
});

describe('createBuiltPages', () => {
  it('reads a path under the base of the site from files written without it', () => {
    writePage('/', '<html>root</html>');
    writePage('/landing/home-v2', '<html>home-v2</html>');
    const built = createBuiltPages({
      clientDir: root,
      routes: ROUTES,
      base: '/docs',
    });
    expect(built('/docs/landing/home-v2')).toBe('<html>home-v2</html>');
    expect(built('/docs')).toBe('<html>root</html>');
    // A new entry takes the built page of its route.
    expect(built('/docs/landing/new-entry')).toBe('<html>home-v2</html>');
  });

  it('reads the built file of a path folder, with its index.html', () => {
    writePage('/landing/home-v2', '<html>home-v2</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/home-v2')).toBe('<html>home-v2</html>');
  });

  it('reads the root index.html for the root path', () => {
    writePage('/', '<html>root</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/')).toBe('<html>root</html>');
  });

  it('reads a built file named after the path with .html', () => {
    fs.writeFileSync(path.join(root, 'flat.html'), '<html>flat</html>');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/flat')],
    });
    expect(built('/flat')).toBe('<html>flat</html>');
  });

  it('decodes the path before it looks for the file', () => {
    writePage('/a b', '<html>space</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/a%20b')).toBe('<html>space</html>');
  });

  it('answers undefined for a path that is not a URL it can decode, with no sibling', () => {
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/%E0%A4%A')).toBe(undefined);
  });

  it('uses the built page of the same route for a path with no built file', () => {
    writePage('/landing/home-v2', '<html>home-v2</html>');
    writePage('/landing/long', '<html>long</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/new-entry')).toBe('<html>home-v2</html>');
  });

  it('uses the first built page of the route in path order', () => {
    writePage('/landing/long', '<html>long</html>');
    writePage('/landing/home-v2', '<html>home-v2</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/new-entry')).toBe('<html>home-v2</html>');
  });

  it('answers undefined when no built page is of the route', () => {
    writePage('/contact', '<html>contact</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/new-entry')).toBe(undefined);
  });

  it('answers undefined when no route matches the path', () => {
    writePage('/contact', '<html>contact</html>');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/contact')],
    });
    expect(built('/nothing/here/at/all')).toBe(undefined);
  });

  it('does not use the 404 page as the page of the regular route', () => {
    writePage('/privacy', '<html>privacy</html>');
    fs.writeFileSync(path.join(root, '404.html'), '<html>missing</html>');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/pricing')).toBe('<html>privacy</html>');
    expect(built('/not-a-page-at-all/x')).toBe(undefined);
  });

  it('lists the pages of a route found in a folder without an index file as well', () => {
    fs.mkdirSync(path.join(root, 'landing'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'landing', 'flat.html'),
      '<html>flat</html>',
    );
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/anything')).toBe('<html>flat</html>');
  });

  it('never reads outside the client folder, even through a path that climbs out of it', () => {
    fs.mkdirSync(path.join(base, 'secret'));
    fs.writeFileSync(path.join(base, 'secret', 'index.html'), 'outside folder');
    fs.writeFileSync(path.join(base, 'secret.html'), 'outside file');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/..%2fsecret')).toBe(undefined);
    expect(built('/%2e%2e/secret')).toBe(undefined);
  });

  it('answers undefined for a client folder that does not exist', () => {
    const built = createBuiltPages({
      clientDir: path.join(root, 'missing'),
      routes: ROUTES,
    });
    expect(built('/landing/new-entry')).toBe(undefined);
    expect(built('/contact')).toBe(undefined);
  });

  it('reads through the read function it is given', () => {
    writePage('/contact', 'not read');
    const reads: string[] = [];
    const built = createBuiltPages({
      clientDir: root,
      routes: ROUTES,
      read: (file) => {
        reads.push(path.relative(root, file));
        return '<html>injected</html>';
      },
    });
    expect(built('/contact')).toBe('<html>injected</html>');
    expect(reads).toEqual([path.join('contact', 'index.html')]);
  });
});

describe('createBuiltPages: exact files and routes', () => {
  it('returns the built page of the path, not a sibling of its route', () => {
    writePage('/landing/home-v2', 'own page');
    writePage('/landing/alpha', 'sibling page');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/landing/home-v2')).toBe('own page');
  });

  it('answers undefined for a path no route matches, even when a built page matches no route either', () => {
    writePage('/zzz/page', 'unrouted');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/contact')],
    });
    expect(built('/nothing/here')).toBe(undefined);
  });

  it('reads a folder index.html, and a flat name.html for a path with no folder', () => {
    writePage('/blog/post-a', 'folder page');
    fs.writeFileSync(path.join(root, 'flat.html'), 'flat page');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/blog/post-a')).toBe('folder page');
    expect(built('/flat')).toBe('flat page');
  });

  it.each([
    ['/', 'root page'],
    ['//x//', 'x folder'],
    ['/x/', 'x folder'],
    ['x', 'x folder'],
    ['/x/z', 'xz page'],
    ['/y/', 'y flat'],
    ['y', 'y flat'],
    ['//y//', 'y flat'],
  ])(
    'reads the page of %s, with the slashes around the path taken off',
    (pathname, expected) => {
      writePage('/', 'root page');
      writePage('/x', 'x folder');
      writePage('/x/z', 'xz page');
      fs.writeFileSync(path.join(root, 'y.html'), 'y flat');
      const built = createBuiltPages({ clientDir: root, routes: [] });
      expect(built(pathname)).toBe(expected);
    },
  );

  it('reads the root index.html for the root path only', () => {
    writePage('/', 'root page');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/')).toBe('root page');
    expect(built('/x')).toBe(undefined);
  });

  it('does not read a file named .html for the root path when the root has no index.html', () => {
    fs.writeFileSync(path.join(root, '.html'), 'dot html');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/')).toBe(undefined);
  });

  it('picks the folder index.html over a flat name.html of the same path', () => {
    writePage('/blog', 'folder index');
    fs.writeFileSync(path.join(root, 'blog.html'), 'flat blog');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/blog')).toBe('folder index');
  });

  it('picks the flat name.html when the path has a folder but no index.html', () => {
    fs.writeFileSync(path.join(root, 'blog.html'), 'flat blog');
    fs.mkdirSync(path.join(root, 'blog'));
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/blog')).toBe('flat blog');
  });

  it('never reads a file outside the client folder through a flat name either', () => {
    fs.writeFileSync(path.join(base, 'other.html'), 'outside other');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/..%2Fother')).toBe(undefined);
  });

  it('does not take a directory for a page, even one named like a page', () => {
    fs.mkdirSync(path.join(root, 'z.html'));
    fs.mkdirSync(path.join(root, 'w'));
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/z')).toBe(undefined);
    expect(built('/w')).toBe(undefined);
  });

  it('lists only html files as the pages of a route', () => {
    fs.mkdirSync(path.join(root, 'blog'));
    fs.writeFileSync(path.join(root, 'blog', 'aa.txt'), 'text file');
    writePage('/blog/bb', 'bb page');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/[slug]')],
    });
    expect(built('/blog/new')).toBe('bb page');
  });

  it('does not list the 404 page as a page of any route', () => {
    fs.writeFileSync(path.join(root, '404.html'), 'root 404');
    writePage('/privacy', 'privacy page');
    const built = createBuiltPages({ clientDir: root, routes: ROUTES });
    expect(built('/missing')).toBe('privacy page');
  });

  it('does not list the root 404.html as the page of the regular route', () => {
    fs.writeFileSync(path.join(root, '404.html'), 'root 404');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/[regular]')],
    });
    expect(built('/missing')).toBe(undefined);
  });

  it('lists a root-level html file as the page of its route', () => {
    fs.writeFileSync(path.join(root, 'about.html'), 'about page');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/[regular]')],
    });
    expect(built('/missing')).toBe('about page');
  });

  it('lists a 404.html inside a folder as a page of its route', () => {
    fs.mkdirSync(path.join(root, 'blog'));
    fs.writeFileSync(path.join(root, 'blog', '404.html'), 'blog 404');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/[slug]')],
    });
    expect(built('/blog/new')).toBe('blog 404');
  });

  it('answers the first page of a route in URL order, whatever order the folder lists them', () => {
    writePage('/blog/beta', 'beta page');
    writePage('/blog/alpha', 'alpha page');
    const readdir = fs.readdirSync;
    vi.spyOn(fs, 'readdirSync').mockImplementation(((folder: string) =>
      readdir(folder, {
        withFileTypes: true,
      }).reverse()) as unknown as typeof fs.readdirSync);
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/[slug]')],
    });
    expect(built('/blog/new')).toBe('alpha page');
  });

  it('keeps the folder names of a nested page in its URL', () => {
    writePage('/blog/a/b', 'deep page');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/[...rest]')],
    });
    expect(built('/blog/zz/qq')).toBe('deep page');
  });

  it('drops .html only at the end of a flat name, and sorts the URL that results', () => {
    writePage('/blog/aa-b', 'folder page');
    fs.writeFileSync(path.join(root, 'blog', 'aa.html'), 'flat page');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/[slug]')],
    });
    expect(built('/blog/zz')).toBe('flat page');
  });

  it('keeps a .html in the middle of a flat name in the URL', () => {
    fs.mkdirSync(path.join(root, 'blog'));
    fs.writeFileSync(path.join(root, 'blog', 'a.html.b.html'), 'dotted page');
    const built = createBuiltPages({
      clientDir: root,
      routes: [route('/blog/a.b.html')],
    });
    expect(built('/blog/a.b.html')).toBe(undefined);
    expect(built('/blog/a.html.b')).toBe('dotted page');
  });
});
