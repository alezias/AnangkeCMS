// @ts-nocheck
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerEmptyFailure, failedPageHtml } from './failed-page.ts';

const ORIGINS = ['http://cms.localhost:4400', 'http://127.0.0.1:4400'];
let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise((done) => server.close(done));
  server = undefined;
});

/** What a request gets from `answer`, with the empty-500 answer in place. */
async function get(answer) {
  server = createServer((req, res) => {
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
