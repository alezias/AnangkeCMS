import {
  createServer,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deferred,
  Harness,
  replyWith,
  settle,
} from '../../test/support/fake-pool-workers.ts';
import type { AddressBook } from '../book/types.ts';
import { createReloadMarks, type ReloadMarks } from '../reload/marks.ts';
import { MAX_BODY_BYTES } from '../render/handlers.ts';
import { PoolError } from './errors.ts';
import { handlePoolRoute, MODE_HEADER, SPARES_HEADER } from './front.ts';
import {
  createRenderPool,
  type PoolMode,
  type RenderAnswer,
  type RenderJob,
  type RenderPool,
  type WorkerReply,
} from './pool.ts';

let server: Server | undefined;
afterEach(async () => {
  const closing = server;
  server = undefined;
  if (closing)
    await new Promise<void>((resolve) => closing.close(() => resolve()));
});

interface FakePool extends RenderPool {
  readonly jobs: RenderJob[];
  readonly warms: number[];
}

function fakePool(
  behavior: {
    render?: (job: RenderJob) => Promise<RenderAnswer>;
    warm?: () => Promise<void>;
    mode?: PoolMode;
  } = {},
): FakePool {
  const jobs: RenderJob[] = [];
  const warms: number[] = [];
  return {
    jobs,
    warms,
    render: (job) => {
      jobs.push(job);
      return (
        behavior.render?.(job) ??
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: new TextEncoder().encode('{"ok":true}'),
          mode: 'fresh',
        })
      );
    },
    warm: () => {
      warms.push(warms.length);
      return behavior.warm?.() ?? Promise.resolve();
    },
    mode: () =>
      behavior.mode ?? { configured: 'fresh', effective: 'fresh', spares: 2 },
    stats: () => ({ crashes: 0 }),
    close: () => Promise.resolve(),
  };
}

