// The cost of a site with many entries, for a range of sites. Not a gate: run it by hand.
// Copies sample-site to a folder under preview-render-server/.build, adds `--posts=N` generated posts (default 1000, the
// generator of sample-site/scripts), builds it and starts the preview node on the copy at the first free port from 4520.
// After warm-up it measures, over the same node:
//   - the render of one entry page, as an edit makes it (getStaticPaths runs on every render), without and with the probe,
//     which puts a marker on each value and is capped at 5,000 markers: the tokens, whether the cap was reached, and how
//     many entries have no marker;
//   - the render of the listing page /blog/page/2;
//   - the address book: the time until GET /__preview/addresses says `complete`, its addresses and its failed routes.
// In this process it also measures the editor's content tree and its search over the same N documents (cms-editor's
// model, pure), and the size of the documents file the build wrote. Prints a table; timings are medians of `--renders`
// renders, or one run where stated. The temporary folder is deleted at the end; sample-site is not touched.
//   node scripts/measure-range-site.mjs [--posts=N] [--renders=R]
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = path.join(ROOT, 'preview-render-server');
const SAMPLE_DIR = path.join(ROOT, 'sample-site');
const FIRST_PORT = 4520;
const DEFAULT_POSTS = 1000;
const DEFAULT_RENDERS = 20;
// The generator numbers its posts from 1, three digits wide: the middle one is read and searched for.
const MIDDLE = (posts) => String(Math.ceil(posts / 2)).padStart(3, '0');
const LISTING = '/blog/page/2';
const BOOK_TIMEOUT_MS = 600_000;
// The same build-time fields as preview-render-server/sites/sample-site.config.ts.
const BUILD_TIME_FIELDS = {
  'data:src/config/config.json': [
    'site.base_url',
    'site.base_path',
    'site.trailing_slash',
  ],
  'data:src/config/theme.json': ['*'],
};
// Astro sends `astro` commands to the background when it detects an AI agent; clear those markers (as the other measures do).
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];

function argsFromCommandLine(args) {
  const options = { posts: DEFAULT_POSTS, renders: DEFAULT_RENDERS };
  for (const arg of args) {
    const match = /^--(posts|renders)=(\d+)$/.exec(arg);
    if (!match || Number(match[2]) < 1) {
      console.error(
        `Unknown argument "${arg}". Usage: node scripts/measure-range-site.mjs [--posts=N] [--renders=R] (both >= 1).`,
      );
      process.exit(2);
    }
    options[match[1]] = Number(match[2]);
  }
  return options;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => resolve(true));
    });
  });
}

async function firstFreePortFrom(start) {
  for (let port = start; port < start + 200; port++) {
    if (await portIsFree(port)) return port;
  }
  throw new Error(`no free port from ${start}`);
}

async function waitForListening(port, server, output, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error(`server exited:\n${output()}`);
    const up = await new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`server did not listen within ${timeoutMs} ms:\n${output()}`);
}

