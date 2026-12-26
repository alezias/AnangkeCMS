import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  type AdapterHandler,
  OWN_ROUTES,
  ownRoutesHandler,
} from './own-routes.ts';

/** The URL the adapter is given for a request of `url`, behind the handler of a build with the setting `always`. */
function seen(url: string | undefined): string | undefined {
  const adapter = vi.fn<AdapterHandler>();
  const req = { url } as IncomingMessage;
  void ownRoutesHandler(adapter, 'always')(req, {} as ServerResponse, () => {});
  return adapter.mock.calls[0]?.[0].url;
}

describe('ownRoutesHandler', () => {
  it.each([...OWN_ROUTES])('adds the slash to %s', (route) => {
    expect(seen(route)).toBe(`${route}/`);
  });

  it('adds it before the query, which it leaves as it is', () => {
    expect(seen('/__preview/render?path=%2Fa%2F&x=?y')).toBe(
      '/__preview/render/?path=%2Fa%2F&x=?y',
    );
  });

  it.each([
    '/',
    '/posts/one',
    '/__preview',
    '/__preview/render/',
    '/__preview/renders',
    '/__Preview/render',
    '/docs/__preview/render',
    '/posts?to=/__preview/render',
  ])('leaves %s as it is', (url) => {
    expect(seen(url)).toBe(url);
  });

  it('passes a request with no URL on as it is', () => {
    expect(seen(undefined)).toBeUndefined();
  });

  it('passes the response, next and locals on', () => {
    const adapter = vi.fn<AdapterHandler>();
    const req = { url: '/__preview/config' } as IncomingMessage;
    const res = {} as ServerResponse;
    const next = () => {};
    const locals = {};
    void ownRoutesHandler(adapter, 'always')(req, res, next, locals);
    expect(adapter.mock.calls).toStrictEqual([[req, res, next, locals]]);
  });

  it('is the adapter itself for a build without the setting', () => {
    const adapter = vi.fn<AdapterHandler>();
    expect(ownRoutesHandler(adapter, undefined)).toBe(adapter);
  });
});