/** A server in front of the pool routes; what they do not own goes to `rest`, which answers 'rest'. */
async function start(
  pool: RenderPool,
  rest: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('rest');
  },
  reload?: ReloadMarks,
): Promise<string> {
  const started = createServer((req, res) => {
    void handlePoolRoute(pool, req, res, reload).then((handled) => {
      if (!handled) rest(req, res);
    });
  });
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

describe('POST /__preview/render of a page that reloads', () => {
  const RENDER = {
    html: '<body>draft</body>',
    head: { meta: [] },
    documents: [],
    limits: [],
    placeholders: [],
    renderMs: 1,
  };
  const answerOf = () =>
    Promise.resolve({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify(RENDER)),
      mode: 'fresh' as const,
    });
  const reload = () =>
    createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => '<html><head></head><body></body></html>',
    });

  it('adds the mode of a marked page to the reply, and sets the content length of the reply', async () => {
    const pool = fakePool({ render: answerOf });
    const base = await start(pool, undefined, reload());
    const response = await fetch(
      `${base}/__preview/render?path=%2Flanding%2Fhome-v2`,
      {
        method: 'POST',
        headers: { ...JSON_HEADERS, cookie: '__Host-preview=token-a' },
        body: '{"documents":{"landing/home-v2":{}},"media":{}}',
      },
    );
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ ...RENDER, mode: 'reload' });
    expect(response.headers.get('content-length')).toBe(
      String(Buffer.byteLength(text)),
    );
    expect(response.headers.get('x-avc-render-mode')).toBe('fresh');
  });

  it('answers a page that is not marked with the reply of the worker, as it is', async () => {
    const pool = fakePool({ render: answerOf });
    const base = await start(pool, undefined, reload());
    const response = await fetch(`${base}/__preview/render?path=%2Fcontact`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{"documents":{},"media":{}}',
    });
    expect(await response.text()).toBe(JSON.stringify(RENDER));
  });

  it('answers a marked page with the reply of the worker when no reload marks are given', async () => {
    const pool = fakePool({ render: answerOf });
    const base = await start(pool);
    const response = await fetch(
      `${base}/__preview/render?path=%2Flanding%2Fhome-v2`,
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: '{"documents":{"a":{}},"media":{}}',
      },
    );
    expect(await response.text()).toBe(JSON.stringify(RENDER));
  });

  it('answers a 404 with what the reload marks say in its place, and as it is when they say nothing', async () => {
    const marks = reload();
    const missing = vi
      .spyOn(marks, 'missing')
      .mockReturnValueOnce(new TextEncoder().encode('{"mode":"reload"}'));
    vi.spyOn(marks, 'begin').mockReturnValue(7);
    let status = 404;
    const pool = fakePool({
      render: () =>
        Promise.resolve({
          status,
          headers: { 'content-type': 'text/plain' },
          body: new TextEncoder().encode('No page'),
          mode: 'fresh' as const,
        }),
    });
    const base = await start(pool, undefined, marks);
    const post = () =>
      fetch(`${base}/__preview/render?path=%2Fwalks%2Fforest`, {
        method: 'POST',
        headers: {
          ...JSON_HEADERS,
          cookie: '__Host-preview=token-a',
          'x-preview-frame': 'f1',
        },
        body: '{"documents":{},"media":{}}',
      });

    const replaced = await post();
    expect(replaced.status).toBe(200);
    expect(replaced.headers.get('content-type')).toBe('application/json');
    expect(replaced.headers.get('cache-control')).toBe('no-store');
    expect(replaced.headers.get('content-length')).toBe('17');
    expect(replaced.headers.get('x-avc-render-mode')).toBe('fresh');
    expect(await replaced.text()).toBe('{"mode":"reload"}');
    expect(missing).toHaveBeenCalledWith({
      ticket: 7,
      cookie: '__Host-preview=token-a',
      frame: 'f1',
      path: '/walks/forest',
    });

    const kept = await post();
    expect(kept.status).toBe(404);
    expect(await kept.text()).toBe('No page');

    status = 500;
    expect((await post()).status).toBe(500);
    expect(missing).toHaveBeenCalledTimes(2);
  });

  it('does not mark an answer that is not a success', async () => {
    const pool = fakePool({
      render: () =>
        Promise.resolve({
          status: 422,
          headers: { 'content-type': 'application/json' },
          body: new TextEncoder().encode('{"errors":[]}'),
          mode: 'fresh' as const,
        }),
    });
    const base = await start(pool, undefined, reload());
    const response = await fetch(
      `${base}/__preview/render?path=%2Flanding%2Fhome-v2`,
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: '{"documents":{"a":{}},"media":{}}',
      },
    );
    expect(response.status).toBe(422);
    expect(await response.text()).toBe('{"errors":[]}');
  });

  it.each(['true', '{"json":false}'])(
    'a request with probe %s leaves the kept render alone: the reload serves the draft, never the probe HTML',
    async (flag) => {
      const answerOf = (html: string, probe: boolean) =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: new TextEncoder().encode(
            JSON.stringify({
              html,
              head: { meta: [] },
              documents: [],
              limits: [],
              placeholders: [],
              renderMs: 1,
              ...(probe ? { probe: { tokens: {}, capped: false } } : {}),
            }),
          ),
          mode: 'fresh' as const,
        });
      const pool = fakePool({
        render: (job) =>
          job.body.includes('"probe":')
            ? answerOf('<body>probe-token</body>', true)
            : answerOf('<body>draft</body>', false),
      });
      const marks = reload();
      const base = await start(pool, undefined, marks);
      const post = (probe: boolean) =>
        fetch(`${base}/__preview/render?path=%2Flanding%2Fhome-v2`, {
          method: 'POST',
          headers: {
            ...JSON_HEADERS,
            cookie: '__Host-preview=token',
            'x-preview-frame': 'frame-1',
          },
          // The probe is named by the body alone, not by a header.
          body: probe
            ? `{"documents":{"landing/home-v2":{}},"media":{},"probe":${flag}}`
            : '{"documents":{"landing/home-v2":{}},"media":{}}',
        });

      // The draft render is kept and asks the frame to reload.
      const draft = await (await post(false)).json();
      expect(draft.mode).toBe('reload');

      // The probe render is answered as-is (no mode) and must not replace the kept render.
      const probeAnswer = await (await post(true)).json();
      expect(probeAnswer.mode).toBeUndefined();
      expect(probeAnswer.probe).toEqual({ tokens: {}, capped: false });

      // The reload that follows serves the draft, never the probe token.
      const captured: string[] = [];
      const res = {
        writeHead: () => res,
        end: (text: string) => {
          captured.push(text);
        },
      } as unknown as ServerResponse;
      expect(
        marks.serve(
          {
            method: 'GET',
            url: '/landing/home-v2?__frame=frame-1',
            headers: { cookie: '__Host-preview=token' },
          },
          res,
        ),
      ).toBe(true);
      expect(captured.join('')).toContain('draft');
      expect(captured.join('')).not.toContain('probe-token');
    },
  );
});

