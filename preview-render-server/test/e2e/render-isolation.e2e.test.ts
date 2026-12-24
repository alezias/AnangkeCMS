// End-to-end: render isolation of the preview node. The real node, real child processes, the real builds of two
// fixture sites that keep state in module state (fixture A on the home page, fixture B on /archive only), and sample-site as the
// stateless control (the server of global-setup, which runs with the default `auto`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, inject, it } from 'vitest';
import {
  type IsolationNode,
  startIsolationNode,
} from '../support/isolation-node.ts';

const builds = inject('isolationBuilds');
const nodes: IsolationNode[] = [];
afterEach(async () => {
  for (const node of nodes.splice(0)) await node.stop();
});

async function start(
  fixture: 'isolation-a' | 'isolation-b',
  isolation: Parameters<typeof startIsolationNode>[2],
  outDir = fixture === 'isolation-a' ? builds.a : builds.b,
): Promise<IsolationNode> {
  const node = await startIsolationNode(fixture, outDir, isolation);
  nodes.push(node);
  return node;
}

interface Answer {
  status: number;
  mode: string | null;
  retryAfter: string | null;
  json: any;
}

async function render(
  base: string,
  page: string,
  documents: Record<string, unknown> = {},
): Promise<Answer> {
  const response = await fetch(
    `${base}/__preview/render?path=${encodeURIComponent(page)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents, media: {} }),
    },
  );
  const text = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return {
    status: response.status,
    mode: response.headers.get('x-avc-render-mode'),
    retryAfter: response.headers.get('retry-after'),
    json,
  };
}

/** The mode the node decided, read from warm answers: a warm answer carries the mode once the check has decided. */
async function decidedMode(base: string): Promise<string | null> {
  for (let attempt = 0; attempt < 120; attempt++) {
    const warm = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    const mode = warm.headers.get('x-avc-render-mode');
    if (mode !== null) return mode;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

/** Polls until `ready` holds, for up to 30 s. The node writes its timing lines to a pipe, which can trail its HTTP answers. */
async function until(ready: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Starts the two default spares of a fresh node by a warm call, and waits until both have written their warm-up line: a render
 *  after this takes a ready worker. */
async function warmSpares(node: IsolationNode): Promise<void> {
  const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
    method: 'POST',
  });
  expect(warm.status).toBe(204);
  await until(
    () =>
      node
        .output()
        .split('\n')
        .filter((line) => line.startsWith('[timing] warm ')).length >= 2,
    'the two spares to warm up',
  );
}

const POSTS = ['posts/one', 'posts/three', 'posts/two'];
// An overlay that edits one Markdown document: `data` is its front matter and `body` its text, as a draft holds them.
const EDITED_ONE = {
  'posts/one': {
    data: { title: 'Edited first post' },
    body: 'Body of one, edited.\n',
  },
};
// The titles the fixtures list with posts/one edited, sorted.
const EDITED_TITLES = ['Edited first post', 'Post three', 'Post two'];

/** The text of each `<li>` in a fixture's page, in order. */
function listedTitles(html: string): string[] {
  return [...html.matchAll(/<li>([^<]*)<\/li>/g)].map(
    (match) => match[1] ?? '',
  );
}

describe('fixture A: the home page keeps a collection in module state', () => {
  it('lists the same documents on three renders under fresh', async () => {
    const node = await start('isolation-a', 'fresh');
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await render(node.baseUrl, '/'));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    for (const a of answers) {
      for (const title of ['Post one', 'Post two', 'Post three']) {
        expect(a.json.html).toContain(title);
      }
    }
  }, 60_000);

  it('lists the same documents on three renders under auto, which finds the state at the warm-up and renders fresh', async () => {
    const node = await start('isolation-a', 'auto');
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    expect(warm.status).toBe(204);
    // Before the check decides, the warm answer carries no mode: the first render waits for the verdict.
    expect(warm.headers.get('x-avc-render-mode')).toBeNull();
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await render(node.baseUrl, '/'));
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    expect(node.output()).toContain(
      '/ read 0 documents after 3: the site keeps state between renders, so renders run in fresh workers',
    );
    expect(await decidedMode(node.baseUrl)).toBe('fresh');
  }, 90_000);

  it('shows an edited document on three renders under fresh', async () => {
    const node = await start('isolation-a', 'fresh');
    const answers = [];
    for (let i = 0; i < 3; i++)
      answers.push(await render(node.baseUrl, '/', EDITED_ONE));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    for (const a of answers) {
      expect(listedTitles(a.json.html).sort()).toEqual(EDITED_TITLES);
    }
  }, 60_000);

  it('shows an edited document on three renders under auto, which finds the state at the warm-up and renders fresh', async () => {
    const node = await start('isolation-a', 'auto');
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    expect(warm.status).toBe(204);
    const answers = [];
    for (let i = 0; i < 3; i++)
      answers.push(await render(node.baseUrl, '/', EDITED_ONE));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    for (const a of answers) {
      expect(listedTitles(a.json.html).sort()).toEqual(EDITED_TITLES);
    }
    expect(await decidedMode(node.baseUrl)).toBe('fresh');
  }, 90_000);

  it('would list the documents once and then none under shared: the state is real', async () => {
    const node = await start('isolation-a', 'shared');
    const counts = [];
    for (let i = 0; i < 3; i++) {
      const answer = await render(node.baseUrl, '/');
      counts.push(answer.json.documents.length);
      expect(answer.mode).toBe('shared');
    }
    expect(counts).toEqual([3, 0, 0]);
  }, 60_000);

  it('answers a warm call 204 under fresh with the mode, without warming the node’s own renderer', async () => {
    const node = await start('isolation-a', 'fresh');
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    expect(warm.status).toBe(204);
    expect(warm.headers.get('x-avc-render-mode')).toBe('fresh');
    // No shared child was started for it: with two spares the node has exactly its two warm children, or fewer while they load.
    expect(node.output()).not.toContain('did not warm up');
  }, 60_000);
});

describe('fixture B: only /archive keeps state', () => {
  it('shows an edited document on three renders of /archive under fresh', async () => {
    const node = await start('isolation-b', 'fresh');
    const answers = [];
    for (let i = 0; i < 3; i++)
      answers.push(await render(node.baseUrl, '/archive', EDITED_ONE));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    for (const a of answers) {
      expect(listedTitles(a.json.html).sort()).toEqual(EDITED_TITLES);
    }
  }, 60_000);

  it('shows an edited document on every render of /archive under auto: the shared render, then the fresh ones it switches to', async () => {
    const node = await start('isolation-b', 'auto');
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    expect(warm.status).toBe(204);
    const answers = [];
    for (let i = 0; i < 3; i++)
      answers.push(await render(node.baseUrl, '/archive', EDITED_ONE));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(answers.map((a) => a.mode)).toEqual(['shared', 'fresh', 'fresh']);
    expect(answers.map((a) => [...a.json.documents].sort())).toEqual([
      POSTS,
      POSTS,
      POSTS,
    ]);
    for (const a of answers) {
      expect(listedTitles(a.json.html).sort()).toEqual(EDITED_TITLES);
    }
    // The second render found no state in the shared worker and switched the site, so the verdict now reads fresh.
    expect(await decidedMode(node.baseUrl)).toBe('fresh');
  }, 90_000);

  it('is switched to fresh at run time under auto, and the request that found it is rendered again', async () => {
    const node = await start('isolation-b', 'auto');
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    // Before the check decides, the warm answer carries no mode. The home page reads the posts every time, so the check
    // leaves the site in shared, and the first render waits for that verdict.
    expect(warm.headers.get('x-avc-render-mode')).toBeNull();
    const first = await render(node.baseUrl, '/archive');
    expect(first.mode).toBe('shared');
    expect(first.json.documents).toHaveLength(3);
    expect(await decidedMode(node.baseUrl)).toBe('shared');
    // The second render of /archive reads none in the shared worker: the pool switches and renders it again in a fresh one.
    const second = await render(node.baseUrl, '/archive');
    expect(second.mode).toBe('fresh');
    expect([...second.json.documents].sort()).toEqual(POSTS);
    const third = await render(node.baseUrl, '/archive');
    expect(third.mode).toBe('fresh');
    expect(third.json.documents).toHaveLength(3);
    const home = await render(node.baseUrl, '/');
    expect(home.mode).toBe('fresh');
  }, 90_000);

  it('answers 500 for a page whose import throws and goes on serving', async () => {
    const node = await start('isolation-b', 'fresh');
    const broken = await render(node.baseUrl, '/broken');
    expect(broken.status).toBe(500);
    expect(broken.json).toContain('fixture import failure');
    const home = await render(node.baseUrl, '/');
    expect(home.status).toBe(200);
  }, 60_000);

  it('stops a render that hangs at the timeout and answers render-timeout', async () => {
    const node = await start('isolation-b', 'fresh');
    // The spares are warm, so the render takes a ready worker and has the 10 s render limit.
    await warmSpares(node);
    const started = Date.now();
    const hung = await render(node.baseUrl, '/hang');
    const took = Date.now() - started;
    expect(hung.status).toBe(504);
    expect(hung.json).toMatchObject({
      error: 'render-timeout',
      code: 'render-timeout',
    });
    expect(took).toBeGreaterThanOrEqual(10_000);
    expect(took).toBeLessThan(25_000);
    await until(
      () => node.output().includes(' state=ready limit=10000'),
      'the render line of the hung render',
    );
    // The node and the pool are fine: the next page renders.
    expect((await render(node.baseUrl, '/')).status).toBe(200);
  }, 60_000);

  it('gives a render that takes a worker not yet warm the 30 s step limit', async () => {
    // No warm call: the first render takes a spare that is still loading, and its first render pays the warm-up, so it has
    // the step limit (30 s) instead of the render limit (10 s).
    const node = await start('isolation-b', 'fresh');
    const started = Date.now();
    const hung = await render(node.baseUrl, '/hang');
    const took = Date.now() - started;
    expect(hung.status).toBe(504);
    expect(hung.json).toMatchObject({
      error: 'render-timeout',
      code: 'render-timeout',
    });
    expect(took).toBeGreaterThanOrEqual(30_000);
    expect(took).toBeLessThan(45_000);
    await until(
      () => node.output().includes(' state=loading limit=30000'),
      'the render line of the hung render',
    );
  }, 60_000);
});

describe('sample-site, the stateless control, under auto', () => {
  // Its own node on the sample build: the shared server renders drafts of other tests, and each path's first render there
  // sets the count the run-time check compares with.
  const sampleBuild = () => path.join(inject('buildDir'), 'sample-site');

  it('stays on shared', async () => {
    const node = await start('isolation-a', 'auto', sampleBuild());
    const base = node.baseUrl;
    const warm = await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(warm.status).toBe(204);
    // Before the check decides, the warm answer carries no mode.
    expect(warm.headers.get('x-avc-render-mode')).toBeNull();
    expect(await decidedMode(base)).toBe('shared');
    for (const page of ['/', '/blog/blog-1', '/landing/long', '/']) {
      const answer = await render(base, page);
      expect(answer.status).toBe(200);
      expect(answer.mode).toBe('shared');
    }
  }, 60_000);

  it('stays on shared when a draft hides a listed post, and the page reads fewer documents', async () => {
    const node = await start('isolation-a', 'auto', sampleBuild());
    const base = node.baseUrl;
    await fetch(`${base}/__preview/warm`, { method: 'POST' });
    expect(await decidedMode(base)).toBe('shared');
    const listed = await render(base, '/blog');
    expect(listed.mode).toBe('shared');
    // The only post of its author on the first page of the list: hidden, the author is read no more.
    const hidden = {
      'blog/blog-2': {
        data: {
          title: 'How to make toys from old Olarpaper',
          date: '2025-05-04T05:00:00Z',
          author: 'marco-rossi',
          draft: true,
        },
        body: 'Hidden.\n',
      },
    };
    const edited = await render(base, '/blog', hidden);
    expect(edited.status).toBe(200);
    expect(listed.json.documents).toContain('authors/marco-rossi');
    expect(edited.json.documents).not.toContain('authors/marco-rossi');
    expect(edited.json.documents.length).toBeLessThan(
      listed.json.documents.length,
    );
    expect(await decidedMode(base)).toBe('shared');
    const next = await render(base, '/blog', hidden);
    expect(next.mode).toBe('shared');
    expect(next.json.documents).toEqual(edited.json.documents);
    expect(node.output()).not.toContain('renders run in fresh workers');
  }, 60_000);

  it('carries the mode on the validate answer too', async () => {
    const node = await start('isolation-a', 'auto', sampleBuild());
    await fetch(`${node.baseUrl}/__preview/warm`, { method: 'POST' });
    // The validate answer carries the mode once the check has decided, and validate itself does not wait for it.
    expect(await decidedMode(node.baseUrl)).toBe('shared');
    const response = await fetch(`${node.baseUrl}/__preview/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"documents":{},"media":{}}',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-avc-render-mode')).toBe('shared');
  });
});

