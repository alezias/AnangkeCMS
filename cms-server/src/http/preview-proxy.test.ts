import { once } from 'node:events';
import {
  request as httpRequest,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeHard,
  listenOn,
  rawRequest,
  serve,
  statusOf,
} from '../../test/helpers/raw-http.ts';
import { createPreviewProxy, isPassedPath } from './preview-proxy.ts';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeHard));
});

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  raw: string[];
  body: string;
}

/** A node that records each request and answers with `answer`, and a proxy in front of it. */
async function rig(
  answer: (req: IncomingMessage, res: ServerResponse) => void = (_, res) => {
    res.end('from the node');
  },
) {
  const seen: Seen[] = [];
  const node = serve((req, res) => {
    const record: Seen = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      raw: req.rawHeaders,
      body: '',
    };
    seen.push(record);
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      record.body += chunk;
    });
    req.on('end', () => answer(req, res));
  });
  const nodePort = await listenOn(node);
  const front = serve(createPreviewProxy({ port: nodePort }));
  const port = await listenOn(front);
  servers.push(node, front);
  return { seen, port, node };
}

async function frontOf(
  node: RequestListener,
  limitMs?: number,
): Promise<number> {
  const server = serve(node);
  const nodePort = await listenOn(server);
  const front = serve(createPreviewProxy({ port: nodePort, limitMs }));
  servers.push(server, front);
  return listenOn(front);
}

const HEAD = ['Host: preview.localhost', 'Connection: close'];

describe('isPassedPath', () => {
  it.each([
    '/',
    '/blog/post/',
    '/_astro/page.abc.js',
    '/search?q=/__preview/validate',
    '/docs/__previews',
    '/x__preview/validate',
    '/a%20b',
    '/a%zz',
    '/__preview/render',
    '/__preview/render?path=%2Fblog',
    '/__preview/config',
    '/__preview/config?x=1',
  ])('passes %s', (target) => {
    expect(isPassedPath(target)).toBe(true);
  });

  it.each([
    '/__preview',
    '/__preview/',
    '/__preview/validate',
    '/__preview/warm',
    '/__preview/anchor',
    '/__preview/render/',
    '/__preview/config/',
    '/__PREVIEW/validate',
    '/__Preview/render',
    '/__preview/Render',
    '/__preview//render',
    '//__preview/validate',
    '//__preview/render',
    '/x//__preview/validate',
    '/__preview/./validate',
    '/__preview/x/../validate',
    '/x/../__preview/validate',
    '/__preview/render/../validate',
    '/__preview/%2e%2e/__preview/warm',
    '/%5F%5Fpreview/validate',
    '/__previe%77/validate',
    '/%255F%255Fpreview/validate',
    '/__preview%2Fvalidate',
    '/__preview%2frender',
    '/x%2F__preview%2Fwarm',
    '/__preview\\validate',
    '/x%5C__preview%5Cwarm',
    '/__preview%3Fx',
    '/__preview%23x',
    '/__preview/render%3F',
    '/__preview/render#x',
    '/docs/__preview/validate',
    'http://preview.localhost/__preview/render',
    'http://preview.localhost/blog',
    '*',
    '',
  ])('refuses %j', (target) => {
    expect(isPassedPath(target)).toBe(false);
  });

  it('refuses a path that is encoded over and over, and passes one that stops in time', () => {
    const encoded = (times: number): string => `/%${'25'.repeat(times)}41`;
    expect(isPassedPath(encoded(6))).toBe(true);
    expect(isPassedPath(encoded(7))).toBe(false);
  });
});

