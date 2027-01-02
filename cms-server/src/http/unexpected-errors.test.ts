import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { HIDDEN } from '../diagnostics/remote.ts';
import type { DiagnosticsInput } from '../diagnostics/report.ts';
import { GitError } from '../git/exec.ts';
import { RepoError } from '../git/repo.ts';
import { logger } from '../log.ts';
import type { AppDeps } from './app.ts';
import { createRequests } from './requests.ts';
import type { SignInRouteDeps } from './sign-in-routes.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECRET = 'preview-secret-5f3a';
const FAILURE = `ENOENT /srv/site/notes.md with ${SECRET} at https://u:pw@host.test/r?token=abc123`;

function recordingLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** The app with a log, and one more route that throws `thrown`. */
function appThatThrows(thrown: unknown, more: Partial<AppDeps> = {}) {
  const log = recordingLog();
  const app = createTestApp({
    ...fakeAppDeps(),
    requestLog: log,
    diagnostics: { secrets: [SECRET] } as unknown as DiagnosticsInput,
    ...more,
  });
  app.get('/boom/:name', () => {
    throw thrown;
  });
  return { app, log };
}

/** The `error` field of the one error line. */
function loggedText(log: ReturnType<typeof recordingLog>): string {
  expect(log.error).toHaveBeenCalledTimes(1);
  return log.error.mock.calls[0]?.[1].error;
}

describe('an error no route gave a meaning', () => {
  it('answers internal_error with nothing of it, and logs it once, redacted, under the id of the request line', async () => {
    const console_ = vi.spyOn(console, 'error');
    const { app, log } = appThatThrows(new Error(FAILURE));
    const response = await app.request('/boom/somebody');

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('{"error":"internal_error"}');
    const text = loggedText(log);
    expect(text).toContain('ENOENT /srv/site/notes.md');
    expect(text).toContain('unexpected-errors.test.ts');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('abc123');
    expect(text).not.toContain('u:pw');
    expect(log.error).toHaveBeenCalledWith('Unexpected error', {
      requestId: expect.stringMatching(UUID),
      route: '/boom/:name',
      error: text,
    });
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]?.[1]).toMatchObject({
      status: 500,
      route: '/boom/:name',
      requestId: log.error.mock.calls[0]?.[1].requestId,
    });
    expect(console_).not.toHaveBeenCalled();
    console_.mockRestore();
  });

  it.each([
    ['a string', 'plain failure', 'Cause: plain failure'],
    ['a number', 7, 'Cause: 7'],
    ['null', null, 'Cause: null'],
    ['an object', { reason: 'odd' }, 'Cause: [Object]'],
    [
      'an object that names itself',
      { message: 'no grant', code: 'invalid_grant' },
      'Cause: [Object] message: no grant code: invalid_grant',
    ],
    ['nothing', undefined, 'not an Error'],
    ['an object with no prototype', Object.create(null), 'Cause: [Object]'],
  ])(
    'answers and logs %s that was thrown the same way',
    async (_, thrown, shown) => {
      const { app, log } = appThatThrows(thrown);
      const response = await app.request('/boom/x');

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'internal_error' });
      expect(loggedText(log)).toContain(shown);
      expect(log.info.mock.calls[0]?.[1]).toMatchObject({ status: 500 });
    },
  );

  it('logs the causes under an error, to a depth, and no other property of it', async () => {
    const looped = new Error('inner');
    looped.cause = looped;
    const thrown = Object.assign(new Error('outer', { cause: looped }), {
      headers: 'cookie=session-value',
    });
    const { app, log } = appThatThrows(thrown);
    await app.request('/boom/x');

    const text = loggedText(log);
    expect(text).toContain('outer');
    expect(text.match(/^Cause: Error: inner/gm)).toHaveLength(3);
    expect(text).not.toContain('session-value');
  });

  const held = { headers: { cookie: 'session-value' } };

  it.each([
    ['a thrown object', held],
    ['the cause of an Error', new Error('outer', { cause: held })],
    [
      'a cause further down',
      new Error('outer', {
        cause: new Error('middle', { cause: { body: held } }),
      }),
    ],
    ['the cause of an object', { cause: { cause: held } }],
  ])('prints no property of %s', async (_, thrown) => {
    const { app, log } = appThatThrows(thrown);
    await app.request('/boom/x');

    const text = loggedText(log);
    expect(text).toContain('[Object]');
    expect(text).not.toContain('session-value');
  });

  it('logs what it can of a value whose properties cannot be read', async () => {
    const broken = {
      get message(): string {
        throw new Error('no message');
      },
      get cause(): unknown {
        throw new Error('no cause');
      },
    };
    const { app, log } = appThatThrows(new Error('outer', { cause: broken }));
    const response = await app.request('/boom/x');

    expect(response.status).toBe(500);
    expect(loggedText(log)).toMatch(/^Error: outer[\s\S]*\nCause: \[Object\]$/);
  });

  // Redaction reads the whole text: a long one cut first could keep a part of a secret.
  it('removes a secret from the far end of a long thrown string', async () => {
    const { app, log } = appThatThrows(`${'x'.repeat(9_990)}${SECRET} tail`);
    await app.request('/boom/x');

    const text = loggedText(log);
    expect(text).not.toContain(SECRET.slice(0, 8));
    expect(text).toMatch(/x\*\*\* tail$/);
  });

  it('logs it with the default log when the app has no request log', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const app = createTestApp(fakeAppDeps());
    app.get('/boom', () => {
      throw new Error('boom');
    });
    expect((await app.request('/boom')).status).toBe(500);
    expect(error).toHaveBeenCalledWith('Unexpected error', {
      requestId: expect.stringMatching(UUID),
      route: '/boom',
      error: expect.stringContaining('Error: boom'),
    });
    error.mockRestore();
  });

  it("keeps the security headers of the editor's own app", async () => {
    const log = recordingLog();
    const deps = fakeAppDeps();
    const app = createTestApp({
      ...deps,
      requestLog: log,
      editor: {
        ...deps.editor,
        dist: {
          ...deps.editor.dist,
          html: () => Promise.reject(new Error('no build')),
        },
      },
    });
    const response = await app.request('/');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'internal_error' });
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
    expect(log.error.mock.calls[0]?.[1]).toMatchObject({ route: '/' });
  });

  it('answers the same for a sign-in form, with its headers', async () => {
    const log = recordingLog();
    const signIn = {
      store: {
        emergencyLinkOwner: () => {
          throw new Error('auth.db is gone');
        },
      },
      log,
      siteName: 'Test site',
    } as unknown as SignInRouteDeps;
    const app = createTestApp({ ...fakeAppDeps(), signIn, requestLog: log });
    const response = await app.request('/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'token=abc',
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'internal_error' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(loggedText(log)).toContain('auth.db is gone');
  });
});

