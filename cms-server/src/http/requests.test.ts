import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import {
  createRequests,
  logRequests,
  refuseWhileStopping,
} from './requests.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A response of which only `close` and `destroy` are used. */
function fakeResponse(): ServerResponse {
  const response = new EventEmitter() as EventEmitter & { destroy(): void };
  response.destroy = () => {
    response.emit('close');
  };
  return response as unknown as ServerResponse;
}

/** Whether `promise` has settled by now. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return done;
}

function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('createRequests', () => {
  it('waits for the handler and for the answer of a request that runs', async () => {
    const requests = createRequests();
    const handler = gate();
    const response = fakeResponse();
    let id = '';
    requests.track('PUT', response, (request) => {
      id = request.id;
      request.route = '/api/changes';
      return handler.promise;
    });
    expect(id).toMatch(UUID);
    expect(requests.stopping).toBe(false);
    const stopped = requests.stop();
    expect(requests.stopping).toBe(true);
    // The client is gone, but the handler still writes.
    response.emit('close');
    expect(await settled(stopped)).toBe(false);
    expect(requests.running()).toEqual([`PUT /api/changes ${id}`]);
    handler.open();
    expect(await settled(stopped)).toBe(true);
    expect(requests.running()).toEqual([]);
  });

  it('waits until the answer is sent after the handler has ended', async () => {
    const requests = createRequests();
    const response = fakeResponse();
    requests.track('GET', response, () => undefined);
    const stopped = requests.stop();
    expect(await settled(stopped)).toBe(false);
    response.emit('close');
    expect(await settled(stopped)).toBe(true);
  });

  it('does not wait for a request that comes after the stop began', async () => {
    const requests = createRequests();
    const stopped = requests.stop();
    requests.track('GET', fakeResponse(), () => gate().promise);
    expect(await settled(stopped)).toBe(true);
  });

  it('closes a stream at the stop, and one that starts during the stop', async () => {
    const requests = createRequests();
    const open = fakeResponse();
    const late = fakeResponse();
    const closed = vi.fn();
    open.once('close', () => closed('open'));
    late.once('close', () => closed('late'));
    requests.track('GET', open, () => undefined);
    requests.track('GET', late, () => undefined);
    requests.stream(open);
    expect(closed).not.toHaveBeenCalled();
    const stopped = requests.stop();
    expect(closed.mock.calls).toEqual([['open']]);
    expect(await settled(stopped)).toBe(false);
    requests.stream(late);
    expect(await settled(stopped)).toBe(true);
    expect(closed.mock.calls).toEqual([['open'], ['late']]);
  });
});

describe('logRequests', () => {
  function app() {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const hono = new Hono();
    hono.use('*', logRequests(log));
    hono.use('/api/*', async (c, next) => {
      if (c.req.header('x-user') !== undefined)
        c.set('user', { id: 'user-1' } as never);
      await next();
    });
    hono.get('/healthz', (c) => c.text('ok'));
    hono.get('/readyz', (c) => c.text('no', 503));
    hono.get('/api/status', (c) =>
      c.text('', c.req.query('fail') === undefined ? 200 : 500),
    );
    hono.get('/media/:file', (c) => c.text('ok'));
    return { hono, log };
  }

  it('writes the id, method, route, status, time and user, and no path, query or header', async () => {
    const { hono, log } = app();
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_007.4);
    await hono.request('/media/olive-photo.png?token=secret-token', {
      headers: { 'x-request-id': 'from-the-client' },
    });
    vi.restoreAllMocks();
    expect(log.info.mock.calls).toEqual([
      [
        'Request',
        {
          requestId: expect.stringMatching(UUID) as string,
          method: 'GET',
          route: '/media/:file',
          status: 200,
          ms: 7,
        },
      ],
    ]);
  });

  it('names the signed-in user, and a request that no route answers as `none`', async () => {
    const { hono, log } = app();
    await hono.request('/api/olive@example.org', {
      headers: { 'x-user': '1' },
    });
    expect(log.info.mock.calls[0]?.[1]).toMatchObject({
      route: 'none',
      status: 404,
      user: 'user-1',
    });
  });

  it('uses the id the server tracks the request by, and tells it the route', async () => {
    const { hono, log } = app();
    const request = { id: 'tracked-id', method: 'GET', route: '' };
    await hono.request('/media/a', {}, { request });
    expect(request.route).toBe('/media/:file');
    expect(log.info.mock.calls[0]?.[1]).toMatchObject({
      requestId: 'tracked-id',
    });
  });

  it.each(['/healthz', '/readyz', '/api/status'])(
    'writes nothing for %s',
    async (path) => {
      const { hono, log } = app();
      await hono.request(path);
      expect(log.info).not.toHaveBeenCalled();
    },
  );

  it('writes a status poll that fails', async () => {
    const { hono, log } = app();
    await hono.request('/api/status?fail=1');
    expect(log.info.mock.calls[0]?.[1]).toMatchObject({
      route: '/api/status',
      status: 500,
    });
  });
});

describe('refuseWhileStopping', () => {
  function app(stopping: boolean) {
    const handled = vi.fn();
    const hono = new Hono();
    hono.use('*', refuseWhileStopping({ stopping }));
    hono.all('/write', (c) => {
      handled();
      return c.text('ok');
    });
    return { hono, handled };
  }

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'answers %s with 503 busy and Retry-After while a stop runs',
    async (method) => {
      const { hono, handled } = app(true);
      const answer = await hono.request('/write', { method });
      expect(answer.status).toBe(503);
      expect(answer.headers.get('retry-after')).toBe('5');
      expect(await answer.json()).toEqual({
        error: 'busy',
        message: 'The server is stopping. Try again in a moment.',
      });
      expect(handled).not.toHaveBeenCalled();
    },
  );

  it.each(['GET', 'HEAD'])('lets %s through', async (method) => {
    const { hono, handled } = app(true);
    expect((await hono.request('/write', { method })).status).toBe(200);
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it.each(['GET', 'HEAD'])(
    'refuses %s on the callback of the sign-in provider, which writes',
    async (method) => {
      const handled = vi.fn();
      const hono = new Hono();
      hono.use('*', refuseWhileStopping({ stopping: true }));
      hono.get('/auth/callback', (c) => {
        handled();
        return c.text('ok');
      });
      const answer = await hono.request('/auth/callback?code=a', { method });
      expect(answer.status).toBe(503);
      expect(handled).not.toHaveBeenCalled();
    },
  );

  it('lets a write through while no stop runs', async () => {
    const { hono, handled } = app(false);
    const answer = await hono.request('/write', { method: 'POST' });
    expect(answer.status).toBe(200);
    expect(handled).toHaveBeenCalledTimes(1);
  });
});
