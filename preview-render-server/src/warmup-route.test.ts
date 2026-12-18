import { beforeEach, describe, expect, it, vi } from 'vitest';

// The build facts and the Markdown renderer the route reads, as a state each test sets. A plain function reads it (not a
// vi.fn that rejects), so the mocks work under Vitest's module mocking.
const state = { markdownBodies: false, warmUps: 0 };

vi.mock('virtual:preview-static', () => ({
  get markdownBodies() {
    return state.markdownBodies;
  },
}));
vi.mock('./overlay/markdown-instance.ts', () => ({
  markdown: {
    warmUp: async () => {
      state.warmUps += 1;
    },
  },
}));

const { ALL, POST } = await import('./warmup-route.ts');

const warm = (headers: Record<string, string> = {}) =>
  POST({
    request: new Request('http://node/__preview/warm', {
      method: 'POST',
      headers,
    }),
  } as any);

describe('POST /__preview/warm', () => {
  beforeEach(() => {
    state.markdownBodies = false;
    state.warmUps = 0;
  });

  it('warms the Markdown renderer, and so loads the markdown config, on a site with Markdown or MDX bodies', async () => {
    state.markdownBodies = true;
    const response = await warm();
    expect(response.status).toBe(204);
    expect(state.warmUps).toBe(1);
  });

  it('does not load the markdown config on a site without Markdown or MDX bodies', async () => {
    const response = await warm();
    expect(response.status).toBe(204);
    expect(state.warmUps).toBe(0);
  });

  it('refuses a cross-site call before it warms anything', async () => {
    state.markdownBodies = true;
    const response = await warm({ 'sec-fetch-site': 'cross-site' });
    expect(response.status).toBe(403);
    expect(state.warmUps).toBe(0);
  });

  it('answers 405 to any other method', async () => {
    const response = await ALL({} as any);
    expect({
      status: response.status,
      allow: response.headers.get('allow'),
    }).toEqual({
      status: 405,
      allow: 'POST',
    });
  });
});
