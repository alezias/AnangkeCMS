// The pool's background work: it runs in a worker of its own while the editing session is quiet, and gives way to
// every render.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deferred,
  type FakeWorker,
  Harness,
  jobFor,
  replyWith,
  type Script,
  settle,
} from '../../test/support/fake-pool-workers.ts';
import {
  type BackgroundWork,
  createRenderPool,
  type PoolOptions,
  type WorkerReply,
} from './pool.ts';

const QUIET = 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Work of `count` jobs, and what each was done with. */
function workOf(count: number) {
  const done: (WorkerReply | undefined)[] = [];
  const work: BackgroundWork = {
    next: () =>
      done.length < count ? jobFor(`/book-${done.length + 1}`) : undefined,
    done: (reply) => done.push(reply),
  };
  return { work, done };
}

function setup(
  script: Script = {},
  options: Partial<PoolOptions> = {},
  jobs = 2,
) {
  const harness = new Harness(script);
  const background: FakeWorker[] = [];
  const logs: string[] = [];
  const { work, done } = workOf(jobs);
  const pool = createRenderPool({
    mode: 'shared',
    createWorker: (low) => {
      const worker = harness.createWorker() as FakeWorker;
      if (low) background.push(worker);
      return worker;
    },
    background: work,
    quietMs: QUIET,
    log: (message) => logs.push(message),
    ...options,
  });
  return { pool, harness, background, done, logs };
}