describe('what git printed', () => {
  const TOKEN = 'made-up-token-0a1b2c3d';
  const REMOTE = `https://x-access-token:${TOKEN}@git.test/org/site.git`;
  const diagnostics = (remote: string) =>
    ({ remote, secrets: [] }) as unknown as DiagnosticsInput;
  const failed = (stderr: string) =>
    new GitError('failed', 'git fetch failed', {
      args: ['fetch', 'origin'],
      stderr,
    });

  async function lineFor(thrown: unknown, remote = REMOTE): Promise<string> {
    const { app, log } = appThatThrows(thrown, {
      diagnostics: diagnostics(remote),
    });
    await app.request('/boom/x');
    return loggedText(log);
  }

  it.each([
    ['a GitError', failed(`fatal: ${TOKEN} was refused`)],
    [
      'a RepoError',
      new RepoError('failed', 'clone failed', `fatal: ${TOKEN} was refused`),
    ],
    [
      'a GitError that is a cause',
      new Error('outer', { cause: failed(`fatal: ${TOKEN} was refused`) }),
    ],
  ])('is logged for %s, without the token of the remote', async (_, thrown) => {
    const text = await lineFor(thrown);

    expect(text).toContain('\nstderr: fatal: *** was refused');
    expect(text).not.toContain(TOKEN);
  });

  it('is cut to its end, after the token is removed', async () => {
    // A cut made first would fall inside the token and leave its end.
    const text = await lineFor(
      failed(`${'x'.repeat(500)}${TOKEN}${'y'.repeat(990)}`),
    );

    const printed = /\nstderr: ([^\n]*)/.exec(text)?.[1] ?? '';
    expect(printed).toBe(`${'x'.repeat(7)}***${'y'.repeat(990)}`);
  });

  it('is hidden when the form of the remote is not clear', async () => {
    const text = await lineFor(
      failed(`fatal: ${TOKEN} was refused`),
      `x-access-token:${TOKEN}`,
    );

    expect(text).toContain(`\nstderr: ${HIDDEN}`);
    expect(text).not.toContain(TOKEN);
    expect(text).toContain('Error: git fetch failed');
  });
});

describe('an error that has a meaning', () => {
  it('keeps the answer of an HTTPException, and logs no error', async () => {
    const { app, log } = appThatThrows(
      new HTTPException(418, { message: 'short and stout' }),
    );
    const response = await app.request('/boom/x');

    expect(response.status).toBe(418);
    expect(await response.text()).toBe('short and stout');
    expect(log.error).not.toHaveBeenCalled();
    expect(log.info.mock.calls[0]?.[1]).toMatchObject({ status: 418 });
  });

  it('keeps the own response of an HTTPException, with its headers', async () => {
    const own = new Hono().get('/', (c) =>
      c.text('later', 429, { 'retry-after': '7' }),
    );
    const { app } = appThatThrows(
      new HTTPException(429, { res: await own.request('/') }),
    );
    const response = await app.request('/boom/x');

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('7');
    expect(await response.text()).toBe('later');
  });

  const stoppingRequests = createRequests();
  void stoppingRequests.stop();

  it.each([
    ['a foreign Host', 421, 'misdirected', {}, { host: 'evil.test' }],
    [
      'a foreign Origin',
      403,
      'cross-origin',
      { method: 'POST' },
      { origin: 'http://evil.test' },
    ],
    ['a write during a stop', 503, 'busy', { method: 'POST' }, {}],
    ['a path no route has', 404, 'not_found', {}, {}],
    [
      'a body over the limit',
      413,
      'media-size',
      { method: 'POST' },
      { 'content-type': 'image/png', 'content-length': '999999999' },
    ],
  ])('keeps the answer to %s', async (name, status, error, init, headers) => {
    const { app, log } = appThatThrows(new Error('unused'), {
      requests: name === 'a write during a stop' ? stoppingRequests : undefined,
    });
    const path = name === 'a path no route has' ? '/nope' : '/api/media';
    const response = await app.request(path, { ...init, headers });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error });
    expect(log.error).not.toHaveBeenCalled();
  });
});
