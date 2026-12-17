import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { GET, prerender } from './astro-route.ts';

describe('the dev route that reports the Astro package of the bundle', () => {
  it('is rendered on each request, not at build time', () => {
    expect(prerender).toBe(false);
  });

  it("answers with the package.json of the Astro that the bundle's astro imports resolve to", async () => {
    // The route reads no field of its context, so an empty one stands in for the request.
    const context = {} as Parameters<typeof GET>[0];
    const response = await GET(context);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({
      packageJson: createRequire(import.meta.url).resolve('astro/package.json'),
    });
  });
});
