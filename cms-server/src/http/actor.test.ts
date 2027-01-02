import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { type Actor, actorMiddleware, authorOf } from './actor.ts';

const CMS = 'https://cms.example.org:8443';
const AUTHOR: Actor = { name: 'AnangkeCMS', email: 'cms@localhost' };

/** An app whose only route answers the actor its handler reads. `middleware` is the seam, or none. */
function appReading(middleware?: Actor): Hono {
  const app = new Hono();
  if (middleware !== undefined) app.use('*', actorMiddleware(middleware, CMS));
  app.get('/who', (c) => c.json({ actor: c.get('actor') ?? null }));
  return app;
}

describe('actorMiddleware', () => {
  it('sets the actor that the route reads, with exactly its name and email', async () => {
    const response = await appReading(AUTHOR).request('/who');
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      actor: { name: 'AnangkeCMS', email: 'cms@localhost' },
    });
  });

  it('sets the same actor on every request of the app', async () => {
    const app = appReading({ name: 'Ada', email: 'ada@example.test' });
    const first = await (await app.request('/who')).json();
    const second = await (await app.request('/who')).json();
    expect(second).toStrictEqual(first);
    expect(first).toStrictEqual({
      actor: { name: 'Ada', email: 'ada@example.test' },
    });
  });

  it('leaves no actor when no middleware sets one', async () => {
    expect(await (await appReading().request('/who')).json()).toStrictEqual({
      actor: null,
    });
  });

  it('runs the route after it, so the route is still answered', async () => {
    const app = new Hono();
    app.use('*', actorMiddleware(AUTHOR, CMS));
    app.get('/ok', (c) => c.text('answered'));
    const response = await app.request('/ok');
    expect(await response.text()).toBe('answered');
  });
});

describe('the actor of a signed-in user', () => {
  it('is the user, with a no-reply address and never their own', async () => {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', {
        id: 'u-1',
        name: 'Ada Lovelace',
        email: 'ada@example.org',
        role: 'editor',
      });
      await next();
    });
    app.use('*', actorMiddleware(AUTHOR, CMS));
    app.get('/who', (c) => c.json(c.get('actor')));
    expect(await (await app.request('/who')).json()).toStrictEqual({
      name: 'Ada Lovelace',
      email: 'u-1@users.noreply.cms.example.org',
    });
  });

  it.each([
    ['Ana Torres', 'Ana Torres'],
    ['  Ana \t  Torres ', 'Ana Torres'],
    [
      'Ana\nauthor Eve <eve@example.org> 1 +0000',
      'Ana author Eve eve@example.org 1 +0000',
    ],
    ['Ana\r\nTorres\u0000\u007f\u0085\u2028x', 'Ana Torres x'],
    ['Eve <eve@example.org>', 'Eve eve@example.org'],
    ['><', 'CMS'],
    ['   ', 'CMS'],
    ['', 'CMS'],
    ['\n\n', 'CMS'],
    ['.,:;"\'\\', 'CMS'],
    ['\u200b\u00a0', 'CMS'],
    ['7', '7'],
    ['\u{1f642}', '\u{1f642}'],
    ['J. "Jo" O\'Neil', 'J. "Jo" O\'Neil'],
  ])('signs %j as %j', (name, expected) => {
    expect(authorOf({ id: 'u-1', name }, CMS, 'CMS')).toStrictEqual({
      name: expected,
      email: 'u-1@users.noreply.cms.example.org',
    });
  });
});
