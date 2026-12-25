import { describe, expect, it } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { byRoute, dropParamClaims, pageRoutes } from './claims.ts';

const route = (
  pattern: string,
  type: RouteRecord['type'] = 'page',
): RouteRecord => ({
  pattern,
  component: pattern,
  type,
  dynamic: false,
  params: [],
  restParams: [],
  hasStaticPaths: false,
});

describe('pageRoutes', () => {
  it('keeps the pages of the site, without the error and preview pages', () => {
    const routes = [
      route('/'),
      route('/4040'),
      route('/404'),
      route('/500'),
      route('/__preview/anchor'),
      route('/rss.xml', 'endpoint'),
      route('/old', 'redirect'),
    ];
    expect(pageRoutes(routes).map(({ pattern }) => pattern)).toStrictEqual([
      '/',
      '/4040',
    ]);
  });
});

describe('byRoute', () => {
  it('gives the path to a less specific route when the more specific one does not list it', () => {
    const lists = new Map([
      ['/[slug]', [{ path: '/a', render: false }]],
      ['/a', []],
    ]);
    expect(
      byRoute(lists, [route('/[slug]'), route('/a')], {
        base: '/',
        trailingSlash: 'ignore',
      }),
    ).toStrictEqual([{ path: '/a', render: false, route: '/[slug]' }]);
  });

  it('finds the addresses under a base with an accent, as a request writes them', () => {
    const lists = new Map([
      ['/[slug]', [{ path: '/caf%C3%A9/a', render: false }]],
    ]);
    expect(
      byRoute(lists, [route('/[slug]')], {
        base: '/café',
        trailingSlash: 'ignore',
      }),
    ).toStrictEqual([
      { path: '/caf%C3%A9/a', render: false, route: '/[slug]' },
    ]);
  });

  it('does not throw on a malformed escape in an address', () => {
    const lists = new Map([
      ['/[slug]', [{ path: '/caf%C3%A9/%E0%A4%A', render: false }]],
    ]);
    expect(
      byRoute(lists, [route('/[slug]')], {
        base: '/café',
        trailingSlash: 'ignore',
      }),
    ).toStrictEqual([
      { path: '/caf%C3%A9/%E0%A4%A', render: false, route: '/[slug]' },
    ]);
  });
});

describe('dropParamClaims', () => {
  const at = (path: string, rule: 'props' | 'read' | 'param', id = 'a') => ({
    path,
    own: { document: `tags/${id}`, rule },
  });

  it.each(['props', 'read'] as const)(
    'drops a param claim of a document that %s finds at another address',
    (rule) => {
      expect(
        dropParamClaims([at('/tags/a', 'param'), at('/topics/a', rule)]),
      ).toStrictEqual([{ path: '/tags/a' }, at('/topics/a', rule)]);
    },
  );

  it('keeps param claims when nothing stronger names the same document', () => {
    const addresses = [
      at('/tags/a', 'param'),
      at('/en/tags/a', 'param'),
      at('/topics/b', 'props', 'b'),
      { path: '/about' },
    ];
    expect(dropParamClaims(addresses)).toStrictEqual(addresses);
  });
});