describe('newest render wins', () => {
  it('runs at most two renders for ten requests for one page in a burst', async () => {
    // No spares: each render starts a child, so the first one is still running when the others arrive.
    const node = await start('isolation-a', { mode: 'fresh', spares: 0 });
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => render(node.baseUrl, '/')),
    );
    const done = answers.filter((a) => a.status === 200);
    const superseded = answers.filter((a) => a.status === 409);
    expect(done.length).toBeLessThanOrEqual(2);
    expect(done.length).toBeGreaterThanOrEqual(1);
    expect(done.length + superseded.length).toBe(10);
    for (const a of superseded) {
      expect(a.json).toMatchObject({ error: 'superseded', code: 'superseded' });
    }
  }, 60_000);
});

describe('the editing session', () => {
  it('ends after the idle time with no call: the workers exit, and the next render still answers', async () => {
    const node = await start('isolation-a', {
      mode: 'fresh',
      spares: 2,
      idleMinutes: 0.05,
    });
    const warm = await fetch(`${node.baseUrl}/__preview/warm`, {
      method: 'POST',
    });
    expect(warm.status).toBe(204);
    expect(node.output()).not.toContain('the editing session ended');
    // 0.05 minutes are 3 s with no call.
    await new Promise((resolve) => setTimeout(resolve, 5000));
    expect(node.output()).toContain(
      '[preview] the editing session ended: the render workers exit',
    );
    expect(node.output()).not.toContain('ended on its own');
    const answer = await render(node.baseUrl, '/');
    expect(answer.status).toBe(200);
    expect(answer.mode).toBe('fresh');
  }, 60_000);
});