async function pass(ms: number): Promise<void> {
  await settle();
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

const isBackground = (worker: FakeWorker, list: FakeWorker[]) =>
  list.includes(worker);
const pages = (worker: FakeWorker | undefined) =>
  worker?.rendered.map((job) => job.page);

describe('createRenderPool: background work', () => {
  it('runs every job in one worker of its own once the session is quiet, then ends it', async () => {
    const { pool, harness, background, done } = setup();
    await pool.render(jobFor('/'));
    await pass(QUIET - 1);
    expect(background).toHaveLength(0);

    await pass(1);
    expect(background).toHaveLength(1);
    expect(pages(background[0])).toStrictEqual(['/book-1', '/book-2']);
    expect(done).toStrictEqual([replyWith(1), replyWith(1)]);
    expect(background[0]!.terminations).toStrictEqual([true]);
    // The renders of the editor stay in the shared worker.
    expect(pages(harness.workers[0])).toStrictEqual(['/']);

    await pool.render(jobFor('/'));
    await pass(QUIET * 3);
    expect(background).toHaveLength(1);
  });

  it('starts no worker before an editing session', async () => {
    const { background } = setup();
    await pass(QUIET * 5);
    expect(background).toHaveLength(0);
  });

  it.each([0, 1] as const)(
    'runs its jobs with %i spares too: the caller gives work only when there is room',
    async (spares) => {
      const { pool, done } = setup({}, { spares });
      await pool.render(jobFor('/'));
      await pass(QUIET);
      expect(done).toHaveLength(2);
    },
  );

  it('waits while a render runs', async () => {
    const held = deferred<WorkerReply>();
    const { pool, background } = setup({
      render: (_worker, job) => (job.page === '/' ? held.promise : undefined),
    });
    const render = pool.render(jobFor('/'));
    await pass(QUIET * 3);
    expect(background).toHaveLength(0);
    held.resolve(replyWith(1));
    await render;
    await pass(QUIET);
    expect(background).toHaveLength(1);
  });

  it('ends a worker that is still loading when a render arrives, and asks for the job again', async () => {
    const loading = deferred<void>();
    let first: FakeWorker | undefined;
    const { pool, background, done, logs } = setup({
      load: (worker) => {
        if (worker.id !== 2) return undefined;
        first = worker;
        return loading.promise;
      },
    });
    await pool.render(jobFor('/'));
    await pass(QUIET);
    expect(first).toBe(background[0]);

    const answer = await pool.render(jobFor('/next'));
    expect(answer.status).toBe(200);
    expect(first!.terminations).toStrictEqual([true]);
    expect(done).toStrictEqual([]);

    // A child that is killed fails its load.
    loading.reject(new Error('The render worker exited'));
    await pass(QUIET);
    expect(background).toHaveLength(2);
    expect(pages(background[1])).toStrictEqual(['/book-1', '/book-2']);
    expect(logs).toStrictEqual([]);
  });

  it('lets a job that already renders finish, and starts no other until it is quiet again', async () => {
    const held = deferred<WorkerReply>();
    const { pool, background, done } = setup({
      render: (_worker, job) =>
        job.page === '/book-1' ? held.promise : undefined,
    });
    await pool.render(jobFor('/'));
    await pass(QUIET);
    await pool.render(jobFor('/next'));
    held.resolve(replyWith(2));
    await settle();
    expect(done).toStrictEqual([replyWith(2)]);
    expect(background[0]!.terminations).toStrictEqual([]);
    expect(pages(background[0])).toStrictEqual(['/book-1']);

    await pass(QUIET);
    expect(pages(background[0])).toStrictEqual(['/book-1', '/book-2']);
    expect(background).toHaveLength(1);
  });

  it('gives up a job its worker does not answer, and goes on in a new worker', async () => {
    const { pool, background, done, logs } = setup({
      render: (_worker, job) =>
        job.page === '/book-1' ? Promise.reject(new Error('gone')) : undefined,
    });
    await pool.render(jobFor('/'));
    await pass(QUIET);
    await pass(QUIET);
    expect(done).toStrictEqual([undefined, replyWith(1)]);
    expect(background).toHaveLength(2);
    expect(background[0]!.terminations).toStrictEqual([true]);
    expect(logs).toStrictEqual([
      '[preview] a background job of /book-1 did not answer: gone',
    ]);
  });

  it('stops after three jobs in a row with no answer, until the next session', async () => {
    const { pool, background, done, logs } = setup(
      {
        render: (_worker, job) =>
          ['/book-1', '/book-2', '/book-3'].includes(job.page)
            ? Promise.reject(new Error('gone'))
            : undefined,
      },
      { idleMs: QUIET * 20 },
      4,
    );
    await pool.render(jobFor('/'));
    await pass(QUIET * 5);
    expect(done).toStrictEqual([undefined, undefined, undefined]);
    expect(background).toHaveLength(3);
    expect(logs.at(-1)).toBe(
      '[preview] 3 background jobs in a row did not answer: no more run in this editing session',
    );
    await pool.render(jobFor('/'));
    await pass(QUIET * 3);
    expect(background).toHaveLength(3);

    await pass(QUIET * 20);
    await pool.render(jobFor('/'));
    await pass(QUIET);
    expect(done).toHaveLength(4);
  });

  it('counts only jobs in a row: an answer in between starts the count again', async () => {
    const { pool, done } = setup(
      {
        render: (_worker, job) =>
          job.page === '/book-3'
            ? undefined
            : job.page.startsWith('/book-')
              ? Promise.reject(new Error('gone'))
              : undefined,
      },
      {},
      5,
    );
    await pool.render(jobFor('/'));
    await pass(QUIET * 6);
    expect(done).toStrictEqual([
      undefined,
      undefined,
      replyWith(1),
      undefined,
      undefined,
    ]);
  });

  it('tries no other worker after one that does not load, and backs off no render', async () => {
    let background_: FakeWorker[] = [];
    const { pool, background, done } = setup({
      load: (worker) =>
        isBackground(worker, background_)
          ? Promise.reject(new Error('no memory'))
          : undefined,
    });
    background_ = background;
    await pool.render(jobFor('/'));
    await pass(QUIET);
    await pool.render(jobFor('/'));
    await pass(QUIET * 3);
    expect(background).toHaveLength(1);
    expect(done).toStrictEqual([]);
  });

  it('ends its worker with the session', async () => {
    const held = deferred<WorkerReply>();
    const { pool, background, done } = setup(
      {
        render: (_worker, job) =>
          job.page === '/book-1' ? held.promise : undefined,
      },
      { idleMs: QUIET * 2 },
    );
    await pool.render(jobFor('/'));
    await pass(QUIET);
    await pass(QUIET);
    expect(background[0]!.terminations).toStrictEqual([true]);
    held.reject(new Error('ended'));
    await pass(QUIET * 3);
    expect(done).toStrictEqual([]);
    expect(background).toHaveLength(1);
  });

  it('ends its worker on close', async () => {
    const held = deferred<WorkerReply>();
    const { pool, background } = setup({
      render: (_worker, job) =>
        job.page === '/book-1' ? held.promise : undefined,
    });
    await pool.render(jobFor('/'));
    await pass(QUIET);
    await pool.close();
    expect(background[0]!.terminations).toStrictEqual([true]);
  });
});

describe('createRenderPool: a background job that needs a worker of its own', () => {
  function alone(mode: 'shared' | 'fresh', count: number) {
    const done: unknown[] = [];
    const work: BackgroundWork = {
      next: () =>
        done.length < count
          ? { ...jobFor(`/book-${done.length + 1}`), alone: true }
          : undefined,
      done: (reply) => done.push(reply),
    };
    return setup({}, { mode, background: work });
  }

  it('runs each in a new one when the site may keep state', async () => {
    const { pool, background } = alone('fresh', 3);
    await pool.render(jobFor('/'));
    await pass(QUIET);
    expect(background.map(pages)).toStrictEqual([
      ['/book-1'],
      ['/book-2'],
      ['/book-3'],
    ]);
    expect(background[0]!.terminations).toStrictEqual([true]);
  });

  it('runs them in one when the site keeps no state', async () => {
    const { pool, background } = alone('shared', 3);
    await pool.render(jobFor('/'));
    await pass(QUIET);
    expect(background.map(pages)).toStrictEqual([
      ['/book-1', '/book-2', '/book-3'],
    ]);
  });
});
