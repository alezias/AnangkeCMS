import { describe, expect, it, vi } from 'vitest';
import { fetchConfig } from './config.ts';

describe('fetchConfig', () => {
  it('reads the editor origins and the bundle id from /__preview/config', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        editorOrigins: [
          'https://editor.example',
          'https://Editor.example',
          'https://editor.example/path',
          '*',
          'https://a.example:8443',
        ],
        bundleId: 'bundle-one',
        protocolVersion: 3,
      }),
    );
    expect(await fetchConfig(fetch)).toStrictEqual({
      editorOrigins: ['https://editor.example', 'https://a.example:8443'],
      bundleId: 'bundle-one',
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/__preview/config', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
  });

  it('reads a missing, null or non-string bundle id as null', async () => {
    for (const config of [
      { editorOrigins: [] },
      { editorOrigins: [], bundleId: null },
      { editorOrigins: [], bundleId: 7 },
    ]) {
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json(config),
      );
      expect(await fetchConfig(fetch)).toStrictEqual({
        editorOrigins: [],
        bundleId: null,
      });
    }
  });

  it.each([
    ['an unreachable route', new TypeError('Failed to fetch')],
    ['a status other than 200', new Response('nope', { status: 503 })],
    ['JSON that is not valid', new Response('{not json')],
    [
      'a missing origin list',
      Response.json({ editorOrigins: 'https://editor.example' }),
    ],
  ])('fails closed and logs once on %s', async (_label, answer) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        answer instanceof Error ? Promise.reject(answer) : answer,
      );
      expect(await fetchConfig(fetch)).toBeNull();
      expect(log).toHaveBeenCalledOnce();
      expect(log.mock.calls[0]?.[0]).toBe(
        '[preview-bridge] no editor origins; the bridge stays off',
      );
      expect(log.mock.calls[0]?.[1]).toBeInstanceOf(Error);
    } finally {
      log.mockRestore();
    }
  });
});
