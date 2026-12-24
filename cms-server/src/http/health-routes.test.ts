import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import {
  isLoopbackHealthRequest,
  registerHealthRoutes,
} from './health-routes.ts';

function appWith(ready: () => boolean): Hono {
  const app = new Hono();
  registerHealthRoutes(app, { ready });
  return app;
}

describe('the health routes', () => {
  it('answer /healthz without asking whether the CMS is ready', async () => {
    const ready = vi.fn(() => false);
    const response = await appWith(ready).request('/healthz');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(ready).not.toHaveBeenCalled();
  });

  it('answer /readyz by what the CMS says at each call', async () => {
    let serving = false;
    const app = appWith(() => serving);
    const before = await app.request('/readyz');
    expect(before.status).toBe(503);
    expect(await before.json()).toEqual({ status: 'not-ready' });
    serving = true;
    const after = await app.request('/readyz');
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ status: 'ready' });
  });
});

describe('isLoopbackHealthRequest', () => {
  it.each(['/healthz', '/readyz', '/healthz?a=b'])('takes %s', (target) => {
    expect(isLoopbackHealthRequest('localhost', target)).toBe(true);
  });

  it.each([
    ['localhost', '/'],
    ['localhost', '/healthz/x'],
    ['localhost', '/x/readyz'],
    ['localhost', 'healthz'],
    ['localhost', ''],
    ['xlocalhost', '/healthz'],
    ['localhostx', '/healthz'],
    ['127.0.0.10', '/healthz'],
    ['[::2]', '/healthz'],
    ['localhost:x', '/healthz'],
  ])('does not take Host %s with %j', (host, target) => {
    expect(isLoopbackHealthRequest(host, target)).toBe(false);
  });
});
