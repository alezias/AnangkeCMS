// The stop and the log of a started server: run() with a real clone, accounts, saves and backup, over HTTP. Only the
// preview node is a stand-in, so a test can hold a save at the node's check of its values.
import { mkdir, writeFile } from 'node:fs/promises';
import {
  createServer,
  get as httpGet,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_BUNDLE } from '../test/helpers/bundle.ts';
import { git, makeTestRoot, removeTestRoot } from '../test/helpers/git.ts';
import { type GitHost, startGitHost } from '../test/helpers/git-http.ts';
import { fetchLocal } from '../test/helpers/local-fetch.ts';
import { saveRepoIn } from '../test/helpers/repo.ts';
import { directoryBundleSource } from './bundle/source.ts';
import type { CmsConfig } from './config/schema.ts';
import { logger } from './log.ts';
import type { Supervisor } from './preview/supervisor.ts';
import { type RunDeps, type Running, realDeps, run } from './run.ts';
import { startServer } from './server.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CMS = 'http://cms.localhost:4520';
const PREVIEW = 'http://preview.localhost:4520';
const SECRETS = {
  previewTokenSecret: '1f'.repeat(32),
  previewInternalSecret: '2e'.repeat(32),
};
const LOCAL_ENV = {};
const HOSTED_ENV = { CMS_PUBLIC_URL: CMS, PREVIEW_PUBLIC_URL: PREVIEW };

function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

let root: string;
const cleanups: (() => unknown)[] = [];

beforeEach(async () => {
  root = await makeTestRoot();
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
  await removeTestRoot(root);
});

/** A preview node that passes every check once `check` is open, and streams events on any GET. */
async function previewNode(check: Promise<void> = Promise.resolve()) {
  const asked = gate();
  const server: Server = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      if (req.url === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: one\n\n');
        return;
      }
      asked.open();
      void check.then(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"valid":true}');
      });
    },
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    port: (server.address() as AddressInfo).port,
    asked: asked.promise,
  };
}

interface Start {
  readonly config: CmsConfig;
  readonly env: Record<string, string>;
  readonly nodePort: number;
  readonly deps?: Partial<RunDeps>;
}

/** Starts the CMS on a free port. In hosted mode the clone and its data are under the test's folder. */
async function start({ config, env, nodePort, deps }: Start) {
  const supervisor: Supervisor = {
    start: () => Promise.resolve({ ok: true }),
    swap: () => Promise.resolve({ ok: true }),
    stop: vi.fn(() => Promise.resolve()),
    status: () => ({
      state: 'ready',
      port: nodePort,
      bundleId: null,
      launches: 1,
      failures: 0,
      error: null,
    }),
    pid: () => 1,
  };
  const running: Running = await run(
    [join(root, 'cms.config.ts'), '--bundle', 'unused'],
    env.CMS_PUBLIC_URL === undefined ? env : { ...env, DATA_DIR: root },
    {
      ...realDeps,
      loadConfig: () => Promise.resolve(config),
      checkDataDir: () => 'ok',
      openSiteUser: () => ({ user: undefined, refused: false }),
      loadSecrets: () => Promise.resolve(SECRETS),
      openEditorDist: () =>
        Promise.resolve({
          html: () => Promise.resolve(''),
          file: () => Promise.resolve(undefined),
        }),
      directoryBundleSource: () => directoryBundleSource(FIXTURE_BUNDLE),
      readRenderIsolation: () =>
        Promise.resolve({ mode: 'fresh', spares: 1, idleMinutes: 15 }),
      readReloadPages: () => Promise.resolve([]),
      createSupervisor: () => supervisor,
      previewNodePort: nodePort,
      startServer: (appDeps, _port, preview) =>
        startServer(appDeps, 0, preview),
      ...deps,
    },
  );
  cleanups.push(() => running.stop().catch(() => undefined));
  const port = (running.server.address() as AddressInfo).port;
  const host =
    env.CMS_PUBLIC_URL === undefined ? 'localhost' : new URL(CMS).host;
  const ask = (path: string, init: RequestInit = {}) =>
    fetchLocal(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: { host, ...(init.headers as Record<string, string>) },
    });
  return { running, supervisor, port, ask };
}

