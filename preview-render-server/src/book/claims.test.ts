import { describe, expect, it } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { byRoute, pageRoutes } from './claims.ts';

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
});
