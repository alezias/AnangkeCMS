import { once } from 'node:events';
import fs from 'node:fs';
import {
  request as httpRequest,
  type RequestListener,
  type Server,
  type ServerOptions,
} from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeAppDeps } from '../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../test/helpers/git.ts';
import { fetchLocal } from '../test/helpers/local-fetch.ts';
import {
  closeHard,
  listenOn,
  rawRequest,
  serve,
  statusOf,
} from '../test/helpers/raw-http.ts';
import { openAuthStore } from './auth/store.ts';
import { createApp } from './http/app.ts';
import { readBody } from './http/body.ts';
import { createRequests } from './http/requests.ts';
import { logger } from './log.ts';
import { startServer } from './server.ts';

// createApp is a spy that calls the real one, so a test can hand the server a fake app for one call.
vi.mock('./http/app.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./http/app.ts')>();
  return { ...actual, createApp: vi.fn(actual.createApp) };
});

// Node looks for requests that take too long every 30 seconds: here often, so a test need not wait.
vi.mock('node:http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:http')>();
  const createServer = (options: ServerOptions, listener: RequestListener) =>
    actual.createServer(
      { ...options, connectionsCheckingInterval: 50 },
      listener,
    );
  return { ...actual, createServer };
});

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    // A refused upload can leave its connection open while the client is still sending.
    server.closeAllConnections();
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describe('startServer', () => {
  it('listens on 127.0.0.1 on the requested port', async () => {
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const address = server.address() as AddressInfo;
      expect(address).toEqual({
        address: '127.0.0.1',
        family: 'IPv4',
        port: address.port,
      });
      expect(address.port).toBeGreaterThan(0);
    } finally {
      await close(server);
    }
  });

  it('listens on every address with a sign-in, and asks for a session there', async () => {
    const root = await makeTestRoot();
    const store = await openAuthStore(root);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await startServer(
      { ...fakeAppDeps(), signIn: { store, log, siteName: 'Test site' } },
      0,
    );
    try {
      const { address, port } = server.address() as AddressInfo;
      expect(['::', '0.0.0.0']).toContain(address);
      const answer = await fetchLocal(`http://127.0.0.1:${port}/api/schema`, {
        headers: { host: 'localhost' },
      });
      expect(answer.status).toBe(401);
    } finally {
      await close(server);
      store.close();
      await removeTestRoot(root);
    }
  });

  it('serves the app over HTTP, with a JSON 404 for unknown paths', async () => {
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/nope`, {
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    } finally {
      await close(server);
    }
  });

  it('refuses a rebinding Host and a request with no Host with 421 over HTTP', async () => {
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const rebinding = await fetchLocal(
        `http://127.0.0.1:${port}/api/schema`,
        { headers: { host: 'localhost.evil.test' } },
      );
      expect(rebinding.status).toBe(421);
      expect(await rebinding.json()).toEqual({
        error: 'misdirected',
        message: 'The Host header is not an address of this CMS.',
      });
      // Node adds a Host header unless `setHost` is false, so this request has none on the wire.
      const noHost = await new Promise<{ status: number; body: string }>(
        (resolve, reject) => {
          const req = httpRequest(
            { host: '127.0.0.1', port, path: '/api/schema', setHost: false },
            (res) => {
              let body = '';
              res.setEncoding('utf8');
              res.on('data', (chunk: string) => {
                body += chunk;
              });
              res.on('end', () =>
                resolve({ status: res.statusCode ?? 0, body }),
              );
            },
          );
          req.on('error', reject);
          req.end();
        },
      );
      expect(noHost.status).toBe(421);
      expect(JSON.parse(noHost.body)).toEqual({
        error: 'misdirected',
        message: 'The Host header is not an address of this CMS.',
      });
    } finally {
      await close(server);
    }
  });

  it('reads a request body without failing, then answers the app response', async () => {
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/nope`, {
        method: 'POST',
        headers: { host: 'localhost' },
        body: 'x',
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    } finally {
      await close(server);
    }
  });
});

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// Uploads go through the streaming bridge: a real staging folder, one per test.
async function uploadServer() {
  const root = await makeTestRoot();
  const stagingDir = path.join(root, 'staging');
  const deps = {
    ...fakeAppDeps(),
    media: {
      stagingDir,
      mediaFile: path.join(root, 'media.json'),
      cmsOrigin: 'http://cms.localhost:4400',
    },
  };
  return { root, stagingDir, server: await startServer(deps, 0) };
}

// The bridge's own branches: the listen error path, the response copy, the 500 answer, and the Request
// built from the Node request (method, URL, headers, a repeated header). Each test gives the server a
// fake app for one call, so the bridge is what runs.
function fakeAppOnce(
  fetch: (request: Request) => Response | Promise<Response>,
): void {
  vi.mocked(createApp).mockReturnValueOnce({
    fetch,
  } as unknown as ReturnType<typeof createApp>);
}

describe('startServer: bridge edge cases', () => {
  it('rejects when the port is already in use, with its error code', async () => {
    const first = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = first.address() as AddressInfo;
      await expect(startServer(fakeAppDeps(), port)).rejects.toMatchObject({
        code: 'EADDRINUSE',
      });
    } finally {
      await close(first);
    }
  });

  it('keeps no error listener once it is listening, so a later server error is not swallowed', async () => {
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const later = new Error('later');
      expect(() => server.emit('error', later)).toThrow(later);
    } finally {
      await close(server);
    }
  });

  it('copies the status, headers and body of the app response', async () => {
    fakeAppOnce(
      () => new Response('ok', { status: 201, headers: { 'x-app': 'yes' } }),
    );
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/x`, {
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(201);
      expect(response.headers.get('x-app')).toBe('yes');
      expect(await response.text()).toBe('ok');
    } finally {
      await close(server);
    }
  });

  it('answers a JSON 500 and logs the error when the app throws', async () => {
    const error = new Error('boom');
    fakeAppOnce(() => {
      throw error;
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await startServer({ ...fakeAppDeps(), requestLog: log }, 0);
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/x`, {
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(500);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toEqual({ error: 'internal_error' });
      expect(log.error).toHaveBeenCalledWith('Unexpected error', {
        requestId: expect.any(String),
        route: '',
        error: expect.stringContaining('Error: boom'),
      });
    } finally {
      await close(server);
    }
  });

  it('cuts the connection when the body of an answer fails after its status, and holds no stop', async () => {
    const error = new Error('disk gone');
    fakeAppOnce(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(error);
            },
          }),
        ),
    );
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const requests = createRequests();
    const server = await startServer({ ...fakeAppDeps(), requests }, 0);
    try {
      const { port } = server.address() as AddressInfo;
      await expect(
        fetchLocal(`http://127.0.0.1:${port}/x`, {
          headers: { host: 'localhost' },
        }),
      ).rejects.toThrow('socket hang up');
      await requests.stop();
      expect(log).toHaveBeenCalledWith('Unexpected error', {
        requestId: expect.any(String),
        route: '',
        error: expect.stringContaining('Error: disk gone'),
      });
    } finally {
      log.mockRestore();
      await close(server);
    }
  });

  it('logs a thrown value that is not an Error under the id of its request line', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const deps = fakeAppDeps();
    const server = await startServer(
      {
        ...deps,
        requestLog: log,
        editor: {
          ...deps.editor,
          dist: {
            ...deps.editor.dist,
            html: () => Promise.reject('no build'),
          },
        },
      },
      0,
    );
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/`, {
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'internal_error' });
      expect(log.error).toHaveBeenCalledTimes(1);
      expect(log.info).toHaveBeenCalledTimes(1);
      expect(log.info.mock.calls[0]?.[1]).toMatchObject({
        status: 500,
        requestId: log.error.mock.calls[0]?.[1].requestId,
      });
    } finally {
      await close(server);
    }
  });

  it('goes on serving after a client gives up in the middle of an upload', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const requests = createRequests();
    const server = await startServer(
      { ...fakeAppDeps(), requestLog: log, requests },
      0,
    );
    try {
      const { port } = server.address() as AddressInfo;
      const socket = net.connect(port, '127.0.0.1');
      await once(socket, 'connect');
      socket.write(
        'POST /api/media HTTP/1.1\r\nHost: localhost\r\nContent-Type: image/png\r\nContent-Length: 1000\r\n\r\nabc',
      );
      await vi.waitFor(() => expect(requests.running()).toHaveLength(1));
      socket.destroy();
      await vi.waitFor(() => expect(requests.running()).toEqual([]));

      // Nothing failed here, so the request's own line says all there is.
      expect(log.error).not.toHaveBeenCalled();
      expect(log.info.mock.calls[0]?.[1]).toMatchObject({
        route: '/api/media',
        status: 400,
      });
      const after = await fetchLocal(`http://127.0.0.1:${port}/nope`, {
        headers: { host: 'localhost' },
      });
      expect(after.status).toBe(404);
    } finally {
      await close(server);
    }
  });

  it('gives the app the method, the URL on the loopback base, and the headers of a GET', async () => {
    let seen: Request | undefined;
    fakeAppOnce((request) => {
      seen = request;
      return new Response('ok');
    });
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      await fetchLocal(`http://127.0.0.1:${port}/a/b?q=1`, {
        headers: { host: 'localhost', 'x-test': 'yes' },
      });
      expect(seen?.method).toBe('GET');
      // The URL base is the fixed loopback address, never the Host header, and has no port.
      expect(seen?.url).toBe('http://127.0.0.1/a/b?q=1');
      expect(seen?.headers.get('x-test')).toBe('yes');
    } finally {
      await close(server);
    }
  });

  it('gives the app a HEAD request, which has no body to stream', async () => {
    let seenMethod: string | undefined;
    fakeAppOnce((request) => {
      seenMethod = request.method;
      return new Response(null, { status: 200 });
    });
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/x`, {
        method: 'HEAD',
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(200);
      expect(seenMethod).toBe('HEAD');
    } finally {
      await close(server);
    }
  });

  it('passes every value of a repeated request header to the app, as separate values', async () => {
    let seen: string[] = [];
    fakeAppOnce((request) => {
      seen = request.headers.getSetCookie();
      return new Response('ok');
    });
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      // An array-valued header is sent as one line per value.
      const req = httpRequest({
        host: '127.0.0.1',
        port,
        path: '/c',
        headers: { host: 'localhost', 'Set-Cookie': ['a=1', 'b=2'] },
      });
      req.end();
      const [res] = await once(req, 'response');
      res.resume();
      await once(res, 'end');
      expect(seen).toEqual(['a=1', 'b=2']);
    } finally {
      await close(server);
    }
  });
});

/** All that the server sends on one connection for `text`, also when it resets the connection at the end. */
function sentFor(port: number, text: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk;
    });
    socket.on('error', () => undefined);
    socket.on('close', () => resolve(received));
    socket.write(text);
  });
}

describe('startServer: a body that no route reads', () => {
  const LIMIT = 1_000_000;
  const PREVIEW = { origin: 'http://preview.test', nodePort: 1 };
  const NEXT = 'GET /b HTTP/1.1\r\nHost: cms.test\r\nConnection: close\r\n\r\n';

  const post = (host: string, size: number, body: string): string =>
    `POST /a HTTP/1.1\r\nHost: ${host}\r\nContent-Length: ${size}\r\n\r\n${body}`;
  const statuses = (answers: string) =>
    [...answers.matchAll(/HTTP\/1\.1 (\d+)/g)].map(([, status]) =>
      Number(status),
    );

  /** A server whose app refuses each POST with `refuse`, and answers each GET. */
  async function refusingServer(
    refuse: (request: Request) => Promise<number> = async () => 401,
  ): Promise<{ server: Server; port: number }> {
    vi.mocked(createApp).mockReturnValueOnce({
      fetch: async (request: Request) =>
        new Response(null, {
          status: request.method === 'POST' ? await refuse(request) : 200,
        }),
    } as unknown as ReturnType<typeof createApp>);
    const server = await startServer(
      { ...fakeAppDeps(), cmsOrigin: 'http://cms.test' },
      0,
      PREVIEW,
      LIMIT,
    );
    return { server, port: (server.address() as AddressInfo).port };
  }

  const tooLarge = (request: Request): Promise<number> =>
    readBody(request, 10).then(
      () => 200,
      () => 413,
    );

  it.each([
    ['by the app', 'cms.test', undefined, 401],
    ['for its size', 'cms.test', tooLarge, 413],
    ['for its host', 'other.test', undefined, 421],
  ])(
    'answers a body of the largest size that is refused %s, and the next request on the connection',
    async (_, host, refuse, status) => {
      const { server, port } = await refusingServer(refuse);
      try {
        const text = post(host, LIMIT, 'x'.repeat(LIMIT));
        expect(statuses(await sentFor(port, text + NEXT))).toEqual([
          status,
          200,
        ]);
      } finally {
        await close(server);
      }
    },
  );

  /** A chunked body: it has no Content-Length. */
  const chunked = (host: string, size: number): string => {
    const part = 'x'.repeat(0x1_0000);
    return `POST /a HTTP/1.1\r\nHost: ${host}\r\nTransfer-Encoding: chunked\r\n\r\n${`10000\r\n${part}\r\n`.repeat(size / part.length)}0\r\n\r\n`;
  };
  const declared = (host: string, size: number): string =>
    post(host, size, 'x'.repeat(size));

  it.each([
    ['a body refused by the app', 'cms.test', declared],
    ['a chunked body refused by the app', 'cms.test', chunked],
    ['a body refused for its host', 'other.test', declared],
    ['a chunked body refused for its host', 'other.test', chunked],
  ])('cuts the connection when %s is larger', async (_, host, text) => {
    const { server, port } = await refusingServer();
    try {
      const size = 20 * LIMIT;
      let read = 0;
      server.once('connection', (socket) => {
        socket.once('close', () => {
          read = socket.bytesRead;
        });
      });
      const answers = await sentFor(port, text(host, size) + NEXT);
      expect(statuses(answers)).not.toContain(200);
      await vi.waitFor(() => expect(read).toBeGreaterThan(LIMIT));
      expect(read).toBeLessThan(size / 2);
    } finally {
      await close(server);
    }
  });

  it.each([
    ['cms.test', 401],
    ['other.test', 421],
  ])(
    'answers at once when a client of %s stops sending, and cuts it off when its request takes too long',
    async (host, status) => {
      const { server, port } = await refusingServer();
      try {
        // The default is 5 minutes.
        expect(server.requestTimeout).toBe(300_000);
        server.requestTimeout = 1000;
        server.headersTimeout = 500;
        const client = net.connect(port, '127.0.0.1');
        client.on('error', () => undefined);
        const closed = once(client, 'close');
        const start = performance.now();
        client.write(post(host, LIMIT, 'x'.repeat(1000)));
        const [answer] = await once(client, 'data');
        expect(statuses(String(answer))).toEqual([status]);
        expect(performance.now() - start).toBeLessThan(900);
        await closed;
        expect(performance.now() - start).toBeGreaterThan(900);
      } finally {
        await close(server);
      }
    },
  );

  it('goes on after a client that leaves in the middle of a refused body', async () => {
    const { server, port } = await refusingServer();
    try {
      const gone = new Promise<void>((resolve) => {
        server.once('connection', (socket) => {
          socket.once('close', () => resolve());
        });
      });
      const client = net.connect(port, '127.0.0.1');
      client.on('error', () => undefined);
      client.write(post('cms.test', LIMIT, 'x'.repeat(LIMIT / 2)));
      await new Promise((resolve) => client.once('data', resolve));
      client.resetAndDestroy();
      await gone;
      expect(statuses(await sentFor(port, NEXT))).toEqual([200]);
    } finally {
      await close(server);
    }
  });

  it('keeps the connection after a body that was read, and after a request without one', async () => {
    const bodies: string[] = [];
    vi.mocked(createApp).mockReturnValueOnce({
      fetch: async (request: Request) => {
        bodies.push(await request.text());
        return new Response('ok');
      },
    } as unknown as ReturnType<typeof createApp>);
    const server = await startServer(fakeAppDeps(), 0);
    try {
      const { port } = server.address() as AddressInfo;
      const head = 'HTTP/1.1\r\nHost: localhost\r\n';
      const answers = await sentFor(
        port,
        `POST /a ${head}Content-Length: 3\r\n\r\nabcPOST /b ${head}Transfer-Encoding: chunked\r\n\r\n2\r\nde\r\n0\r\n\r\nGET /c ${head}\r\nGET /d ${head}Connection: close\r\n\r\n`,
      );
      expect(answers.match(/HTTP\/1\.1 200/g)).toHaveLength(4);
      expect(answers.match(/connection: close/gi)).toHaveLength(1);
      expect([...bodies].sort()).toEqual(['', '', 'abc', 'de']);
    } finally {
      await close(server);
    }
  });
});

describe('startServer: uploads stream through the bridge', () => {
  it('stores a PNG upload and answers 201', async () => {
    const { root, server } = await uploadServer();
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetchLocal(`http://127.0.0.1:${port}/api/media`, {
        method: 'POST',
        headers: { host: 'localhost', 'content-type': 'image/png' },
        body: PNG,
      });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({
        width: 1,
        height: 1,
        format: 'png',
      });
    } finally {
      await close(server);
      await removeTestRoot(root);
    }
  });

  it('refuses a body over the cap that has no Content-Length, with 413, and stores nothing', async () => {
    const { root, stagingDir, server } = await uploadServer();
    try {
      const { port } = server.address() as AddressInfo;
      const chunk = new Uint8Array(1024 * 1024);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (sent === 11) {
              controller.close();
              return;
            }
            sent += 1;
            controller.enqueue(chunk);
          },
        },
        { highWaterMark: 0 },
      );
      const response = await fetchLocal(`http://127.0.0.1:${port}/api/media`, {
        method: 'POST',
        headers: { host: 'localhost', 'content-type': 'image/png' },
        body,
        duplex: 'half',
      } as RequestInit);
      expect(response.status).toBe(413);
      expect(fs.existsSync(stagingDir)).toBe(false);
    } finally {
      await close(server);
      await removeTestRoot(root);
    }
  });

  it('stores nothing when the client disconnects mid-upload, and keeps serving', async () => {
    const { root, stagingDir, server } = await uploadServer();
    try {
      const { port } = server.address() as AddressInfo;
      const socket = net.connect(port, '127.0.0.1');
      await once(socket, 'connect');
      await new Promise<void>((resolve) =>
        socket.write(
          'POST /api/media HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: image/png\r\nContent-Length: 1000\r\n\r\npartial',
          () => resolve(),
        ),
      );
      socket.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(fs.existsSync(stagingDir)).toBe(false);
      const response = await fetchLocal(`http://127.0.0.1:${port}/nope`, {
        headers: { host: 'localhost' },
      });
      expect(response.status).toBe(404);
    } finally {
      await close(server);
      await removeTestRoot(root);
    }
  });
});

