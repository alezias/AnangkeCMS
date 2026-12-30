import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { createMissingImageRedirect } from './missing-image.ts';

const CMS = 'http://cms.localhost:4400';

function route(pattern: string, type: RouteRecord['type']): RouteRecord {
  return {
    pattern,
    component: 'src/pages/x.ts',
    type,
    dynamic: pattern.includes('['),
    params: [],
    restParams: [],
    hasStaticPaths: false,
  };
}

function ask(
  url: string | undefined,
  method = 'GET',
  cmsOrigin: string | undefined = CMS,
) {
  const res = { writeHead: vi.fn(), end: vi.fn() };
  const { redirect } = createMissingImageRedirect({ cmsOrigin, routes: [] });
  const answered = redirect(
    { url, method } as IncomingMessage,
    res as unknown as ServerResponse,
  );
  return { answered, res };
}

describe('the redirect of a missing image', () => {
  it.each(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'PNG'])(
    'sends a .%s path to the CMS, not kept',
    (extension) => {
      const { answered, res } = ask(`/images/a%20b.${extension}?v=1`);

      expect(answered).toBe(true);
      expect(res.writeHead).toHaveBeenCalledWith(302, {
        location: `${CMS}/media/public/images/a%20b.${extension}`,
        'cache-control': 'no-store',
      });
      expect(res.end).toHaveBeenCalled();
    },
  );

  it('keeps a path that starts with two slashes on the CMS', () => {
    const { res } = ask('/a/..//evil.test/x.png');

    expect(res.writeHead).toHaveBeenCalledWith(302, {
      location: `${CMS}/media/public//evil.test/x.png`,
      'cache-control': 'no-store',
    });
  });

  it.each([
    ['another extension', '/a.txt', 'GET'],
    ['a longer extension', '/a.pngx', 'GET'],
    ['no dot', '/png', 'GET'],
    ['the extension in the query only', '/_image?href=/a.png', 'GET'],
    ['a POST', '/a.png', 'POST'],
    ['a HEAD', '/a.png', 'HEAD'],
    ['a target that is no path', 'http://[', 'GET'],
    ['no target', undefined, 'GET'],
  ])('leaves %s alone', (_case, url, method) => {
    const { answered, res } = ask(url, method);

    expect(answered).toBe(false);
    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });

  it('does nothing once the answer has begun', () => {
    const res = { headersSent: true, writeHead: vi.fn(), end: vi.fn() };
    const { redirect } = createMissingImageRedirect({
      cmsOrigin: CMS,
      routes: [],
    });

    expect(
      redirect(
        { url: '/a.png', method: 'GET' } as IncomingMessage,
        res as unknown as ServerResponse,
      ),
    ).toBe(false);
    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });

  it('does nothing without the address of the CMS', () => {
    const res = { writeHead: vi.fn(), end: vi.fn() };
    const { redirect } = createMissingImageRedirect({
      cmsOrigin: undefined,
      routes: [],
    });

    expect(
      redirect(
        { url: '/a.png', method: 'GET' } as IncomingMessage,
        res as unknown as ServerResponse,
      ),
    ).toBe(false);
    expect(res.writeHead).not.toHaveBeenCalled();
  });
});

describe('the own routes of a site', () => {
  const routes = [
    route('/[...path]', 'page'),
    route('/og/[slug].png', 'endpoint'),
    route('/old.png', 'redirect'),
    route('/badge.svg', 'page'),
    route('/cards/[name].png', 'page'),
    route('/png', 'page'),
  ];

  const own = (url: string | undefined, base?: string) =>
    createMissingImageRedirect({ cmsOrigin: CMS, routes, base }).ownRoute({
      url,
    } as IncomingMessage);

  it.each([
    ['/og/hello.png', true],
    ['/old.png', true],
    ['/badge.svg', true],
    ['/cards/a.png', true],
    ['/png', false],
    ['/images/a.png', false],
    ['http://[', false],
    [undefined, false],
  ])('says whether %s is one', (url, expected) => {
    expect(own(url)).toBe(expected);
  });

  it('reads the path under the base', () => {
    expect(own('/docs/og/hello.png', '/docs')).toBe(true);
    expect(own('/og/hello.png', '/docs')).toBe(false);
  });
});