describe('POST /__preview/render', () => {
  it('gives the pool the page, the url, the body and only the headers the route reads', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2Fblog%2Fa`, {
      method: 'POST',
      headers: {
        ...JSON_HEADERS,
        'sec-fetch-site': 'same-origin',
        cookie: 'avc-preview=secret-cookie',
        authorization: 'Bearer secret-token',
        'x-other': 'no',
      },
      body: '{"documents":{}}',
    });
    expect(response.status).toBe(200);
    expect(pool.jobs).toHaveLength(1);
    const job = pool.jobs[0];
    expect(job?.page).toBe('/blog/a');
    expect(job?.url).toBe('/__preview/render?path=%2Fblog%2Fa');
    expect(job?.body).toBe('{"documents":{}}');
    expect(job?.headers).toEqual({
      host: new URL(base).host,
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
    });
  });

  it('writes the reply of the worker: status, headers, body, and the mode that rendered it', async () => {
    const pool = fakePool({
      render: () =>
        Promise.resolve({
          status: 422,
          headers: { 'content-type': 'application/json', 'x-site': 'one' },
          body: new TextEncoder().encode('{"errors":[]}'),
          mode: 'shared',
        }),
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(response.status).toBe(422);
    expect(response.headers.get('x-site')).toBe('one');
    expect(response.headers.get('content-length')).toBe('13');
    expect(response.headers.get(MODE_HEADER)).toBe('shared');
    expect(await response.text()).toBe('{"errors":[]}');
  });

  it('counts the length of the body in bytes, not characters', async () => {
    const pool = fakePool({
      render: () =>
        Promise.resolve({
          status: 200,
          headers: {},
          body: new TextEncoder().encode('é€'),
          mode: 'fresh',
        }),
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(response.headers.get('content-length')).toBe('5');
    expect(await response.text()).toBe('é€');
  });

  it.each([['text/plain'], [''], ['application/x-www-form-urlencoded']])(
    'answers 404 to the content type "%s" without asking the pool',
    async (type) => {
      const pool = fakePool();
      const base = await start(pool);
      const response = await fetch(`${base}/__preview/render?path=%2F`, {
        method: 'POST',
        headers: type === '' ? {} : { 'content-type': type },
        body: '{}',
      });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('Not Found');
      expect(pool.jobs).toEqual([]);
    },
  );

  it('answers 403 to a cross-site request without asking the pool', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Forbidden');
    expect(pool.jobs).toEqual([]);
  });

  it('takes a body of exactly the limit and refuses one byte more with 413', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const send = (size: number) =>
      fetch(`${base}/__preview/render?path=%2F`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: 'x'.repeat(size),
      });
    expect((await send(MAX_BODY_BYTES)).status).toBe(200);
    const refused = await send(MAX_BODY_BYTES + 1);
    expect(refused.status).toBe(413);
    expect(await refused.text()).toBe(
      `Body must be at most ${MAX_BODY_BYTES} bytes`,
    );
    expect(pool.jobs).toHaveLength(1);
  });

  it('refuses a body that grows past the limit when it declares no length', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const chunk = 'x'.repeat(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 5; i++)
          controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body,
      duplex: 'half',
    } as RequestInit);
    expect(response.status).toBe(413);
    expect(pool.jobs).toEqual([]);
  });

  it('gives an empty page when the query has no path, and lets the worker answer 400', async () => {
    const pool = fakePool();
    const base = await start(pool);
    await fetch(`${base}/__preview/render`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(pool.jobs[0]?.page).toBe('');
    expect(pool.jobs[0]?.url).toBe('/__preview/render');
  });

  it.each([
    ['superseded', 409, undefined],
    ['render-timeout', 504, undefined],
    ['render-worker-failed', 503, '4'],
  ] as const)(
    'answers a pool error %s as JSON with status %i',
    async (code, status, retry) => {
      const pool = fakePool({
        render: () =>
          Promise.reject(
            new PoolError(
              code,
              `text of ${code}`,
              retry === undefined ? undefined : 4,
            ),
          ),
        mode: { configured: 'auto', effective: 'shared', spares: 2 },
      });
      const base = await start(pool);
      const response = await fetch(`${base}/__preview/render?path=%2F`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: '{}',
      });
      expect(response.status).toBe(status);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(response.headers.get('retry-after')).toBe(retry ?? null);
      expect(response.headers.get(MODE_HEADER)).toBe('shared');
      expect(await response.json()).toEqual({
        error: code,
        code,
        message: `text of ${code}`,
      });
    },
  );

  it('leaves out the mode header of an error while the mode is not decided', async () => {
    const pool = fakePool({
      render: () => Promise.reject(new PoolError('superseded', 'x')),
      mode: { configured: 'auto', effective: null, spares: 2 },
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(response.status).toBe(409);
    expect(response.headers.has(MODE_HEADER)).toBe(false);
  });

  it('answers 500 to an error that is not the pool’s, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pool = fakePool({
      render: () => Promise.reject(new Error('bug in the pool')),
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Internal Server Error');
    expect(log).toHaveBeenCalledWith(new Error('bug in the pool'));
  });
});

describe('the spares header', () => {
  it.each([
    ['a render', 'render'],
    ['a warm call', 'warm'],
    ['a route the adapter answers', 'config'],
  ])(
    'goes with the mode on the answer to %s, with the count the pool keeps',
    async (_name, route) => {
      const pool = fakePool({
        mode: { configured: 'fresh', effective: 'fresh', spares: 1 },
      });
      const base = await start(pool);
      const response =
        route === 'render'
          ? await fetch(`${base}/__preview/render?path=%2F`, {
              method: 'POST',
              headers: JSON_HEADERS,
              body: '{}',
            })
          : route === 'warm'
            ? await fetch(`${base}/__preview/warm`, { method: 'POST' })
            : await fetch(`${base}/__preview/config`);
      expect(response.headers.get(MODE_HEADER)).toBe('fresh');
      expect(response.headers.get(SPARES_HEADER)).toBe('1');
    },
  );

  it('is not sent while the mode is not known, or with a pool error that has no mode', async () => {
    const pool = fakePool({
      render: () => Promise.reject(new PoolError('superseded', 'x')),
      mode: { configured: 'auto', effective: null, spares: 2 },
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/render?path=%2F`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(response.headers.has(SPARES_HEADER)).toBe(false);
  });

  it('shows 0 when the pool keeps no spare', async () => {
    const pool = fakePool({
      mode: { configured: 'fresh', effective: 'fresh', spares: 0 },
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(response.headers.get(SPARES_HEADER)).toBe('0');
  });
});

describe('POST /__preview/warm', () => {
  it('asks the pool to warm and answers 204 with the mode', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(response.status).toBe(204);
    expect(response.headers.get(MODE_HEADER)).toBe('fresh');
    expect(pool.warms).toHaveLength(1);
  });

  it('answers 204 without the mode header while the mode is not decided', async () => {
    const pool = fakePool({
      mode: { configured: 'auto', effective: null, spares: 2 },
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(response.status).toBe(204);
    expect(response.headers.has(MODE_HEADER)).toBe(false);
  });

  it('answers 403 to a cross-site request and does not warm', async () => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/warm`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(response.status).toBe(403);
    expect(pool.warms).toEqual([]);
  });

  it('answers the failure of a worker that cannot load as JSON', async () => {
    const pool = fakePool({
      warm: () =>
        Promise.reject(
          new PoolError('render-worker-failed', 'import failed', 2),
        ),
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('2');
    expect(await response.json()).toEqual({
      error: 'render-worker-failed',
      code: 'render-worker-failed',
      message: 'import failed',
    });
  });
});

describe('handlePoolRoute: what it leaves to the adapter', () => {
  it.each([
    ['GET', '/__preview/render'],
    ['GET', '/__preview/warm'],
    ['PUT', '/__preview/render?path=%2F'],
    ['POST', '/__preview/validate'],
    ['POST', '/__preview/config'],
    ['GET', '/__preview/anchor'],
  ])('passes %s %s on, with the mode header', async (method, target) => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(base + target, {
      method,
      ...(method === 'GET' ? {} : { headers: JSON_HEADERS, body: '{}' }),
    });
    expect(await response.text()).toBe('rest');
    expect(response.headers.get(MODE_HEADER)).toBe('fresh');
    expect(pool.jobs).toEqual([]);
    expect(pool.warms).toEqual([]);
  });

  it('passes a /__preview/ request on without the mode header until the mode is decided', async () => {
    const pool = fakePool({
      mode: { configured: 'auto', effective: null, spares: 2 },
    });
    const base = await start(pool);
    const response = await fetch(`${base}/__preview/config`);
    expect(await response.text()).toBe('rest');
    expect(response.headers.has(MODE_HEADER)).toBe(false);
  });

  it.each([
    '/',
    '/blog/a',
    '/_image?href=x',
    '/preview/render',
    '/__previews/render',
    '/blog/__preview-notes',
    '/blog/a?next=/__preview/render',
    '/__dev/memory',
  ])('passes %s on without the mode header', async (target) => {
    const pool = fakePool();
    const base = await start(pool);
    const response = await fetch(base + target, { method: 'POST', body: '{}' });
    expect(await response.text()).toBe('rest');
    expect(response.headers.has(MODE_HEADER)).toBe(false);
    expect(pool.jobs).toEqual([]);
  });
});

describe('handlePoolRoute: the node’s own routes at their exact address only', () => {
  /** Sends the target as written: fetch would rewrite dot segments and backslashes. */
  const send = (
    base: string,
    method: string,
    target: string,
  ): Promise<{ status: number; mode: unknown; text: string }> =>
    new Promise((resolve, reject) => {
      const sent = request(
        base,
        { method, path: target, headers: JSON_HEADERS },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              mode: res.headers[MODE_HEADER],
              text: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      sent.on('error', reject);
      sent.end(method === 'POST' ? '{}' : undefined);
    });

  it.each([
    '/__preview/render/',
    '/__preview/render/?path=%2F',
    '/__preview//render',
    '//__preview/render',
    '/__preview/%72ender',
    '/__preview/%2572ender',
    '/%5F%5Fpreview/render',
    '/__preview%2Frender',
    '/__preview%252Frender',
    '/__preview\\render',
    '/__PREVIEW/render',
    '/x/../__preview/render',
    '/__preview/./render',
    '/docs/__preview/render',
    '/docs/__preview/render/',
    '/docs/__preview/config',
    '/__preview/render#a',
    'http://localhost/__preview/render',
    '/__preview',
    '/__preview/',
    '/__preview/render/extra',
    '/__preview/warmer',
    '/__preview/validate/',
    '/__preview/warm/',
    '/__preview/addresses/',
    // Encoded deeper than the path is read.
    `/%${'25'.repeat(9)}41`,
  ])('answers 404 to %s without the pool or the adapter', async (target) => {
    const pool = fakePool();
    const rest = vi.fn((_req: IncomingMessage, res: ServerResponse) => {
      res.end('rest');
    });
    const base = await start(pool, rest);
    for (const method of ['GET', 'POST']) {
      expect(await send(base, method, target)).toStrictEqual({
        status: 404,
        mode: 'fresh',
        text: 'Not Found',
      });
    }
    expect(rest).not.toHaveBeenCalled();
    expect(pool.jobs).toStrictEqual([]);
    expect(pool.warms).toStrictEqual([]);
  });
});

describe('POST /__preview/render: the newest accepted request wins', () => {
  it('lets no completion of an older request replace the kept render, even when it finishes last', async () => {
    let finishA!: (answer: RenderAnswer) => void;
    const heldA = new Promise<RenderAnswer>((resolve) => {
      finishA = resolve;
    });
    const answerOf = (html: string): RenderAnswer => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(
        JSON.stringify({
          html,
          head: { meta: [] },
          documents: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
        }),
      ),
      mode: 'fresh',
    });
    const pool = fakePool({
      render: (job) =>
        job.body.includes('draft-a')
          ? heldA
          : Promise.resolve(answerOf('<body><h1>B</h1></body>')),
    });
    const reload = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => '<html><head></head><body></body></html>',
    });
    const base = await start(pool, undefined, reload);
    const post = (draft: string) =>
      fetch(`${base}/__preview/render?path=%2Flanding%2Fhome-v2`, {
        method: 'POST',
        headers: {
          ...JSON_HEADERS,
          cookie: '__Host-preview=token',
          'x-preview-frame': 'frame-1',
        },
        body: `{"documents":{"landing/home-v2":{"title":"${draft}"}},"media":{}}`,
      });
    // A is accepted and held; B is accepted, and finishes first.
    const pendingA = post('draft-a');
    while (pool.jobs.length < 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const answerB = await (await post('draft-b')).json();
    expect(answerB.mode).toBe('reload');
    finishA(answerOf('<body><h1>A</h1></body>'));
    const answerA = await (await pendingA).json();
    expect(answerA.mode).toBe('same');
    const captured: string[] = [];
    const res = {
      writeHead: () => res,
      end: (text: string) => {
        captured.push(text);
      },
    } as unknown as ServerResponse;
    expect(
      reload.serve(
        {
          method: 'GET',
          url: '/landing/home-v2?__frame=frame-1',
          headers: { cookie: '__Host-preview=token' },
        },
        res,
      ),
    ).toBe(true);
    expect(captured.join('')).toContain('<h1>B</h1>');
    expect(captured.join('')).not.toContain('<h1>A</h1>');
  });
});

describe('the auto check, through the routes', () => {
  it('answers the warm call with no mode header while the check has not decided, and answers a validate at once', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, job, nth) =>
        job.page === '/' && nth === 1
          ? gate.promise
          : Promise.resolve(replyWith(3)),
    });
    const pool = createRenderPool({
      mode: 'auto',
      createWorker: harness.createWorker,
      log: () => undefined,
    });
    const base = await start(pool, (_req, res) => {
      res.writeHead(200).end('rest');
    });
    const warm = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(warm.status).toBe(204);
    expect(warm.headers.has(MODE_HEADER)).toBe(false);
    // The validate is not the pool's: it is answered by the rest of the server, while the check still runs.
    const validate = await fetch(`${base}/__preview/validate`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{}',
    });
    expect(await validate.text()).toBe('rest');
    expect(validate.headers.has(MODE_HEADER)).toBe(false);

    gate.resolve(replyWith(3));
    await settle(20);
    const decided = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(decided.headers.get(MODE_HEADER)).toBe('shared');
  });
});

describe('/__preview/addresses', () => {
  const book = {
    state: 'complete' as const,
    addresses: [{ path: '/a', route: '/a' }],
    routes: [],
    failed: [],
  };

  async function serve(pool: RenderPool): Promise<string> {
    const started = createServer((req, res) => {
      void handlePoolRoute(pool, req, res, undefined, () => book).then(
        (handled) => {
          if (!handled) res.end('rest');
        },
      );
    });
    server = started;
    await new Promise<void>((resolve) =>
      started.listen(0, '127.0.0.1', resolve),
    );
    return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
  }

  it('answers GET with the book, without a worker', async () => {
    const pool = fakePool();
    const response = await fetch(`${await serve(pool)}/__preview/addresses`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get(MODE_HEADER)).toBe('fresh');
    expect(await response.json()).toStrictEqual(book);
    expect(pool.jobs).toStrictEqual([]);
  });

  it('sends POST to a worker and answers as it does', async () => {
    const pool = fakePool();
    const response = await fetch(`${await serve(pool)}/__preview/addresses`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{"documents":{}}',
    });
    expect(await response.json()).toStrictEqual({ ok: true });
    expect(response.headers.get(MODE_HEADER)).toBe('fresh');
    expect(
      pool.jobs.map(({ page, url, body }) => ({ page, url, body })),
    ).toStrictEqual([
      {
        page: '/__preview/addresses',
        url: '/__preview/addresses',
        body: '{"documents":{}}',
      },
    ]);
  });

  it('refuses a POST that is not JSON before any worker', async () => {
    const pool = fakePool();
    const response = await fetch(`${await serve(pool)}/__preview/addresses`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'x',
    });
    expect(response.status).toBe(404);
    expect(pool.jobs).toStrictEqual([]);
  });

  it('leaves a GET to the adapter without a book', async () => {
    const response = await fetch(
      `${await start(fakePool())}/__preview/addresses`,
    );
    expect(await response.text()).toBe('rest');
  });

  it('answers a pool failure as its error', async () => {
    const pool = fakePool({
      render: () =>
        Promise.reject(new PoolError('superseded', 'A newer one replaced it')),
    });
    const response = await fetch(`${await serve(pool)}/__preview/addresses`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{"documents":{}}',
    });
    expect(response.status).toBe(409);
  });
});

describe('POST /__preview/render with an address book', () => {
  const own = { document: 'blog/a', rule: 'param' as const };
  const BOOKED =
    '"booked":{"route":"/blog/[slug]","document":"blog/a","rule":"param"}';

  const bookOf = (
    path = '/blog/a',
    state: AddressBook['state'] = 'complete',
  ): AddressBook => ({
    state,
    addresses: [
      { path: '/blog/b', route: '/blog/[slug]' },
      { path, route: '/blog/[slug]', own },
    ],
    routes: [],
    failed: [],
  });

  /** The body the pool was given for a render of `page`. */
  async function bodyFor(
    book: AddressBook,
    page = '/blog/a',
    body = '{"documents":{}}',
    reload?: ReloadMarks,
  ): Promise<string | undefined> {
    const pool = fakePool();
    const started = createServer((req, res) => {
      void handlePoolRoute(pool, req, res, reload, () => book);
    });
    server = started;
    await new Promise<void>((resolve) =>
      started.listen(0, '127.0.0.1', resolve),
    );
    const { port } = started.address() as AddressInfo;
    await fetch(
      `http://127.0.0.1:${port}/__preview/render?path=${encodeURIComponent(page)}`,
      { method: 'POST', headers: JSON_HEADERS, body },
    );
    return pool.jobs[0]?.body;
  }

  it('adds what the book holds for the address, with its route', async () => {
    expect(await bodyFor(bookOf())).toBe(`{"documents":{},${BOOKED}}`);
  });

  it.each([
    ['a slash at the end', '/blog/a', '/blog/a/'],
    ['a query', '/blog/a', '/blog/a?x=1'],
    ['an anchor', '/blog/a', '/blog/a#top'],
    ['an escaped letter', '/blog/%C3%A9', '/blog/\u00e9'],
  ])('finds the address written with %s', async (_, path, page) => {
    expect(await bodyFor(bookOf(path), page)).toBe(
      `{"documents":{},${BOOKED}}`,
    );
  });

  const SENT =
    '{"documents":{},"booked":{"route":"/","document":"x","rule":"read"}}';

  it('gives its own in place of one the request sent', async () => {
    expect(await bodyFor(bookOf(), '/blog/a', SENT)).toBe(
      `{"documents":{},${BOOKED}}`,
    );
  });

  it.each([
    ['the book has nothing for the address', bookOf(), '/blog/c', SENT],
    [
      'the book is not complete',
      bookOf('/blog/a', 'building'),
      '/blog/a',
      SENT,
    ],
    [
      'the one sent is of no use',
      bookOf(),
      '/blog/c',
      '{"documents":{},"booked":1}',
    ],
    [
      'its name is written with an escape',
      bookOf(),
      '/blog/c',
      '{"documents":{},"\\u0062ooked":1}',
    ],
  ])('takes out one the request sent when %s', async (_, book, page, sent) => {
    expect(await bodyFor(book, page, sent)).toBe('{"documents":{}}');
  });

  it('keeps the other keys of a body it takes one out of', async () => {
    const sent = '{"documents":{"__proto__":null},"booked":1}';
    expect(await bodyFor(bookOf(), '/blog/c', sent)).toBe(
      '{"documents":{"__proto__":null}}',
    );
  });

  it('takes one out of a body that is no envelope', async () => {
    expect(await bodyFor(bookOf(), '/blog/a', '{"booked":1}')).toBe('{}');
  });

  it.each(['not json', 'null', '[1]'])(
    'leaves the body %s as it is',
    async (sent) => {
      expect(await bodyFor(bookOf(), '/blog/a', sent)).toBe(sent);
    },
  );

  it.each(['/__preview/render?path=%2F', '/__preview/addresses'])(
    'takes it out without a book: %s',
    async (route) => {
      const pool = fakePool();
      await fetch(`${await start(pool)}${route}`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: SENT,
      });
      expect(pool.jobs.map(({ body }) => body)).toStrictEqual([
        '{"documents":{}}',
      ]);
    },
  );

  it.each(['building', 'unavailable'] as const)(
    'adds nothing while the book is %s',
    async (state) => {
      expect(await bodyFor(bookOf('/blog/a', state))).toBe('{"documents":{}}');
    },
  );

  it.each([
    ['an address the book does not list', '/blog/c'],
    ['an address with no document', '/blog/b'],
  ])('adds nothing for %s', async (_, page) => {
    expect(await bodyFor(bookOf(), page)).toBe('{"documents":{}}');
  });

  it('leaves a body that is no envelope as it is', async () => {
    expect(await bodyFor(bookOf(), '/blog/a', '{"documents":1}')).toBe(
      '{"documents":1}',
    );
  });

  it.each([
    ['at', 0, true],
    ['over', 1, false],
  ])('keeps the body it gives %s the cap within it', async (_, over, added) => {
    const empty = `{"documents":{},"base":"",${BOOKED}}`;
    const base = 'a'.repeat(MAX_BODY_BYTES - empty.length + over);
    const sent = `{"documents":{},"base":"${base}"}`;
    const given = await bodyFor(bookOf(), '/blog/a', sent);
    expect(given?.length).toBe(added ? MAX_BODY_BYTES : sent.length);
  });

  it('gives the reload marks the body as the request sent it', async () => {
    const reload = createReloadMarks({ paths: [], builtPage: () => '' });
    const mark = vi.spyOn(reload, 'mark');
    await bodyFor(bookOf(), '/blog/a', SENT, reload);
    expect(mark.mock.calls[0]?.[0].request).toBe(SENT);
  });
});