/** A save of the title of blog-1, on the revision the server shows now. */
async function saveTitle(
  ask: (path: string, init?: RequestInit) => Promise<Response>,
  title: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const shown = (await (
    await ask('/api/documents?key=blog%2Fblog-1', { headers })
  ).json()) as {
    revision: string;
    value: { data: Record<string, unknown>; body: string };
  };
  const { value, revision } = shown;
  return ask('/api/changes', {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      changes: [
        {
          document: 'blog/blog-1',
          baseRevision: revision,
          deleted: false,
          data: { ...value, data: { ...value.data, title } },
        },
      ],
    }),
  });
}

/** The config of a clone of a new remote, with the clone where a hosted start looks for it. */
async function siteIn() {
  await mkdir(join(root, 'made'));
  const { config } = await saveRepoIn(join(root, 'made'));
  const local = {
    cms: 'http://127.0.0.1:4520',
    preview: 'http://127.0.0.1:4521',
  };
  return { config, local: { ...config, origins: local } };
}

describe('the stop of a started server', () => {
  it('lets a save that runs end and be backed up, refuses the next one, and closes an event stream', async () => {
    const { config } = await siteIn();
    const check = gate();
    const node = await previewNode(check.promise);
    const { running, supervisor, port, ask } = await start({
      config: { ...config, origins: { cms: CMS, preview: PREVIEW } },
      env: HOSTED_ENV,
      nodePort: node.port,
    });

    // A page of the preview that listens for events.
    const streamed = gate();
    const streamEnded = gate();
    httpGet(
      {
        host: '127.0.0.1',
        port,
        path: '/events',
        headers: { host: new URL(PREVIEW).host },
        agent: false,
      },
      (res) => {
        res.once('data', () => streamed.open());
        res.on('error', () => undefined);
        res.once('close', () => streamEnded.open());
      },
    ).on('error', () => streamEnded.open());
    await streamed.promise;

    const saving = saveTitle(ask, 'Saved during the stop');
    await node.asked;
    const stopped = running.stop();
    await streamEnded.promise;

    const refused = await ask('/api/changes', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{"changes":[]}',
    });
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([
      503,
      '5',
    ]);
    expect(await refused.json()).toMatchObject({ error: 'busy' });
    for (const path of ['/api/publish', '/api/changes/undo', '/api/media'])
      expect((await ask(path, { method: 'POST' })).status).toBe(503);
    expect(supervisor.stop).not.toHaveBeenCalled();

    check.open();
    expect((await saving).status).toBe(200);
    await stopped;
    expect(supervisor.stop).toHaveBeenCalledTimes(1);
    expect(running.server.listening).toBe(false);
    expect(
      await git(config.remote, [
        'show',
        'refs/cms/demo/work:site/src/content/blog/blog-1.md',
      ]),
    ).toContain('Saved during the stop');
  });

  it('gives a slow read its whole answer before it ends', async () => {
    const { local } = await siteIn();
    const node = await previewNode();
    const held = gate();
    const reading = gate();
    const bundle = directoryBundleSource(FIXTURE_BUNDLE);
    let hold = false;
    const { running, ask } = await start({
      config: local,
      env: LOCAL_ENV,
      nodePort: node.port,
      deps: {
        directoryBundleSource: () => ({
          current: async () => {
            if (hold) {
              reading.open();
              await held.promise;
            }
            return bundle.current();
          },
        }),
      },
    });
    hold = true;
    const answer = ask('/api/documents?key=blog%2Fblog-1');
    await reading.promise;
    let ended = false;
    const stopped = running.stop().then(() => {
      ended = true;
    });
    // A whole round trip passes, and the stop still waits.
    expect((await ask('/api/changes', { method: 'PUT' })).status).toBe(503);
    expect(ended).toBe(false);
    held.open();
    const read = await answer;
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ key: 'blog/blog-1' });
    await stopped;
  });

  it('exits with a log line when a handler never ends', async () => {
    const { local } = await siteIn();
    const node = await previewNode();
    const reading = gate();
    const errors = vi
      .spyOn(logger, 'error')
      .mockImplementation(() => undefined);
    let hold = false;
    const bundle = directoryBundleSource(FIXTURE_BUNDLE);
    const { running, supervisor, ask } = await start({
      config: local,
      env: LOCAL_ENV,
      nodePort: node.port,
      deps: {
        stopLimitMs: 200,
        directoryBundleSource: () => ({
          current: () => {
            if (!hold) return bundle.current();
            reading.open();
            return new Promise(() => undefined);
          },
        }),
      },
    });
    hold = true;
    void ask('/api/documents?key=blog%2Fblog-1').catch(() => undefined);
    await reading.promise;
    await expect(running.stop()).rejects.toThrow(
      'The stop passed its limit of 200 ms',
    );
    expect(errors.mock.calls).toEqual([
      [
        'The stop passed its limit, so the server exits now',
        {
          limitMs: 200,
          waitingFor: 'requests',
          requests: [expect.stringMatching(/^GET \/api\/documents [\w-]{36}$/)],
        },
      ],
    ]);
    // The node is ended although the stop never reached its step.
    expect(supervisor.stop).toHaveBeenCalledTimes(1);
    running.server.closeAllConnections();
    running.server.close();
  });
});

