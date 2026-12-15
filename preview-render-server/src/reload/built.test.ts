import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { createBuiltPages, readBuiltRoutes } from './built.ts';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'built-pages-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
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
    fs.writeFileSync(path.join(path.dirname(root), 'secret.html'), 'secret');
    const built = createBuiltPages({ clientDir: root, routes: [] });
    expect(built('/..%2fsecret')).toBe(undefined);
    expect(built('/%2e%2e/secret')).toBe(undefined);
    fs.rmSync(path.join(path.dirname(root), 'secret.html'));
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
