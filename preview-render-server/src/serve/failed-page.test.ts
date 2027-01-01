// @ts-nocheck
import { createServer, request, type Server } from 'node:http';
import { writeResponse } from 'astro/app/node';
import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { answerEmptyFailure, failedPageHtml } from './failed-page.ts';

const ORIGINS = ['http://cms.localhost:4400', 'http://127.0.0.1:4400'];
let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise((done) => server.close(done));
  server = undefined;
});

/** What a request gets from `answer`, with the empty-500 answer in place. */
async function get(answer) {
  server = createServer((_req, res) => {
    res.setHeader('x-kept', 'yes');
    answerEmptyFailure(res, () => 'the page');
    answer(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    cache: response.headers.get('cache-control'),
    cookie: response.headers.get('set-cookie'),
    kept: response.headers.get('x-kept'),
    body: await response.text(),
  };
}

/** Runs the page's script against a framed window. */
function run(html) {
  const postMessage = vi.fn();
  const window = {
    location: { pathname: '/a', search: '?b=1&preview_token=t' },
    parent: { postMessage },
  };
  const document = { body: { append: vi.fn() } };
  const parts = html.toLowerCase().split('</script');
  expect(parts).toHaveLength(2);
  const script = html.split('<script>')[1].split('</script>')[0];
  new Function('window', 'document', script)(window, document);
  return postMessage;
}

describe('failedPageHtml', () => {
  it('tells each editor origin the path and the error', () => {
    const post = run(failedPageHtml(ORIGINS, 'boom'));
    const message = {
      type: 'preview:failed',
      message: 'boom',
      path: '/a?b=1',
    };
    expect(post.mock.calls).toStrictEqual(
      ORIGINS.map((origin) => [message, origin]),
    );
  });

  it('sends no message when the error is not known', () => {
    const post = run(failedPageHtml(ORIGINS, ''));
    expect(post.mock.calls[0][0]).toStrictEqual({
      type: 'preview:failed',
      path: '/a?b=1',
    });
  });

  it.each([
    '</script><script>alert(1)</script>',
    '</SCRIPT >',
    '<!--<script>',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text must reach the page as written, `${x}` included
    'a\u2028b\'"`\\${x}',
  ])('keeps the error %j inside its string', (line) => {
    const post = run(failedPageHtml(ORIGINS, line));
    expect(post.mock.calls[0][0].message).toBe(line);
  });
});

describe('answerEmptyFailure', () => {
  const page = {
    status: 500,
    type: 'text/html; charset=utf-8',
    cache: 'no-store',
    kept: 'yes',
    body: 'the page',
  };

  it('puts the page on a 500 with no body, and keeps the other headers', async () => {
    const got = await get((res) => {
      res.writeHead(500, {
        'content-type': 'text/plain',
        'Content-Length': '0',
        'cache-control': 'max-age=60',
        'set-cookie': ['a=1'],
      });
      res.end();
    });
    expect(got).toStrictEqual({ ...page, cookie: 'a=1' });
  });

  it.each([
    ['no headers', (res) => res.writeHead(500).end()],
    [
      'a status set on the answer',
      (res) => {
        res.statusCode = 500;
        res.end();
      },
    ],
    ['an empty text', (res) => res.writeHead(500).end('')],
    ['a callback alone', (res) => res.writeHead(500).end(() => {})],
  ])('puts the page on an empty 500 written with %s', async (_, answer) => {
    expect(await get(answer)).toStrictEqual({ ...page, cookie: null });
  });

  it('drops the body headers set on the answer before the empty 500', async () => {
    const got = await get((res) => {
      res.setHeader('Content-Length', '0');
      res.setHeader('content-encoding', 'gzip');
      res.setHeader('content-type', 'application/json');
      res.statusCode = 500;
      res.end();
    });
    expect(got).toStrictEqual({ ...page, cookie: null });
  });

  it.each([
    ['alone', (done) => [done]],
    ['after an empty text', (done) => ['', done]],
    ['after an empty text and its encoding', (done) => ['', 'utf8', done]],
  ])('runs the callback given to end %s', async (_, args) => {
    const done = vi.fn();
    const got = await get((res) => res.writeHead(500).end(...args(done)));
    expect(got.body).toBe('the page');
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  });

  it.each([
    [
      'a body given at the end',
      (res) => res.writeHead(500, { 'content-type': 'text/x' }).end('own'),
    ],
    [
      'a body written in parts',
      (res) => {
        res.writeHead(500, { 'content-type': 'text/x' });
        res.write('ow');
        res.write('n');
        res.end();
      },
    ],
  ])('leaves a 500 with %s', async (_, answer) => {
    expect(await get(answer)).toStrictEqual({
      status: 500,
      type: 'text/x',
      cache: null,
      cookie: null,
      kept: 'yes',
      body: 'own',
    });
  });

  it('leaves a 500 whose status was set on the answer and has a body', async () => {
    const got = await get((res) => {
      res.statusCode = 500;
      res.end('Internal Server Error');
    });
    expect([got.status, got.body]).toStrictEqual([
      500,
      'Internal Server Error',
    ]);
  });

  it.each([200, 404, 503])('leaves an empty %i', async (status) => {
    const got = await get((res) => res.writeHead(status).end());
    expect([got.status, got.body]).toStrictEqual([status, '']);
  });
});

describe('answerEmptyFailure with an answer that breaks off', () => {
  const HTML = { 'content-type': 'text/html; charset=utf-8' };

  /** Answers a request with `answer`, after the empty-failure wrappers are in place and with the spy on the answer's
   *  `destroy` installed before them, so the spy is the original that the wrappers pass to. Returns what the client gets
   *  (or 'cut' when the body does not end) and the spy. */
  async function cutOrEnd(answer) {
    let destroy: MockInstance | undefined;
    server = createServer((req, res) => {
      destroy = vi.spyOn(res, 'destroy');
      answerEmptyFailure(res, (error) =>
        failedPageHtml(ORIGINS, error === undefined ? '' : error.message),
      );
      answer(req, res);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const got = await fetch(`http://127.0.0.1:${server.address().port}/`).then(
      (response) =>
        response.text().then(
          (body) => ({ status: response.status, body }),
          () => 'cut',
        ),
      () => 'cut',
    );
    return { got, destroy };
  }

  it('ends the page with the reporting page, after the text Astro writes', async () => {
    // Astro's own writeResponse, which writes its text and destroys the answer with the error. A later Astro that
    // destroys without the error cuts the answer, and this fails.
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<p>part'));
      },
      async pull() {
        await new Promise((done) => setTimeout(done, 5));
        throw new Error('the component failed');
      },
    });
    const { got } = await cutOrEnd((_req, res) => {
      void writeResponse(new Response(body, { headers: HTML }), res);
    });
    expect(got).toStrictEqual({
      status: 200,
      body: `<p>partInternal server error${failedPageHtml(ORIGINS, 'the component failed')}`,
    });
  });

  it.each([
    [
      'a text answer that breaks off',
      { 'content-type': 'text/plain; charset=utf-8' },
      (error) => [error],
    ],
    ['an HTML answer destroyed with no error', HTML, () => []],
  ])(
    'passes the destroy of %s on to the original, which cuts the answer',
    async (_, headers, argsOf) => {
      const error = new Error('the component failed');
      const { got, destroy } = await cutOrEnd((_req, res) => {
        res.writeHead(200, headers);
        res.write('<p>part');
        res.destroy(...argsOf(error));
      });
      expect(got).toBe('cut');
      expect(destroy?.mock.calls).toStrictEqual([argsOf(error)]);
    },
  );

  it('passes the destroy of an answer whose head is not out yet on to the original', async () => {
    const error = new Error('the component failed');
    const { got, destroy } = await cutOrEnd((_req, res) => {
      res.destroy(error);
    });
    expect(got).toBe('cut');
    expect(destroy?.mock.calls).toStrictEqual([[error]]);
  });

  it('passes the destroy on to the original when the client has gone', async () => {
    const error = new Error('the component failed');
    let destroy: MockInstance | undefined;
    server = createServer((_req, res) => {
      destroy = vi.spyOn(res, 'destroy');
      answerEmptyFailure(res, () => 'the page');
      res.writeHead(200, HTML);
      res.write('<p>part');
      res.once('close', () => res.destroy(error));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const client = request(
      `http://127.0.0.1:${server.address().port}/`,
      (response) => {
        response.once('data', () => client.destroy());
      },
    );
    client.on('error', () => {});
    client.end();
    await vi.waitFor(() =>
      expect(destroy?.mock.calls).toStrictEqual([[error]]),
    );
  });

  it.each([
    ['a Content-Length', { ...HTML, 'content-length': '100' }],
    ['a Content-Encoding', { ...HTML, 'content-encoding': 'gzip' }],
  ])(
    'passes the destroy of an HTML answer with %s on to the original, which cuts the answer',
    async (_, headers) => {
      const error = new Error('the component failed');
      const { got, destroy } = await cutOrEnd((_req, res) => {
        res.writeHead(200, headers);
        res.write('<p>part');
        res.destroy(error);
      });
      expect(got).toBe('cut');
      expect(destroy?.mock.calls).toStrictEqual([[error]]);
    },
  );

  it('passes the destroy of an answer whose length is set on the answer itself to the original', async () => {
    const error = new Error('the component failed');
    const { got, destroy } = await cutOrEnd((_req, res) => {
      res.setHeader('content-length', '100');
      res.writeHead(200, HTML);
      res.write('<p>part');
      res.destroy(error);
    });
    expect(got).toBe('cut');
    expect(destroy?.mock.calls).toStrictEqual([[error]]);
  });

  it('ends an answer whose Content-Type is given with another case of its name', async () => {
    const error = new Error('the component failed');
    const { got } = await cutOrEnd((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.write('<p>part');
      res.destroy(error);
    });
    expect(got).toStrictEqual({
      status: 200,
      body: `<p>part${failedPageHtml(ORIGINS, 'the component failed')}`,
    });
  });

  it('ends an answer whose Content-Type is set on the answer itself', async () => {
    const error = new Error('the component failed');
    const { got } = await cutOrEnd((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.write('<p>part');
      res.destroy(error);
    });
    expect(got).toStrictEqual({
      status: 200,
      body: `<p>part${failedPageHtml(ORIGINS, 'the component failed')}`,
    });
  });

  it('passes the destroy of an error that is not an Error on to the original', async () => {
    const { got, destroy } = await cutOrEnd((_req, res) => {
      res.writeHead(200, HTML);
      res.write('<p>part');
      res.destroy('the component failed');
    });
    expect(got).toBe('cut');
    expect(destroy?.mock.calls).toStrictEqual([['the component failed']]);
  });

  it('passes the destroy of an answer that has ended on to the original', async () => {
    const error = new Error('the component failed');
    const { destroy } = await cutOrEnd((_req, res) => {
      res.writeHead(200, HTML);
      res.end('<p>whole');
      res.destroy(error);
    });
    expect(destroy?.mock.calls).toStrictEqual([[error]]);
  });

  it('passes the destroy of an answer that is already destroyed on to the original', async () => {
    const error = new Error('the component failed');
    const { destroy } = await cutOrEnd((_req, res) => {
      res.writeHead(200, HTML);
      res.write('<p>part');
      res.destroy();
      res.destroy(error);
    });
    expect(destroy?.mock.calls).toStrictEqual([[], [error]]);
  });
});