describe('the log of a started server', () => {
  it('holds no document text, email, name or secret after a sign-in, a save and a failed push', async () => {
    const token = 'ghp_T0kenThatMustNotShow';
    const { config } = await siteIn();
    // The same site on a host that takes no push.
    await git(root, ['clone', '--bare', config.remote, join(root, 'site.git')]);
    const host: GitHost = await startGitHost(root, token, { readOnly: true });
    cleanups.push(() => host.stop());
    const node = await previewNode();
    const lines: string[] = [];
    for (const stream of [process.stdout, process.stderr])
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        lines.push(String(chunk));
        return true;
      });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation((...args) => {
        lines.push(args.join(' '));
      });
    await writeFile(join(root, 'cms.config.ts'), '');
    const { running, ask } = await start({
      config: {
        ...config,
        remote: host.url,
        origins: { cms: CMS, preview: PREVIEW },
      },
      env: { ...HOSTED_ENV, AUTH_MODE: 'link', GIT_TOKEN: token },
      nodePort: node.port,
    });

    const setupLine = lines.find((line) => line.includes('/setup#')) ?? '';
    const setupToken = /\/setup#([\w-]+)/.exec(setupLine)?.[1] ?? '';
    const signedIn = await ask('/setup/owner', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: setupToken,
        name: 'Olive Quillfeather',
        email: 'olive.quillfeather@example.org',
      }).toString(),
    });
    expect(signedIn.status).toBe(303);
    const cookie = signedIn.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
    const text = 'Zanzibar quarterly figures';
    const saved = await saveTitle(ask, text, { cookie });
    expect(saved.status).toBe(200);
    await vi.waitFor(
      () =>
        expect(lines.join('')).toContain(
          'The saved work could not be backed up to the remote',
        ),
      { timeout: 30_000, interval: 50 },
    );
    await running.stop();
    consoleError.mockRestore();

    const requests = lines
      .filter((line) => line.includes('"message":"Request"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const save = requests.find((line) => line.method === 'PUT');
    expect(save).toMatchObject({
      route: '/api/changes',
      status: 200,
      user: expect.any(String),
    });
    expect(requests.map((line) => line.route)).toContain('/setup/owner');
    // The one line that holds the link to the first account is how its owner gets it.
    const rest = lines.filter((line) => line !== setupLine).join('');
    const secrets = [
      text,
      'olive.quillfeather@example.org',
      'Quillfeather',
      token,
      Buffer.from(`x-access-token:${token}`).toString('base64'),
      SECRETS.previewTokenSecret,
      SECRETS.previewInternalSecret,
      setupToken,
      cookie.split('=')[1] ?? '',
    ];
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(8);
      expect(rest).not.toContain(secret);
    }
  });
});