/** One render of a page; `probe` true asks for the markers. Returns the render's own timings and its probe answer. */
async function renderOnce(baseUrl, pathname, probe = false) {
  const res = await fetch(
    `${baseUrl}/__preview/render?path=${encodeURIComponent(pathname)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        probe ? { documents: {}, media: {}, probe: true } : { documents: {} },
      ),
    },
  );
  if (res.status !== 200) throw new Error(`${pathname} answered ${res.status}`);
  const body = await res.json();
  const paths = Number(
    /paths;dur=([\d.]+)/.exec(res.headers.get('server-timing') ?? '')?.[1],
  );
  if (!Number.isFinite(paths))
    throw new Error(`${pathname} has no Server-Timing paths value`);
  return { render: body.renderMs, paths, probe: body.probe };
}

/** The probe's markers: all of them, those on the generated posts, whether the cap was reached, and how many posts have one. */
function markersOf(probe) {
  const tokens = Object.values(probe?.tokens ?? {});
  const onPosts = tokens.filter((token) =>
    token.document.startsWith('blog/generated/'),
  );
  return {
    tokens: tokens.length,
    onPosts: onPosts.length,
    postsWithMarker: new Set(onPosts.map((token) => token.document)).size,
    capped: probe?.capped === true,
  };
}

async function timeAddressBook(baseUrl) {
  const started = performance.now();
  const deadline = started + BOOK_TIMEOUT_MS;
  for (;;) {
    const res = await fetch(`${baseUrl}/__preview/addresses`);
    if (!res.ok) throw new Error(`GET addresses answered ${res.status}`);
    const book = await res.json();
    if (book.state === 'complete' || book.state === 'unavailable') {
      return {
        state: book.state,
        ms: performance.now() - started,
        addresses: book.addresses.length,
        routes: book.routes.length,
        failed: book.failed,
      };
    }
    if (performance.now() > deadline)
      return {
        state: book.state,
        ms: performance.now() - started,
        addresses: book.addresses.length,
        routes: book.routes.length,
        failed: book.failed,
      };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** The editor's content tree and its search over `count` documents of one collection, in this process. */
async function measureEditorTree(count, renders) {
  const { contentTreeOf } = await import(
    pathToFileURL(path.join(ROOT, 'cms-editor/src/model/content-tree.ts')).href
  );
  const documents = Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(3, '0');
    return {
      key: `blog/generated/post-${n}`,
      file: `src/content/blog/generated/post-${n}.md`,
      revision: '0123456789abcdef',
      format: 'md',
      editable: true,
      buildTime: false,
      title: `Generated post ${n}`,
    };
  });
  const lists = new Map([['blog', { kind: 'ready', documents }]]);
  const texts = { loading: 'Loading', empty: 'Empty' };
  const time = (query) => {
    const samples = [];
    for (let i = 0; i < renders; i++) {
      const started = performance.now();
      contentTreeOf(['blog'], lists, query, texts);
      samples.push(performance.now() - started);
    }
    return median(samples);
  };
  const first = contentTreeOf(['blog'], lists, '', texts);
  const found = contentTreeOf(['blog'], lists, `post-${MIDDLE(count)}`, texts);
  return {
    documentsShown: first.documents,
    matchesForQuery: found.documents,
    treeMs: time(''),
    searchMs: time(`post-${MIDDLE(count)}`),
  };
}

const options = argsFromCommandLine(process.argv.slice(2));
const { posts: POSTS, renders: RENDERS } = options;

// The copy and the build output sit in preview-render-server/.build (gitignored), not in /tmp: a bundle resolves
// packages from the workspace's node_modules, so a copy outside the repo would not find them. A junction at the work
// folder's root serves both (Node looks up parent folders; no admin rights needed on Windows).
const buildRoot = path.join(SERVER_DIR, '.build');
fs.mkdirSync(buildRoot, { recursive: true });
const workDir = fs.mkdtempSync(path.join(buildRoot, 'range-'));
const copyDir = path.join(workDir, 'sample-site');
const buildDir = path.join(workDir, 'build');
const modulesLink = path.join(workDir, 'node_modules');
const env = { ...process.env, PREVIEW_BUILD_DIR: buildDir };
for (const name of AGENT_VARS) delete env[name];

let server;
try {
  fs.cpSync(SAMPLE_DIR, copyDir, {
    recursive: true,
    filter: (src) =>
      !['node_modules', 'dist', '.astro'].includes(path.basename(src)),
  });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), modulesLink, 'junction');

  const configFile = path.join(workDir, 'site.config.mjs');
  fs.writeFileSync(
    configFile,
    `export default ${JSON.stringify({ root: copyDir, regions: {}, buildTimeFields: BUILD_TIME_FIELDS, port: FIRST_PORT })};\n`,
  );

  const generated = spawnSync(
    process.execPath,
    ['scripts/generate-posts.mjs', String(POSTS)],
    { cwd: copyDir, encoding: 'utf8', timeout: 120_000 },
  );
  if (generated.status !== 0)
    throw new Error(`generate-posts failed:\n${generated.stderr}`);

  const build = spawnSync(process.execPath, ['src/build.ts', configFile], {
    cwd: SERVER_DIR,
    env,
    encoding: 'utf8',
    timeout: 900_000,
  });
  if (build.status !== 0)
    throw new Error(`build failed:\n${build.stdout}\n${build.stderr}`);
  // The build writes to <build folder>/<the site folder's name>, so the copy's name is the output's.
  const documentsBytes = fs.statSync(
    path.join(buildDir, path.basename(copyDir), 'manifest', 'documents.json'),
  ).size;

  const port = await firstFreePortFrom(FIRST_PORT);
  let output = '';
  server = spawn(process.execPath, ['src/start.ts', configFile], {
    cwd: SERVER_DIR,
    env: {
      ...env,
      HOST: '127.0.0.1',
      PORT: String(port),
      PREVIEW_INSECURE: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'], // the node exits when its stdin closes: keep the pipe open
  });
  server.stdout.on('data', (chunk) => (output += chunk));
  server.stderr.on('data', (chunk) => (output += chunk));
  await waitForListening(port, server, () => output);

  const baseUrl = `http://127.0.0.1:${port}`;
  const warm = await fetch(`${baseUrl}/__preview/warm`, { method: 'POST' });
  if (!warm.ok) throw new Error(`warm-up answered ${warm.status}`);

  const entryPath = `/blog/generated/post-${MIDDLE(POSTS)}`;
  const entryPlain = [];
  const entryProbe = [];
  await renderOnce(baseUrl, entryPath); // first render is untimed (cold paths)
  for (let i = 0; i < RENDERS; i++)
    entryPlain.push(await renderOnce(baseUrl, entryPath));
  let probeAnswer;
  for (let i = 0; i < RENDERS; i++) {
    probeAnswer = await renderOnce(baseUrl, entryPath, true);
    entryProbe.push(probeAnswer);
  }
  const listing = [];
  await renderOnce(baseUrl, LISTING);
  for (let i = 0; i < RENDERS; i++)
    listing.push(await renderOnce(baseUrl, LISTING));

  const book = await timeAddressBook(baseUrl);
  const markers = markersOf(entryProbe.at(-1).probe);
  const tree = await measureEditorTree(POSTS, RENDERS);

  const rows = [
    [
      `entry page render (${entryPath})`,
      median(entryPlain.map((s) => s.render)),
      median(entryPlain.map((s) => s.paths)),
    ],
    [
      `entry page render, probe (markers)`,
      median(entryProbe.map((s) => s.render)),
      median(entryProbe.map((s) => s.paths)),
    ],
    [
      `listing render (${LISTING})`,
      median(listing.map((s) => s.render)),
      median(listing.map((s) => s.paths)),
    ],
  ];
  console.log(
    `${POSTS} generated posts (+ the sample's own), ${RENDERS} renders per row after warm-up, ${process.platform}`,
  );
  console.log(
    'measure'.padEnd(40),
    'render ms'.padStart(11),
    'paths ms'.padStart(10),
  );
  for (const [name, render, paths] of rows) {
    console.log(
      name.padEnd(40),
      render.toFixed(1).padStart(11),
      paths.toFixed(1).padStart(10),
    );
  }
  console.log('');
  console.log(
    `markers on the entry page: ${markers.tokens} in all, ${markers.onPosts} on the ${POSTS} generated posts (${markers.postsWithMarker} posts have one), capped: ${markers.capped}`,
  );
  console.log(
    `address book: state ${book.state} ${(book.ms / 1000).toFixed(1)} s after warm-up (the pool starts it after 5 s of quiet), ${book.addresses} addresses, ${book.routes} routes sampled, failed routes: ${book.failed.length === 0 ? 'none' : book.failed.join(', ')}`,
  );
  console.log(
    `editor content tree (one collection of ${POSTS} documents): ${tree.documentsShown} shown, tree ${tree.treeMs.toFixed(2)} ms; search for the middle post: ${tree.matchesForQuery} match, ${tree.searchMs.toFixed(2)} ms`,
  );
  console.log(
    `documents.json: ${(documentsBytes / 1024).toFixed(0)} KiB for ${POSTS} documents`,
  );
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  // Remove the junction alone first, so the recursive delete never follows it into the repo.
  // A Windows junction is removed with rmdir; a POSIX symlink to a folder needs unlink (rmdir fails with ENOTDIR).
  if (fs.existsSync(modulesLink)) {
    if (process.platform === 'win32') fs.rmdirSync(modulesLink);
    else fs.unlinkSync(modulesLink);
  }
  fs.rmSync(workDir, { recursive: true, force: true });
}