describe('a worker that fails to load', () => {
  /** A build whose entry loads in the node and throws in the render worker, as a site module that fails there would. */
  function brokenBuild(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avc-broken-build-'));
    fs.mkdirSync(path.join(dir, 'server'));
    fs.writeFileSync(
      path.join(dir, 'server/entry.mjs'),
      [
        "if (process.argv[1]?.endsWith('worker-core.ts')) throw new Error('worker import failed\\n    at the site');",
        "export const options = { mode: 'middleware' };",
        'export const handler = (req, res, next) => next();',
        '',
      ].join('\n'),
    );
    fs.mkdirSync(path.join(dir, 'client'));
    return dir;
  }

  it('reports render-worker-failed with the first error line and Retry-After, and does not start workers in a loop', async () => {
    const dir = brokenBuild();
    try {
      const node = await start('isolation-a', 'shared', dir);
      const first = await render(node.baseUrl, '/');
      expect(first.status).toBe(503);
      expect(first.json).toEqual({
        error: 'render-worker-failed',
        code: 'render-worker-failed',
        message: 'worker import failed',
      });
      expect(first.retryAfter).toBe('1');
      // Asked again inside the backoff, it answers at once and starts nothing.
      const again = await render(node.baseUrl, '/');
      expect(again.status).toBe(503);
      expect(again.json.message).toBe('worker import failed');
      await new Promise((resolve) => setTimeout(resolve, 600));
      const lines = () =>
        node
          .output()
          .split('\n')
          .filter((line) => line.includes('failed to load')).length;
      expect(lines()).toBe(1);
      // After the wait one more try is made, and the wait doubles.
      await new Promise((resolve) => setTimeout(resolve, 600));
      const retry = await render(node.baseUrl, '/');
      expect(retry.status).toBe(503);
      expect(retry.retryAfter).toBe('2');
      expect(lines()).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
