import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { User } from '../auth/store.ts';
import { requireRole } from './roles.ts';

/** An app whose requests come from a user of `role`, or from nobody. */
function appFor(role?: User['role']): Hono {
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (role !== undefined)
      c.set('user', { id: 'u', email: 'u@example.org', name: 'U', role });
    await next();
  });
  app.use('*', requireRole);
  for (const path of ['/api/site', '/api/users', '/api/new'])
    app.get(path, (c) => c.text('answered'));
  return app;
}

describe('requireRole', () => {
  it.each([
    ['editor', '/api/site', 200],
    ['owner', '/api/site', 200],
    ['editor', '/api/users', 403],
    ['owner', '/api/users', 200],
    // No role was decided for this route.
    ['editor', '/api/new', 403],
    ['owner', '/api/new', 403],
    ['editor', '/api/none', 404],
    [undefined, '/api/users', 200],
  ] as const)('answers %s at %s with %i', async (role, path, status) => {
    expect((await appFor(role).request(path)).status).toBe(status);
  });

  it('takes a HEAD request as its GET', async () => {
    const head = (role: User['role']) =>
      appFor(role).request('/api/users', { method: 'HEAD' });
    expect((await head('editor')).status).toBe(403);
    expect((await head('owner')).status).toBe(200);
  });

  it('says why', async () => {
    expect(await (await appFor('editor').request('/api/users')).json()).toEqual(
      { error: 'forbidden', message: 'Your role does not allow this.' },
    );
  });
});
