// The half of the image smoke test that runs inside the container, where the server listens: scripts/image-smoke.ts
// pipes this file to `node` there, with the step in SMOKE_STEP and the cookie of a session in SMOKE_COOKIE. It prints
// one JSON value.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { type IncomingHttpHeaders, request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 4400;
const CMS_HOST = `cms.localhost:${PORT}`;
const PREVIEW_HOST = `preview.localhost:${PORT}`;
const FRAME = 'a'.repeat(32);
// The slowest step is a build of the site on a slow machine.
const WAIT_MS = 300_000;
// Longer than two sync intervals of the test site.
const SETTLED_MS = 12_000;

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

interface Options {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string | Buffer;
}

interface Status {
  readonly bundle: {
    readonly bundleId: string;
    readonly siteCommit: string | null;
  } | null;
  readonly build: { readonly state: string; readonly error: string | null };
}

// node:http, because fetch does not let a caller set Host, and the Host says which half of the server answers.
function ask(
  host: string,
  path: string,
  options: Options = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port: PORT,
        path,
        method: options.method ?? 'GET',
        headers: { host, ...options.headers },
        agent: false,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
        );
      },
    );
    sent.on('error', reject);
    sent.end(options.body);
  });
}

async function until<T>(
  what: string,
  probe: () => Promise<T | undefined>,
): Promise<T> {
  const end = Date.now() + WAIT_MS;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const found = await probe();
      if (found !== undefined) return found;
    } catch (error) {
      last = error;
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}. ${String(last ?? '')}`);
}

// A request to the CMS, with the session of the test.
function askCms(path: string, options: Options = {}): Promise<Answer> {
  const cookie = process.env.SMOKE_COOKIE ?? '';
  return ask(CMS_HOST, path, {
    ...options,
    headers: { cookie, ...options.headers },
  });
}

// The status request also counts as activity, which keeps the sync with the remote running.
async function status(): Promise<Status> {
  const answer = await askCms('/api/status');
  if (answer.status !== 200) throw new Error(`/api/status: ${answer.status}`);
  return JSON.parse(answer.body) as Status;
}

// The builds have ended when none runs and the same bundle has served for a while: a sync that had yet to see a push
// would have asked for its build by then. A render during a later swap would answer 503.
function settled(): Promise<true> {
  let seen: string | undefined;
  let since = Date.now();
  return until('the builds to end', async () => {
    const { bundle, build } = await status();
    if (build.state !== 'idle' || bundle?.bundleId !== seen) {
      seen = bundle?.bundleId;
      since = Date.now();
    }
    return Date.now() - since >= SETTLED_MS ? true : undefined;
  });
}

// Opens the preview as the editor's frame does, and returns its cookie.
async function openPreview(): Promise<string> {
  const given = await askCms('/api/preview-url?path=%2F');
  const address = new URL((JSON.parse(given.body) as { url: string }).url);
  const opened = await ask(
    PREVIEW_HOST,
    `${address.pathname}${address.search}`,
  );
  const cookie = String(opened.headers['set-cookie']).split(';', 1)[0];
  if (opened.status !== 303 || cookie === undefined)
    throw new Error(`The preview did not open: ${opened.status} ${given.body}`);
  return cookie;
}

async function page(path: string): Promise<Answer> {
  const cookie = await openPreview();
  return ask(PREVIEW_HOST, path, { headers: { cookie } });
}

// Renders a page in the preview, as the editor does for a page with unsaved changes.
function renderWith(
  cookie: string,
  path: string,
  documents: Record<string, unknown> = {},
): Promise<Answer> {
  return ask(
    PREVIEW_HOST,
    `/__preview/render?path=${encodeURIComponent(path)}`,
    {
      method: 'POST',
      headers: {
        cookie,
        origin: `http://${PREVIEW_HOST}`,
        'content-type': 'application/json',
        'x-preview-frame': FRAME,
      },
      body: JSON.stringify({ documents, media: {} }),
    },
  );
}