describe('startServer with a preview side', () => {
  const PREVIEW = 'http://preview.localhost:4520';

  async function hosted(): Promise<{ server: Server; node: Server }> {
    const node = serve((req, res) => {
      // It repeats the request's path, so it must not be read as a page.
      res.setHeader('content-type', 'text/plain');
      res.end(`node ${req.url}`);
    });
    const nodePort = await listenOn(node);
    const server = await startServer(fakeAppDeps(), 0, {
      origin: PREVIEW,
      nodePort,
    });
    return { server, node };
  }

  const ask = (server: Server, line: string, host: string): Promise<string> =>
    rawRequest((server.address() as AddressInfo).port, [
      line,
      `Host: ${host}`,
      'Connection: close',
    ]);

  it('serves the app on the CMS host, the node on the preview host, and 421 on any other', async () => {
    const { server, node } = await hosted();
    try {
      const { hostname } = new URL(fakeAppDeps().cmsOrigin);
      const cms = await ask(server, 'GET /api/nothing HTTP/1.1', hostname);
      expect(statusOf(cms)).toBe(404);
      expect(cms).toContain('not_found');
      expect(
        await ask(server, 'GET /page HTTP/1.1', 'preview.localhost:4520'),
      ).toContain('node /page');
      expect(
        statusOf(await ask(server, 'GET / HTTP/1.1', 'other.localhost')),
      ).toBe(421);
    } finally {
      await close(server);
      await closeHard(node);
    }
  });

  it('refuses an upgrade on the one port', async () => {
    const { server, node } = await hosted();
    try {
      const answer = await rawRequest((server.address() as AddressInfo).port, [
        'GET / HTTP/1.1',
        'Host: preview.localhost',
        'Connection: Upgrade',
        'Upgrade: websocket',
      ]);
      expect(statusOf(answer)).toBe(403);
    } finally {
      await close(server);
      await closeHard(node);
    }
  });

  it('listens on 127.0.0.1 only', async () => {
    const { server, node } = await hosted();
    try {
      expect((server.address() as AddressInfo).address).toBe('127.0.0.1');
    } finally {
      await close(server);
      await closeHard(node);
    }
  });
});
