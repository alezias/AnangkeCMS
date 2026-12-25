import { beforeEach, describe, expect, it, vi } from 'vitest';

// The route only hands the request on, so the logic and the build's facts are stood in for.
const runtime = vi.hoisted(() => ({ deps: { name: 'the build' } }));
const calls: unknown[][] = [];

vi.mock('./render/runtime.ts', () => runtime);
vi.mock('./render/addresses.ts', () => ({
  handleAddresses: async (...args: unknown[]) => {
    calls.push(args);
    return new Response('listed', { status: 201 });
  },
}));

const { ALL, POST, prerender } = await import('./addresses-route.ts');

describe('POST /__preview/addresses', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('is answered on demand, never built into the site', () => {
    expect(prerender).toBe(false);
  });

  it('hands the request and the build’s facts to the listing', async () => {
    const request = new Request('http://node/__preview/addresses', {
      method: 'POST',
    });
    const response = await POST({ request } as any);
    expect(response.status).toBe(201);
    expect(await response.text()).toBe('listed');
    expect(calls).toStrictEqual([[request, runtime.deps]]);
  });

  it('answers 405 to any other method, naming the two the path takes', async () => {
    const response = await ALL({} as any);
    expect({
      status: response.status,
      allow: response.headers.get('allow'),
    }).toStrictEqual({ status: 405, allow: 'GET, POST' });
    expect(calls).toStrictEqual([]);
  });
});