const postJson = (path: string) =>
  askCms(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

// An image in the staging folder, with its line in media.json.
function upload(file: string): Promise<Answer> {
  return askCms('/api/media', {
    method: 'POST',
    headers: { 'content-type': 'image/png' },
    body: readFileSync(file),
  });
}

// Saves a new document.
function save(document: string, data: unknown): Promise<Answer> {
  const body = JSON.stringify({
    changes: [{ document, baseRevision: null, deleted: false, data }],
  });
  return askCms('/api/changes', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

// Renders a page over and over, as an editor who types does, until a new bundle has served for a while. It
// reports what each render answered, so the answers around a bundle swap can be read.
async function rendersAcrossSwap(path: string): Promise<unknown> {
  const cookie = await openPreview();
  const render = () => renderWith(cookie, path);
  const before = (await status()).bundle?.bundleId;
  const counts: Record<string, number> = {};
  const failures: Record<string, string> = {};
  let firstFailure: number | undefined;
  let lastFailure: number | undefined;
  let swappedAt: number | undefined;
  let last = 0;
  const start = Date.now();
  // Ten seconds of renders after the swap show that they work again.
  while (swappedAt === undefined || Date.now() - swappedAt < 10_000) {
    if (Date.now() - start > WAIT_MS) throw new Error('No new bundle came');
    let answer: Answer;
    try {
      answer = await render();
    } catch (error) {
      answer = { status: 0, headers: {}, body: String(error) };
    }
    last = answer.status;
    counts[answer.status] = (counts[answer.status] ?? 0) + 1;
    if (answer.status !== 200) {
      failures[answer.status] ??= answer.body.slice(0, 200);
      firstFailure ??= Date.now() - start;
      lastFailure = Date.now() - start;
    }
    const now = (await status()).bundle?.bundleId;
    if (swappedAt === undefined && now !== before) swappedAt = Date.now();
    await sleep(100);
  }
  return {
    counts,
    failures,
    failedForMs:
      firstFailure === undefined || lastFailure === undefined
        ? 0
        : lastFailure - firstFailure,
    last,
  };
}

interface Running {
  readonly command: string;
  readonly uid: number;
  /** The abilities it has, and the ones it could still get. */
  readonly effective: string | undefined;
  readonly bounding: string | undefined;
  /** Whether it leads a session of its own. */
  readonly ownSession: boolean;
}

// Every process of the container, and the owner of the server's state.
function users(): { processes: Running[]; dataOwner: number } {
  const processes: Running[] = [];
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const of = (name: string) =>
        new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1];
      processes.push({
        command: readFileSync(`/proc/${pid}/cmdline`, 'utf8')
          .replaceAll('\0', ' ')
          .trim(),
        uid: Number(of('Uid')),
        effective: of('CapEff'),
        bounding: of('CapBnd'),
        ownSession: stat.slice(stat.lastIndexOf(')') + 2).split(' ')[3] === pid,
      });
    } catch {
      // The process ended while it was read.
    }
  }
  return { processes, dataOwner: statSync('/app/data').uid };
}

// Makes the first account with the token of the link in the log, and returns the cookie of its session.
async function signIn(token: string): Promise<string> {
  const form = new URLSearchParams({
    token,
    name: 'Smoke Test',
    email: 'smoke@example.invalid',
  });
  const { status: code, headers } = await ask(CMS_HOST, '/setup/owner', {
    method: 'POST',
    headers: {
      origin: `http://${CMS_HOST}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  const cookie = headers['set-cookie']?.[0]?.split(';', 1)[0];
  if (code !== 303 || cookie === undefined)
    throw new Error(`The first account was not made: ${code}`);
  return cookie;
}

async function run(step: string, argument: string): Promise<unknown> {
  switch (step) {
    case 'ready':
      return until('/readyz', async () =>
        (await ask(`127.0.0.1:${PORT}`, '/readyz')).status === 200
          ? true
          : undefined,
      );
    case 'sign-in':
      return signIn(argument);
    case 'users':
      return users();
    case 'save':
      return save('authors/image-smoke', {
        name: 'Image Smoke',
        role: 'Tester',
        bio: 'Saved by the smoke test of the image.',
        avatar: '../../assets/authors/ana-torres.png',
      });
    case 'save-post':
      return save('posts/image-smoke', {
        title: 'Saved by the smoke test',
        cover: '../../assets/cover.png',
      });
    case 'draft':
      return renderWith(await openPreview(), '/', {
        'posts/hello': {
          title: argument,
          cover: '../../assets/cover.png',
        },
      });
    case 'site':
      return askCms('/api/site');
    case 'page':
      return page(argument);
    case 'render':
      return renderWith(await openPreview(), argument);
    case 'upload':
      return upload(argument);
    case 'publish':
      return postJson('/api/publish');
    case 'bundle': {
      const { bundle } = await status();
      return {
        bundleId: bundle?.bundleId ?? '',
        siteCommit: bundle?.siteCommit ?? null,
      };
    }
    case 'swapped':
      return until('a new bundle', async () => {
        const id = (await status()).bundle?.bundleId;
        return id === undefined || id === argument ? undefined : id;
      });
    case 'settled':
      return settled();
    case 'renders':
      return rendersAcrossSwap(argument);
    case 'build-failed':
      return until('a failed build', async () => {
        const { build } = await status();
        return build.state === 'failed' ? build : undefined;
      });
    default:
      throw new Error(`No step ${step}`);
  }
}

const result = await run(
  process.env.SMOKE_STEP ?? '',
  process.env.SMOKE_ARGUMENT ?? '',
);
process.stdout.write(`${JSON.stringify(result)}\n`);