describe('createPreviewProxy', () => {
  it('passes the method, the target, the body and the Host to the node, and its answer back', async () => {
    const h = await rig((_, res) => {
      res.writeHead(201, { 'content-type': 'text/x-test', 'x-node': 'yes' });
      res.end('from the node');
    });
    const answer = await rawRequest(
      h.port,
      [
        'POST /__preview/render?path=%2Fa HTTP/1.1',
        'Host: Preview.Localhost:4520',
        'Content-Length: 4',
        'Cookie: __Host-preview=t',
        'Connection: close',
      ],
      'body',
    );
    expect(statusOf(answer)).toBe(201);
    expect(answer).toContain('x-node: yes');
    expect(answer).toContain('from the node');
    expect(h.seen).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/__preview/render?path=%2Fa',
        body: 'body',
      }),
    ]);
    expect(h.seen[0]?.headers).toEqual({
      host: 'Preview.Localhost:4520',
      'content-length': '4',
      cookie: '__Host-preview=t',
      connection: 'keep-alive',
    });
  });

  it('removes every Authorization header, whatever its case, and the hop-by-hop headers', async () => {
    const h = await rig();
    await rawRequest(h.port, [
      'GET / HTTP/1.1',
      'Host: preview.localhost',
      'Authorization: Bearer one',
      'authorization: Bearer two',
      'AUTHORIZATION: Bearer three',
      'aUtHoRiZaTiOn:Basic four',
      'Proxy-Authorization: Basic five',
      'TE: trailers',
      'Keep-Alive: timeout=5',
      'Proxy-Connection: keep-alive',
      'Trailer: x-later',
      'Expect: 100-continue',
      'X-Named: hop',
      'X-Kept: end',
      'Connection: close, X-Named, host',
    ]);
    expect(h.seen[0]?.headers).toEqual({
      host: 'preview.localhost',
      'x-kept': 'end',
      connection: 'keep-alive',
    });
  });

  it('keeps the length of a body that a Connection header names', async () => {
    const h = await rig();
    await rawRequest(
      h.port,
      [
        'POST /__preview/render HTTP/1.1',
        ...HEAD,
        'Connection: content-length',
        'Content-Length: 3',
      ],
      'abc',
    );
    expect(h.seen[0]?.headers['content-length']).toBe('3');
    expect(h.seen[0]?.body).toBe('abc');
  });

  it('frames a chunked body again, also on a GET, and drops an Authorization trailer', async () => {
    const h = await rig();
    await rawRequest(
      h.port,
      ['GET /a HTTP/1.1', ...HEAD, 'Transfer-Encoding: chunked'],
      '3\r\nabc\r\n0\r\nAuthorization: Bearer late\r\n\r\n',
    );
    expect(h.seen).toHaveLength(1);
    expect(h.seen[0]?.body).toBe('abc');
    expect(h.seen[0]?.headers['transfer-encoding']).toBe('chunked');
    expect(h.seen[0]?.headers.authorization).toBeUndefined();
  });

  it.each([
    'POST /__preview/validate HTTP/1.1',
    'POST /__preview/warm HTTP/1.1',
    'GET http://preview.localhost/__preview/validate HTTP/1.1',
    'OPTIONS * HTTP/1.1',
  ])('answers 404 without asking the node: %s', async (line) => {
    const h = await rig();
    const answer = await rawRequest(h.port, [line, ...HEAD]);
    expect(statusOf(answer)).toBe(404);
    expect(answer).toContain('Not Found');
    expect(h.seen).toEqual([]);
  });

  it('keeps several Set-Cookie headers apart, and drops the hop-by-hop ones of the answer', async () => {
    const h = await rig((_, res) => {
      res.writeHead(200, [
        'Set-Cookie',
        'a=1',
        'Set-Cookie',
        'b=2; Expires=Wed, 01 Jan 2031 00:00:00 GMT',
        'Proxy-Authenticate',
        'Basic',
        'X-Hop',
        'gone',
        'Connection',
        'x-hop',
      ]);
      res.end();
    });
    const answer = await rawRequest(h.port, ['GET / HTTP/1.1', ...HEAD]);
    expect(answer).toContain(
      'Set-Cookie: a=1\r\nSet-Cookie: b=2; Expires=Wed, 01 Jan 2031 00:00:00 GMT\r\n',
    );
    expect(answer.toLowerCase()).not.toContain('x-hop');
    expect(answer.toLowerCase()).not.toContain('proxy-authenticate');
  });

  it('answers 503 with Retry-After while no node listens', async () => {
    const gone = serve(() => undefined);
    const nodePort = await listenOn(gone);
    await closeHard(gone);
    const front = serve(createPreviewProxy({ port: nodePort }));
    servers.push(front);
    const answer = await rawRequest(
      await listenOn(front),
      ['POST /__preview/render HTTP/1.1', ...HEAD, 'Content-Length: 4'],
      'body',
    );
    expect(statusOf(answer)).toBe(503);
    expect(answer.toLowerCase()).toContain('retry-after: 5\r\n');
    expect(answer).toContain('The preview is not available yet. Try again.');
  });

  it('answers 400 when the request to the node cannot be built', async () => {
    const front = serve(
      createPreviewProxy({
        port: 1,
        request: (() => {
          throw new TypeError('bad');
        }) as typeof httpRequest,
      }),
    );
    servers.push(front);
    const answer = await rawRequest(await listenOn(front), [
      'GET / HTTP/1.1',
      ...HEAD,
    ]);
    expect(statusOf(answer)).toBe(400);
  });

  it('streams both bodies: each side reads a part before the other side has ended', async () => {
    let reply: ServerResponse | undefined;
    const seenByNode: string[] = [];
    let nodeRequest: IncomingMessage | undefined;
    const port = await frontOf((req, res) => {
      nodeRequest = req;
      reply = res;
      req.on('data', (chunk) => seenByNode.push(String(chunk)));
    });
    const client = httpRequest({ port, method: 'POST', path: '/up' });
    client.write('first');
    await vi.waitFor(() => expect(seenByNode.join('')).toBe('first'));
    expect(nodeRequest?.complete).toBe(false);
    reply?.writeHead(200);
    reply?.write('early');
    const [answer] = (await once(client, 'response')) as [IncomingMessage];
    const [part] = await once(answer, 'data');
    expect(String(part)).toBe('early');
    client.end();
    await vi.waitFor(() => expect(nodeRequest?.complete).toBe(true));
    reply?.end();
    await once(answer, 'end');
  });

  it('passes on an answer that the node gives before the body has all arrived', async () => {
    const port = await frontOf((_req, res) => {
      res.writeHead(413, { 'content-length': 9 });
      res.end('too large');
    });
    const client = httpRequest({ port, method: 'POST', path: '/up' });
    client.on('error', () => undefined);
    client.write(Buffer.alloc(1024 * 1024));
    const [answer] = (await once(client, 'response')) as [IncomingMessage];
    let text = '';
    answer.on('data', (chunk) => {
      text += chunk;
    });
    await once(answer, 'end');
    expect([answer.statusCode, text]).toEqual([413, 'too large']);
    client.destroy();
  });

  it('ends the request to the node when the client goes away', async () => {
    let aborted = false;
    let reached = false;
    const port = await frontOf((req) => {
      reached = true;
      req.on('aborted', () => {
        aborted = true;
      });
      req.resume();
    });
    const client = httpRequest({ port, method: 'POST', path: '/up' });
    client.on('error', () => undefined);
    client.write('part');
    await vi.waitFor(() => expect(reached).toBe(true));
    client.destroy();
    await vi.waitFor(() => expect(aborted).toBe(true));
  });

  it('ends the request to the node when the client leaves while it waits for the answer', async () => {
    let closed = false;
    let reached = false;
    const port = await frontOf((_, res) => {
      reached = true;
      res.on('close', () => {
        closed = true;
      });
    });
    const client = httpRequest({ port, path: '/slow' });
    client.on('error', () => undefined);
    client.end();
    await vi.waitFor(() => expect(reached).toBe(true));
    client.destroy();
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('cuts the answer to the client short when the node goes away mid-answer, and goes on serving', async () => {
    let reply: ServerResponse | undefined;
    const port = await frontOf((req, res) => {
      if (req.url === '/next') {
        res.end('still here');
        return;
      }
      reply = res;
      res.writeHead(200);
      res.write('half');
    });
    const client = httpRequest({ port, path: '/cut' });
    client.end();
    const [answer] = (await once(client, 'response')) as [IncomingMessage];
    const ended = new Promise<string>((resolve) => {
      answer.on('end', () => resolve('whole'));
      answer.on('error', () => resolve('cut'));
    });
    await once(answer, 'data');
    reply?.destroy();
    await expect(ended).resolves.toBe('cut');
    expect(answer.complete).toBe(false);
    const next = await rawRequest(port, ['GET /next HTTP/1.1', ...HEAD]);
    expect(next).toContain('still here');
  });

  it('answers 504 when the node never starts its answer, ends that request and goes on serving', async () => {
    let closed = false;
    const port = await frontOf((req, res) => {
      if (req.url === '/next') res.end('still here');
      else
        res.on('close', () => {
          closed = true;
        });
    }, 50);
    const answer = await rawRequest(port, ['GET /stuck HTTP/1.1', ...HEAD]);
    expect(statusOf(answer)).toBe(504);
    expect(answer).toContain('The preview did not answer in time. Try again.');
    await vi.waitFor(() => expect(closed).toBe(true));
    const next = await rawRequest(port, ['GET /next HTTP/1.1', ...HEAD]);
    expect(next).toContain('still here');
  });

  it('sets no limit on an answer that has started', async () => {
    const port = await frontOf((_, res) => {
      res.writeHead(200);
      res.write('first');
      setTimeout(() => res.end(' last'), 300);
    }, 50);
    const client = httpRequest({ port, path: '/long' });
    client.end();
    const [answer] = (await once(client, 'response')) as [IncomingMessage];
    let text = '';
    answer.on('data', (chunk) => {
      text += chunk;
    });
    await once(answer, 'end');
    expect(text).toBe('first last');
  });

  it('gives the node a minute by default', async () => {
    const limits: unknown[] = [];
    const front = serve(
      createPreviewProxy({
        port: 1,
        request: ((options: { timeout?: number }) => {
          limits.push(options.timeout);
          throw new TypeError('not sent');
        }) as unknown as typeof httpRequest,
      }),
    );
    servers.push(front);
    await rawRequest(await listenOn(front), ['GET / HTTP/1.1', ...HEAD]);
    expect(limits).toEqual([60_000]);
  });
});

describe('createPreviewProxy, event streams', () => {
  it.each([
    ['text/event-stream', 1],
    ['Text/Event-Stream; charset=utf-8', 1],
    ['text/event-streams', 0],
    ['text/html', 0],
  ])('tells of an answer of type %s %i time(s)', async (type, times) => {
    const onStream = vi.fn();
    const node = serve((_, res) => {
      res.writeHead(200, { 'content-type': type });
      res.end('data');
    });
    const front = serve(
      createPreviewProxy({ port: await listenOn(node), onStream }),
    );
    servers.push(node, front);
    await rawRequest(await listenOn(front), ['GET / HTTP/1.1', ...HEAD]);
    expect(onStream).toHaveBeenCalledTimes(times);
  });
});
