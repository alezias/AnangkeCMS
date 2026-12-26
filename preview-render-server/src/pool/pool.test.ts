import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deferred,
  type FakeWorker,
  Harness,
  jobFor,
  replyWith,
  settle,
} from '../../test/support/fake-pool-workers.ts';
import { PoolError } from './errors.ts';
import {
  CHECK_JOB,
  createRenderPool,
  documentCount,
  type PoolOptions,
  type RenderPool,
  type WorkerReply,
} from './pool.ts';

const text = (value: unknown, status = 200): WorkerReply => ({
  status,
  headers: {},
  body: new TextEncoder().encode(
    typeof value === 'string' ? value : JSON.stringify(value),
  ),
});

function poolOf(
  harness: Harness,
  mode: PoolOptions['mode'],
  extra: Partial<PoolOptions> = {},
): RenderPool {
  return createRenderPool({
    mode,
    createWorker: harness.createWorker,
    log: () => undefined,
    ...extra,
  });
}

/** What the promise ended with, once it has: the value, or the PoolError's code. */
async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return error instanceof PoolError ? error.code : String(error);
  }
}

describe('documentCount', () => {
  it('counts the documents of a 200 answer', () => {
    expect(documentCount(replyWith(0))).toBe(0);
    expect(documentCount(replyWith(7))).toBe(7);
  });

  it.each([
    ['a 404', replyWith(3, 404)],
    ['a 422', replyWith(3, 422)],
    ['text that is not JSON', text('<html>')],
    ['JSON null', text('null')],
    ['a JSON array', text('[1,2]')],
    ['a body without documents', text({ html: 'x' })],
    ['documents that is not a list', text({ documents: 'abc' })],
    ['documents as an object', text({ documents: { length: 3 } })],
  ])('is undefined for %s', (_name, reply) => {
    expect(documentCount(reply)).toBeUndefined();
  });
});

describe('createRenderPool: modes', () => {
  it.each([
    ['fresh', 'fresh'],
    ['shared', 'shared'],
    ['auto', null],
  ] as const)(
    'configured %s starts as effective %s',
    (configured, effective) => {
      const pool = poolOf(new Harness(), configured);
      expect(pool.mode()).toEqual({ configured, effective, spares: 2 });
    },
  );
});

describe('createRenderPool: fresh', () => {
  it('renders each page in a worker of its own and ends it', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    const answers = [];
    for (const page of ['/a', '/b', '/c']) {
      answers.push(await pool.render(jobFor(page)));
      await settle();
    }
    expect(answers.map((a) => a.mode)).toEqual(['fresh', 'fresh', 'fresh']);
    const rendering = harness.workers.filter((w) => w.rendered.length > 0);
    expect(rendering.map((w) => w.rendered.map((j) => j.page))).toEqual([
      ['/a'],
      ['/b'],
      ['/c'],
    ]);
    // Each worker that rendered was ended: gracefully, as it answered.
    for (const worker of rendering)
      expect(worker.terminations).toEqual([false]);
  });

  it('answers with the reply of the worker', async () => {
    const harness = new Harness({
      render: () => Promise.resolve(text({ documents: [] }, 201)),
    });
    const pool = poolOf(harness, 'fresh');
    const answer = await pool.render(jobFor('/'));
    expect(answer.status).toBe(201);
    expect(new TextDecoder().decode(answer.body)).toBe('{"documents":[]}');
    expect(answer.mode).toBe('fresh');
  });

  it('keeps two spares: loaded and warmed one at a time', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(2);
    expect(harness.maxConcurrentSteps).toBe(1);
    expect(harness.events).toEqual([
      'w1 load start',
      'w1 load end',
      'w2 load start',
      'w2 load end',
      'w1 warm start',
      'w1 warm end',
      'w2 warm start',
      'w2 warm end',
    ]);
  });

  it('starts the spare of a render that finds none, and replaces the spare it takes', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.render(jobFor('/'));
    await settle();
    // One cold worker for the render, then two spares.
    expect(harness.workers.map((w) => w.rendered.length)).toEqual([1, 0, 0]);
    expect(harness.workers[0]?.terminations).toEqual([false]);
  });

  it('never waits for a warm-up: it takes a loaded worker and skips its warm-up', async () => {
    const warmGate = deferred<void>();
    const harness = new Harness({ warm: () => warmGate.promise });
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    // w1 is warming (held), w2 is loaded and waits for its turn.
    const answer = await pool.render(jobFor('/p'));
    expect(answer.status).toBe(200);
    // The worker taken is the one that was warming, not the loaded one.
    expect(harness.workers[0]?.rendered).toHaveLength(1);
    expect(harness.workers[1]?.rendered).toHaveLength(0);
    warmGate.resolve();
    await settle();
    // w2's warm-up never ran: it was only loaded when w1 held the lifecycle, and a worker taken is not warmed.
    expect(harness.maxConcurrentSteps).toBe(1);
  });

  it('prefers a ready spare to a warming one, and a warming one to a loaded one', async () => {
    const gates = [deferred<void>(), deferred<void>()];
    const harness = new Harness({
      warm: (w) => gates[w.id - 1]?.promise,
    });
    const pool = poolOf(harness, 'fresh', { spares: 3 });
    await pool.warm();
    await settle();
    gates[0]?.resolve(); // w1 is ready; w2 is warming; w3 is loaded
    await settle();
    await pool.render(jobFor('/one'));
    expect(harness.workers[0]?.rendered).toHaveLength(1);
    await pool.render(jobFor('/two'));
    expect(harness.workers[1]?.rendered).toHaveLength(1);
    expect(harness.workers[2]?.rendered).toHaveLength(0);
  });

  it('serializes every load, warm-up and exit through a burst of renders', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    const done = [];
    for (let i = 0; i < 6; i++) {
      done.push(pool.render(jobFor(`/page-${i}`)));
      await settle(2);
    }
    await Promise.all(done.map(outcome));
    await settle();
    expect(harness.maxConcurrentSteps).toBe(1);
  });

  it('puts the exit of a used worker before the warm-up of a spare that waits', async () => {
    const loadGate = deferred<void>();
    const harness = new Harness({
      load: (w) => (w.id === 3 ? loadGate.promise : undefined),
    });
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    // The render takes w1; w3 starts loading (held) to replace it.
    await pool.render(jobFor('/x'));
    await settle();
    harness.events.length = 0;
    loadGate.resolve();
    await settle();
    expect(harness.events).toEqual([
      'w3 load end',
      'w1 exit start',
      'w1 exit end',
      'w3 warm start',
      'w3 warm end',
    ]);
  });

  it('stops a worker that the render left in doubt, by force', async () => {
    const harness = new Harness({
      render: () =>
        Promise.reject(new Error('The render worker exited with code 3')),
    });
    const pool = poolOf(harness, 'fresh');
    await expect(pool.render(jobFor('/'))).rejects.toMatchObject({
      code: 'render-worker-failed',
      message: 'The render worker exited with code 3',
    });
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([true]);
  });

  it('removes a spare that ends on its own, and starts a new one at the next render', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    harness.workers[0]?.crash();
    harness.workers[1]?.crash();
    await settle();
    await pool.render(jobFor('/'));
    await settle();
    const rendering = harness.workers.filter((w) => w.rendered.length > 0);
    expect(rendering).toHaveLength(1);
    expect(rendering[0]?.id).toBe(3);
  });
});

describe('createRenderPool: one render per page, the newest waits', () => {
  it('replaces a waiting render with a newer one and answers the old one superseded', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = poolOf(harness, 'shared');
    const first = pool.render(jobFor('/p', '"first"'));
    await settle();
    const second = pool.render(jobFor('/p', '"second"'));
    const third = pool.render(jobFor('/p', '"third"'));
    await expect(second).rejects.toMatchObject({
      code: 'superseded',
      message: 'A newer render of /p replaced this one',
    });
    gate.resolve(replyWith(1));
    await first;
    await third;
    expect(harness.workers[0]?.rendered.map((j) => j.body)).toEqual([
      '"first"',
      '"third"',
    ]);
  });

  it('runs at most two renders for a burst of ten requests for one page', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = poolOf(harness, 'shared');
    const requests = Array.from({ length: 10 }, (_, i) =>
      outcome(pool.render(jobFor('/burst', `"${i}"`))),
    );
    await settle();
    gate.resolve(replyWith(1));
    const results = await Promise.all(requests);
    expect(results.filter((r) => r === 'ok')).toHaveLength(2);
    expect(results.filter((r) => r === 'superseded')).toHaveLength(8);
    expect(harness.workers[0]?.rendered.map((j) => j.body)).toEqual([
      '"0"',
      '"9"',
    ]);
  });

  it('keeps one waiting render per page, and runs the waiting ones in the order they came', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = poolOf(harness, 'shared');
    const running = pool.render(jobFor('/a'));
    await settle();
    const b = pool.render(jobFor('/b'));
    const c = pool.render(jobFor('/c'));
    const a2 = pool.render(jobFor('/a'));
    gate.resolve(replyWith(1));
    await Promise.all([running, b, c, a2]);
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual([
      '/a',
      '/b',
      '/c',
      '/a',
    ]);
  });

  it('runs a waiting render when the running one fails', async () => {
    const harness = new Harness({
      render: (w, _job, nth) =>
        w.id === 1 && nth === 1
          ? Promise.reject(new Error('worker died'))
          : undefined,
    });
    const pool = poolOf(harness, 'shared');
    const first = outcome(pool.render(jobFor('/p')));
    const second = outcome(pool.render(jobFor('/p')));
    expect(await first).toBe('render-worker-failed');
    expect(await second).toBe('ok');
  });
});

describe('createRenderPool: timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops a render that runs too long and answers render-timeout', async () => {
    const harness = new Harness({
      render: () => new Promise<never>(() => undefined),
    });
    // The render takes a spare that is still loading, so it has the step limit.
    const pool = poolOf(harness, 'fresh', { stepTimeoutMs: 10_000 });
    const answer = pool.render(jobFor('/slow'));
    const result = expect(answer).rejects.toMatchObject({
      code: 'render-timeout',
      message: 'The render of /slow took more than 10 s and was stopped',
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(harness.workers[0]?.terminations).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.workers[0]?.terminations).toEqual([true]);
  });

  it('does not time out a render that answers in time', async () => {
    const harness = new Harness({
      render: async () => {
        await new Promise((resolve) => setTimeout(resolve, 9_000));
        return replyWith(1);
      },
    });
    const pool = poolOf(harness, 'shared', { renderTimeoutMs: 10_000 });
    const answer = pool.render(jobFor('/slow'));
    await vi.advanceTimersByTimeAsync(9_000);
    expect((await answer).status).toBe(200);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(harness.workers[0]?.terminations).toEqual([]);
  });

  it('replaces a shared worker that timed out, at the next render', async () => {
    const harness: Harness = new Harness({
      render: (_w, _job, nth) =>
        nth === 1 && harness.workers.length === 1
          ? new Promise<never>(() => undefined)
          : undefined,
    });
    const pool = poolOf(harness, 'shared', { renderTimeoutMs: 1_000 });
    const slow = expect(pool.render(jobFor('/p'))).rejects.toMatchObject({
      code: 'render-timeout',
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await slow;
    const next = pool.render(jobFor('/p'));
    await vi.advanceTimersByTimeAsync(0);
    expect((await next).status).toBe(200);
    expect(harness.workers).toHaveLength(2);
    expect(harness.workers[0]?.terminations).toEqual([true]);
  });

  it('stops a worker whose load takes longer than the step limit', async () => {
    const harness = new Harness({
      load: () => new Promise<never>(() => undefined),
    });
    const pool = poolOf(harness, 'shared', { stepTimeoutMs: 5_000 });
    const answer = expect(pool.render(jobFor('/'))).rejects.toMatchObject({
      code: 'render-worker-failed',
      message: 'The worker did not load in time',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await answer;
    expect(harness.workers[0]?.terminations).toEqual([true]);
  });
});

describe('createRenderPool: the render limit by the worker state', () => {
  const MB = 1_048_576;

  beforeEach(() => {
    // Date is faked as well, so the milliseconds of a timing line are the fake clock's.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A render that answers after 15 s of the fake clock. */
  const slowReply = () =>
    new Promise<WorkerReply>((resolve) =>
      setTimeout(() => resolve(replyWith(1)), 15_000),
    );

  /** A pool that writes its timing lines into `lines`, and the render lines among them. */
  function timedPool(
    harness: Harness,
    mode: PoolOptions['mode'],
    lines: string[],
    extra: Partial<PoolOptions> = {},
  ): RenderPool {
    return poolOf(harness, mode, {
      now: Date.now,
      freeMemory: () => 300 * MB,
      timing: (line) => lines.push(line),
      ...extra,
    });
  }
  const renderLines = (lines: string[]) =>
    lines.filter((line) => line.includes(' render '));

  it('lets a fresh render on a warming worker run for 15 s, under the step limit of 30 s', async () => {
    const warmGate = deferred<void>();
    const harness = new Harness({
      warm: () => warmGate.promise,
      render: slowReply,
    });
    const lines: string[] = [];
    const pool = timedPool(harness, 'fresh', lines);
    await pool.warm();
    await settle();
    // w1 is warming (held) and w2 is loaded: the render takes the one that is warming.
    const answer = pool.render(jobFor('/heavy'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await answer).status).toBe(200);
    expect(renderLines(lines)).toEqual([
      '[timing] render 15000ms rss=100 free=300 mode=fresh state=warming limit=30000',
    ]);
    warmGate.resolve();
  });

  it('stops a fresh render on a ready worker at the render limit: 15 s is stopped at 10 s', async () => {
    const harness = new Harness({ render: slowReply });
    const lines: string[] = [];
    const pool = timedPool(harness, 'fresh', lines);
    await pool.warm();
    await settle();
    const answer = expect(pool.render(jobFor('/heavy'))).rejects.toMatchObject({
      code: 'render-timeout',
      message: 'The render of /heavy took more than 10 s and was stopped',
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(harness.workers[0]?.terminations).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await answer;
    expect(renderLines(lines)).toEqual([
      '[timing] render 10000ms rss=100 free=300 mode=fresh state=ready limit=10000',
    ]);
  });

  it('stops a shared render at the render limit: 15 s is stopped at 10 s', async () => {
    const harness = new Harness({ render: slowReply });
    const lines: string[] = [];
    const pool = timedPool(harness, 'shared', lines);
    const answer = expect(pool.render(jobFor('/heavy'))).rejects.toMatchObject({
      code: 'render-timeout',
      message: 'The render of /heavy took more than 10 s and was stopped',
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(harness.workers[0]?.terminations).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await answer;
    expect(renderLines(lines)).toEqual([
      '[timing] render 10000ms rss=100 free=300 mode=shared state=ready limit=10000',
    ]);
  });
});

describe('createRenderPool: a spare taken while it warms', () => {
  let clock = 0;
  beforeEach(() => {
    clock = 1_000_000;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const hang = (): Promise<never> => new Promise<never>(() => undefined);
  const BACKOFF_LINE =
    '[preview] 3 render workers in a row did not warm up in time: no spare is started for 60 s, and renders start a worker of their own';

  function slowPool(harness: Harness, logged: string[] = []): RenderPool {
    return poolOf(harness, 'fresh', {
      renderTimeoutMs: 10_000,
      stepTimeoutMs: 30_000,
      warmBackoffMs: 60_000,
      now: () => clock,
      log: (m) => logged.push(m),
    });
  }

  it('lets the render finish when the warm-up passes the step limit, and does not stop its worker', async () => {
    const harness = new Harness({
      warm: (w) => (w.id === 1 ? hang() : undefined),
      render: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(replyWith(1)), 25_000),
        ),
    });
    const logged: string[] = [];
    const pool = slowPool(harness, logged);
    await pool.warm();
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    // w1 is warming: the render takes it, and its warm-up passes the step limit 20 s later.
    const answer = pool.render(jobFor('/p'));
    await settle();
    expect(harness.workers[0]?.rendered).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20_000);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    // The warm step gave the lifecycle back: the next spare warms.
    expect(harness.events).toContain('w2 warm start');
    expect(logged).toEqual([
      '[preview] a render worker did not warm up: The worker did not warm up in time',
    ]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await answer).status).toBe(200);
    await settle();
    // Ended gracefully, once it answered.
    expect(harness.workers[0]?.terminations).toEqual([false]);
  });

  it('retires a spare whose warm-up times out before a render takes it', async () => {
    const harness = new Harness({ warm: hang });
    const pool = slowPool(harness);
    await pool.warm();
    await settle();
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([true]);
    expect(harness.workers[1]?.terminations).toEqual([]);
  });

  it('stops starting spares for a while after three warm-ups in a row time out, and says so once', async () => {
    const harness = new Harness({ warm: hang });
    const logged: string[] = [];
    const pool = slowPool(harness, logged);
    await pool.warm();
    await settle();
    // w1 and w2 time out and are retired.
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(harness.workers.map((w) => w.terminations)).toEqual([
      [true],
      [true],
    ]);
    expect(logged).not.toContain(BACKOFF_LINE);
    // The render starts a worker of its own (w3) and two spares (w4, w5); w4's warm-up is the third timeout.
    expect((await pool.render(jobFor('/a'))).status).toBe(200);
    await settle();
    expect(harness.workers).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(logged.filter((m) => m === BACKOFF_LINE)).toHaveLength(1);
    // w5 times out too and is retired: no spare is left, and none is started.
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(harness.workers[4]?.terminations).toEqual([true]);
    expect((await pool.render(jobFor('/b'))).status).toBe(200);
    await settle();
    expect(harness.workers).toHaveLength(6);
    expect(harness.workers[5]?.rendered).toHaveLength(1);
    clock += 59_999;
    expect((await pool.render(jobFor('/c'))).status).toBe(200);
    await settle();
    expect(harness.workers).toHaveLength(7);
    // The pause is over: the next render starts the spares again.
    clock += 1;
    expect((await pool.render(jobFor('/d'))).status).toBe(200);
    await settle();
    expect(harness.workers).toHaveLength(10);
    expect(logged.filter((m) => m === BACKOFF_LINE)).toHaveLength(1);
  });

  it('counts the timeouts again from zero after a warm-up succeeds', async () => {
    const harness = new Harness({
      warm: (w) => (w.id === 4 ? undefined : hang()),
    });
    const logged: string[] = [];
    const pool = slowPool(harness, logged);
    await pool.warm();
    await settle();
    // Two timeouts (w1, w2), then w4 warms up.
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    await pool.render(jobFor('/a'));
    await settle();
    // w5 times out (one in a row); a render takes the ready w4 and w6 replaces it, then times out (two in a row).
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    await pool.render(jobFor('/b'));
    await settle();
    expect(harness.workers[3]?.rendered).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(harness.workers[5]?.terminations).toEqual([true]);
    expect(logged).not.toContain(BACKOFF_LINE);
    // A spare is still started at the next render: the pool does not pause.
    await pool.render(jobFor('/c'));
    await settle();
    expect(harness.workers.length).toBeGreaterThan(7);
  });
  it('counts the timeouts again from zero after a warm-up fails', async () => {
    const harness = new Harness({
      warm: (w) =>
        w.id === 5 ? Promise.reject(new Error('no highlighter')) : hang(),
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'fresh', {
      spares: 1,
      renderTimeoutMs: 10_000,
      stepTimeoutMs: 30_000,
      warmBackoffMs: 60_000,
      now: () => clock,
      log: (m) => logged.push(m),
    });
    await pool.warm();
    await settle();
    // Each render starts a worker of its own and one spare: the spares w1, w3, w7 and w9 time out, w5 fails between them.
    for (const page of ['/a', '/b', '/c', '/d']) {
      await vi.advanceTimersByTimeAsync(30_000);
      await settle();
      await pool.render(jobFor(page));
      await settle();
    }
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(harness.workers).toHaveLength(9);
    expect(logged).not.toContain(BACKOFF_LINE);
    await pool.render(jobFor('/e'));
    await settle();
    expect(harness.workers).toHaveLength(11);
  });
});

describe('createRenderPool: a worker that fails to load', () => {
  let now = 0;
  beforeEach(() => {
    now = 1_000_000;
  });

  function failingPool(mode: PoolOptions['mode'], failures: number) {
    const harness = new Harness({
      load: (w) =>
        w.id <= failures
          ? Promise.reject(new Error("Cannot find module 'left-pad'\n    at x"))
          : undefined,
    });
    const logged: string[] = [];
    const pool = poolOf(harness, mode, {
      now: () => now,
      log: (m) => logged.push(m),
    });
    return { harness, pool, logged };
  }

  it('answers render-worker-failed with the first error line and a Retry-After of 1 s', async () => {
    const { pool, logged } = failingPool('shared', 99);
    const error = await pool.render(jobFor('/')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PoolError);
    expect(error).toMatchObject({
      code: 'render-worker-failed',
      message: "Cannot find module 'left-pad'",
      retryAfterSeconds: 1,
    });
    expect(logged).toEqual([
      "[preview] a render worker failed to load: Cannot find module 'left-pad'",
    ]);
  });

  it('answers at once while it backs off, without starting a worker', async () => {
    const { harness, pool } = failingPool('shared', 99);
    await outcome(pool.render(jobFor('/')));
    expect(harness.workers).toHaveLength(1);
    now += 400;
    const error = await pool.render(jobFor('/')).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'render-worker-failed',
      message: "Cannot find module 'left-pad'",
      retryAfterSeconds: 1,
    });
    now += 599;
    await outcome(pool.render(jobFor('/')));
    expect(harness.workers).toHaveLength(1);
  });

  it('renders on a healthy spare while another spare backs off', async () => {
    const harness = new Harness({
      load: (w) =>
        w.id === 2
          ? Promise.reject(new Error("Cannot find module 'left-pad'\n    at x"))
          : undefined,
    });
    const pool = poolOf(harness, 'fresh', { now: () => now });
    await pool.warm();
    await settle();
    // The backoff holds no render back while a usable spare exists.
    expect(await outcome(pool.render(jobFor('/')))).toBe('ok');
    expect(harness.workers[0]?.rendered).toHaveLength(1);
  });

  it('tries again after 1, 2, 4 s, up to 30 s, and does not try by itself', async () => {
    const { harness, pool } = failingPool('shared', 99);
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 8; attempt++) {
      const error = (await pool
        .render(jobFor('/'))
        .catch((e: unknown) => e)) as PoolError;
      waits.push(error.retryAfterSeconds ?? -1);
      expect(harness.workers).toHaveLength(attempt);
      now += (error.retryAfterSeconds ?? 0) * 1000;
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30, 30]);
    await settle();
    expect(harness.workers).toHaveLength(8); // nothing started on its own
  });

  it('forgets the failures once a worker loads', async () => {
    const { harness, pool } = failingPool('shared', 2);
    await outcome(pool.render(jobFor('/')));
    now += 1000;
    await outcome(pool.render(jobFor('/')));
    now += 2000;
    expect((await pool.render(jobFor('/'))).status).toBe(200);
    expect(harness.workers).toHaveLength(3);
    // The shared worker ends; the failure of the next load starts again at 1 s.
    harness.workers[2]?.crash();
    await settle();
    harness.script.load = () => Promise.reject(new Error('again'));
    const error = await pool.render(jobFor('/')).catch((e: unknown) => e);
    expect(error).toMatchObject({ message: 'again', retryAfterSeconds: 1 });
  });

  it('starts no spare while it backs off, under fresh', async () => {
    const { harness, pool } = failingPool('fresh', 99);
    // The first render starts the two spares and a worker of its own: three loads fail in a row (a 4 s wait).
    await outcome(pool.render(jobFor('/')));
    await settle();
    expect(harness.workers).toHaveLength(3);
    now += 3999;
    expect(await outcome(pool.render(jobFor('/')))).toBe(
      'render-worker-failed',
    );
    await settle();
    expect(harness.workers).toHaveLength(3);
    now += 1;
    await outcome(pool.render(jobFor('/')));
    await settle();
    expect(harness.workers.length).toBeGreaterThan(3);
  });

  it('answers a warm call with the failure under shared', async () => {
    const { pool } = failingPool('shared', 99);
    await expect(pool.warm()).rejects.toMatchObject({
      code: 'render-worker-failed',
    });
  });
});

describe('createRenderPool: shared', () => {
  it('renders every request in one worker, loaded and warm before the first render', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'shared');
    const answers = [];
    for (const page of ['/a', '/b', '/a']) {
      answers.push(await pool.render(jobFor(page)));
    }
    expect(answers.map((a) => a.mode)).toEqual(['shared', 'shared', 'shared']);
    expect(harness.workers).toHaveLength(1);
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual([
      '/a',
      '/b',
      '/a',
    ]);
    expect(harness.events.slice(0, 5)).toEqual([
      'w1 load start',
      'w1 load end',
      'w1 warm start',
      'w1 warm end',
      'w1 render /a',
    ]);
  });

  it('replaces the worker when it ends', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'shared');
    await pool.render(jobFor('/'));
    harness.workers[0]?.crash();
    await settle();
    await pool.render(jobFor('/'));
    expect(harness.workers).toHaveLength(2);
    expect(harness.workers[1]?.rendered).toHaveLength(1);
  });

  it('retires the worker when a render fails, and reports the failure', async () => {
    const harness: Harness = new Harness({
      render: (_w, _job, nth) =>
        harness.workers.length === 1 && nth === 1
          ? Promise.reject(new Error('The render worker exited with code 1'))
          : undefined,
    });
    const pool = poolOf(harness, 'shared');
    await expect(pool.render(jobFor('/'))).rejects.toMatchObject({
      code: 'render-worker-failed',
      message: 'The render worker exited with code 1',
    });
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([true]);
    await pool.render(jobFor('/'));
    expect(harness.workers).toHaveLength(2);
  });

  it('warms the shared worker on a warm call and answers when it is warm', async () => {
    const warmGate = deferred<void>();
    const harness = new Harness({ warm: () => warmGate.promise });
    const pool = poolOf(harness, 'shared');
    let warmed = false;
    const call = pool.warm().then(() => {
      warmed = true;
    });
    await settle();
    expect(warmed).toBe(false);
    warmGate.resolve();
    await call;
    expect(warmed).toBe(true);
    expect(harness.workers).toHaveLength(1);
  });

  it('still renders when the warm-up fails', async () => {
    const harness = new Harness({
      warm: () => Promise.reject(new Error('highlighter missing')),
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'shared', { log: (m) => logged.push(m) });
    expect((await pool.render(jobFor('/'))).status).toBe(200);
    expect(logged).toEqual([
      '[preview] a render worker did not warm up: highlighter missing',
    ]);
  });

  it('never compares documents under shared', async () => {
    const counts = [7, 0, 0];
    const harness = new Harness({
      render: (_w, _job, nth) =>
        Promise.resolve(replyWith(counts[nth - 1] ?? 0)),
    });
    const pool = poolOf(harness, 'shared');
    for (let i = 0; i < 3; i++) {
      expect((await pool.render(jobFor('/'))).mode).toBe('shared');
    }
    expect(harness.workers).toHaveLength(1);
    expect(pool.mode().effective).toBe('shared');
  });
});

describe('createRenderPool: renders beside the lifecycle', () => {
  it('lets a render run while a spare warms, and a warm-up in progress does not hold it', async () => {
    const warmGate = deferred<void>();
    const harness = new Harness({ warm: () => warmGate.promise });
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    const answer = await pool.render(jobFor('/p'));
    expect(answer.status).toBe(200);
    expect(harness.maxConcurrentAll).toBeGreaterThan(1);
    warmGate.resolve();
  });
});

describe('createRenderPool: stats', () => {
  it('counts a worker that ends on its own, and not one the pool stopped', async () => {
    const logged: string[] = [];
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh', { log: (m) => logged.push(m) });
    await pool.warm();
    await settle();
    expect(pool.stats()).toEqual({ crashes: 0 });
    await pool.render(jobFor('/x'));
    await settle();
    expect(pool.stats()).toEqual({ crashes: 0 });
    harness.workers.find((w) => w.rendered.length === 0)?.crash();
    await settle();
    expect(pool.stats()).toEqual({ crashes: 1 });
    expect(logged).toEqual([
      '[preview] a render worker ended on its own (reason unknown)',
    ]);
  });

  it('counts a shared worker that crashes, recovers with a new one, and does not count the end of the pool', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'shared');
    await pool.render(jobFor('/'));
    harness.workers[0]?.crash();
    await settle();
    expect(pool.stats()).toEqual({ crashes: 1 });
    expect((await pool.render(jobFor('/'))).status).toBe(200);
    await pool.close();
    await settle();
    expect(pool.stats()).toEqual({ crashes: 1 });
  });

  it('logs how the worker ended', async () => {
    const logged: string[] = [];
    const harness = new Harness();
    const pool = poolOf(harness, 'shared', { log: (m) => logged.push(m) });
    await pool.render(jobFor('/'));
    harness.workers[0]?.crash('3221225477');
    await settle();
    expect(logged).toEqual([
      '[preview] a render worker ended on its own (3221225477)',
    ]);
  });

  it('counts a cold worker that crashes', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh', { spares: 0 });
    await pool.render(jobFor('/'));
    await settle();
    expect(harness.workers).toHaveLength(1);
    expect(pool.stats()).toEqual({ crashes: 0 });
  });
});

describe('createRenderPool: no spares', () => {
  it('starts a worker for each render and keeps none waiting', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh', { spares: 0 });
    await pool.warm();
    await pool.render(jobFor('/a'));
    await pool.render(jobFor('/b'));
    await settle();
    expect(harness.workers.map((w) => w.rendered.length)).toEqual([1, 1]);
  });

  it('keeps one spare when asked for one', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh', { spares: 1 });
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(1);
  });
});

describe('createRenderPool: the editing session', () => {
  const IDLE = 1000;

  beforeEach(() => {
    // Only the timers: settle() waits on setImmediate.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const idlePool = (
    harness: Harness,
    mode: PoolOptions['mode'],
    extra: Partial<PoolOptions> = {},
  ) => poolOf(harness, mode, { idleMs: IDLE, ...extra });

  it.each(['fresh', 'shared', 'auto'] as const)(
    'keeps no worker before the first call, under %s',
    async (mode) => {
      const harness = new Harness();
      idlePool(harness, mode);
      await advance(5 * IDLE);
      await settle();
      expect(harness.workers).toEqual([]);
    },
  );

  it('ends the session after the idle time with no call, and the spares exit', async () => {
    const logged: string[] = [];
    const harness = new Harness();
    const pool = idlePool(harness, 'fresh', { log: (m) => logged.push(m) });
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(2);
    await advance(IDLE - 1);
    await settle();
    expect(harness.workers.map((w) => w.terminations)).toEqual([[], []]);
    await advance(1);
    await settle();
    // Gracefully, as a worker the pool asked to stop: not a crash.
    expect(harness.workers.map((w) => w.terminations)).toEqual([
      [false],
      [false],
    ]);
    expect(pool.stats()).toEqual({ crashes: 0 });
    expect(logged).toEqual([
      '[preview] the editing session ended: the render workers exit',
    ]);
  });

  it('starts the spares again when the editor warms after the session ended', async () => {
    const harness = new Harness();
    const pool = idlePool(harness, 'fresh');
    await pool.warm();
    await settle();
    await advance(IDLE);
    await settle();
    expect(harness.workers).toHaveLength(2);
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(4);
    // The new spares are loaded and warmed one at a time, and the old ones are gone.
    expect(harness.maxConcurrentSteps).toBe(1);
    expect(harness.workers.slice(2).map((w) => w.terminations)).toEqual([
      [],
      [],
    ]);
    expect(harness.events.filter((e) => e.endsWith('warm end')).length).toBe(4);
  });

  it('keeps the session while a shared warm-up runs past the idle time', async () => {
    const gate = deferred<void>();
    const harness = new Harness({ load: () => gate.promise });
    const pool = idlePool(harness, 'shared');
    const warming = pool.warm();
    await advance(3 * IDLE);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    gate.resolve();
    await warming;
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    // The idle time counts from the end of the warm-up.
    await advance(IDLE - 1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    await advance(1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([false]);
  });

  it('restarts the idle time at every render and every warm call', async () => {
    const harness = new Harness();
    const pool = idlePool(harness, 'fresh');
    await pool.warm();
    await settle();
    await advance(IDLE - 100);
    await pool.render(jobFor('/a'));
    await settle();
    await advance(IDLE - 100);
    await pool.warm();
    await advance(IDLE - 100);
    await settle();
    // Nearly three idle times since the first call, and the session lives: no spare was ended by the timer.
    const spareTerminations = harness.workers
      .filter((w) => w.rendered.length === 0)
      .map((w) => w.terminations);
    expect(spareTerminations.every((t) => t.length === 0)).toBe(true);
    await advance(100);
    await settle();
    expect(
      harness.workers
        .filter((w) => w.rendered.length === 0)
        .every((w) => w.terminations.length === 1),
    ).toBe(true);
  });

  it('keeps the session while a render still runs, and ends it one idle time after', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = idlePool(harness, 'shared', { renderTimeoutMs: 10 * IDLE });
    const request = pool.render(jobFor('/slow'));
    await advance(3 * IDLE);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    gate.resolve(replyWith(1));
    await request;
    await advance(IDLE - 1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    await advance(1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([false]);
  });

  it('ends the shared worker too, and the next render starts a new one', async () => {
    const harness = new Harness();
    const pool = idlePool(harness, 'shared');
    await pool.render(jobFor('/'));
    await advance(IDLE);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([false]);
    expect((await pool.render(jobFor('/'))).mode).toBe('shared');
    expect(harness.workers).toHaveLength(2);
    expect(harness.workers[1]?.rendered).toHaveLength(1);
    expect(pool.stats()).toEqual({ crashes: 0 });
  });

  it('renders on a worker after the idle time, and restarts the spares behind it', async () => {
    const harness = new Harness();
    const pool = idlePool(harness, 'fresh');
    await pool.warm();
    await settle();
    await advance(IDLE);
    await settle();
    expect((await pool.render(jobFor('/after-idle'))).status).toBe(200);
    await settle();
    // One worker rendered; the session began again, so two spares were started behind it.
    expect(harness.workers.filter((w) => w.rendered.length > 0)).toHaveLength(
      1,
    );
    expect(harness.workers.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps what auto decided: no new check after the session, and a fresh site gets its spares back', async () => {
    const harness = new Harness({
      render: (_w, job, nth) =>
        job.page === '/'
          ? Promise.resolve(replyWith(nth === 1 ? 7 : 0))
          : undefined,
    });
    const pool = idlePool(harness, 'auto');
    await pool.warm();
    await settle();
    expect(pool.mode().effective).toBe('fresh');
    await advance(IDLE);
    await settle();
    const before = harness.workers.length;
    await pool.warm();
    await settle();
    expect(pool.mode().effective).toBe('fresh');
    expect(harness.workers.slice(before)).toHaveLength(2);
    expect(
      harness.workers.slice(before).every((w) => w.rendered.length === 0),
    ).toBe(true);
  });

  it('keeps a shared site in shared after the session, and does not check again', async () => {
    const harness = new Harness({
      render: () => Promise.resolve(replyWith(3)),
    });
    const pool = idlePool(harness, 'auto');
    await pool.warm();
    await settle();
    expect(pool.mode().effective).toBe('shared');
    await advance(IDLE);
    await settle();
    await pool.warm();
    await settle();
    const homeRenders = harness.workers
      .flatMap((w) => w.rendered)
      .filter((j) => j.page === '/');
    expect(homeRenders).toHaveLength(2);
    expect(pool.mode().effective).toBe('shared');
  });

  it('does not end the session while auto has not decided', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = idlePool(harness, 'auto', { renderTimeoutMs: 100 * IDLE });
    void pool.warm();
    await advance(3 * IDLE);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    gate.resolve(replyWith(1));
    await settle();
    expect(pool.mode().effective).toBe('shared');
  });

  it('close stops the timer: nothing is logged or ended by it afterwards', async () => {
    const logged: string[] = [];
    const harness = new Harness();
    const pool = idlePool(harness, 'fresh', { log: (m) => logged.push(m) });
    await pool.warm();
    await settle();
    await pool.close();
    const terminations = harness.workers.map((w) => w.terminations.length);
    await advance(5 * IDLE);
    await settle();
    expect(logged).toEqual([]);
    expect(harness.workers.map((w) => w.terminations.length)).toEqual(
      terminations,
    );
  });

  it('lasts 15 minutes by default', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'shared');
    await pool.render(jobFor('/'));
    await advance(15 * 60_000 - 1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([]);
    await advance(1);
    await settle();
    expect(harness.workers[0]?.terminations).toEqual([false]);
  });
});

describe('createRenderPool: close, forced exits and the spare count', () => {
  it('does not start a child for a render that was queued when the pool closed', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = poolOf(harness, 'fresh', { spares: 0 });
    const running = outcome(pool.render(jobFor('/a')));
    await settle();
    const queued = pool.render(jobFor('/b')).catch((e: unknown) => e);
    const closing = pool.close();
    gate.resolve(replyWith(1));
    await running;
    await closing;
    expect(await queued).toMatchObject({
      code: 'render-worker-failed',
      message: 'The preview node is shutting down',
    });
    expect(harness.workers).toHaveLength(1);
  });

  it('does not start the shared worker for a render that was queued when the pool closed', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) => (nth === 1 ? gate.promise : undefined),
    });
    const pool = poolOf(harness, 'shared');
    const running = outcome(pool.render(jobFor('/a')));
    await settle();
    const queued = pool.render(jobFor('/b')).catch((e: unknown) => e);
    await pool.close();
    gate.resolve(replyWith(1));
    await running;
    expect(await queued).toMatchObject({
      message: 'The preview node is shutting down',
    });
    expect(harness.workers).toHaveLength(1);
  });

  it('kills a worker that timed out at once, without waiting behind a spare that is still loading', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const loadGate = deferred<void>();
      const harness = new Harness({
        load: (w) => (w.id === 2 ? loadGate.promise : undefined),
        render: () => new Promise<never>(() => undefined),
      });
      const pool = poolOf(harness, 'fresh', {
        spares: 1,
        renderTimeoutMs: 1000,
      });
      await pool.warm();
      await settle();
      const answer = expect(pool.render(jobFor('/slow'))).rejects.toMatchObject(
        {
          code: 'render-timeout',
        },
      );
      await settle();
      // w1 took the render and w2 is loading (held): the lifecycle is busy.
      await vi.advanceTimersByTimeAsync(1000);
      await answer;
      await settle();
      expect(harness.workers[0]?.terminations).toEqual([true]);
      loadGate.resolve();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([0, 1, 2])('reports the spare count it was given: %i', (spares) => {
    const pool = poolOf(new Harness(), 'fresh', { spares });
    expect(pool.mode().spares).toBe(spares);
  });

  it('keeps two spares by default', () => {
    expect(poolOf(new Harness(), 'auto').mode().spares).toBe(2);
  });
});

describe('createRenderPool: fresh warm call', () => {
  it('answers at once and starts the spares', async () => {
    const warmGate = deferred<void>();
    const harness = new Harness({ warm: () => warmGate.promise });
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(2);
    warmGate.resolve();
  });
});

describe('createRenderPool: auto', () => {
  /** A script that lists `counts[n]` documents for the n-th render of each page (counted per page, across workers). */
  function perPage(counts: Record<string, number[]>) {
    const seen = new Map<string, number>();
    return (_w: unknown, job: { page: string }) => {
      const n = seen.get(job.page) ?? 0;
      seen.set(job.page, n + 1);
      const list = counts[job.page] ?? [1];
      return Promise.resolve(
        replyWith(list[Math.min(n, list.length - 1)] ?? 0),
      );
    };
  }

  /** A site that keeps state: a worker lists `full` documents at its first render of a page, and none after. */
  const stateful = (full: number) => (w: FakeWorker, job: { page: string }) =>
    Promise.resolve(
      replyWith(
        w.rendered.filter((j) => j.page === job.page).length === 1 ? full : 0,
      ),
    );

  it('checks the home page twice in the shared worker, and stays shared when the documents stay', async () => {
    const harness = new Harness({ render: perPage({ '/': [5, 5] }) });
    const pool = poolOf(harness, 'auto');
    expect(pool.mode()).toEqual({
      configured: 'auto',
      effective: null,
      spares: 2,
    });
    const answer = await pool.render(jobFor('/blog'));
    expect(answer.mode).toBe('shared');
    expect(pool.mode()).toEqual({
      configured: 'auto',
      effective: 'shared',
      spares: 2,
    });
    expect(harness.workers).toHaveLength(1);
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual([
      '/',
      '/',
      '/blog',
    ]);
    expect(harness.workers[0]?.rendered[0]).toEqual(CHECK_JOB);
  });

  it('renders the check page it is given, twice in the shared worker, and no other page', async () => {
    const check = {
      ...CHECK_JOB,
      page: '/docs/',
      url: '/__preview/render?path=%2Fdocs%2F',
    };
    const harness = new Harness({ render: perPage({ '/docs/': [5, 5] }) });
    const pool = poolOf(harness, 'auto', { check });
    expect((await pool.render(jobFor('/blog'))).mode).toBe('shared');
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual([
      '/docs/',
      '/docs/',
      '/blog',
    ]);
    expect(harness.workers[0]?.rendered[0]).toEqual(check);
    expect(pool.mode().effective).toBe('shared');
  });

  it('says which page did not answer with a document list when the check page is not the root', async () => {
    const check = {
      ...CHECK_JOB,
      page: '/docs/',
      url: '/__preview/render?path=%2Fdocs%2F',
    };
    const harness = new Harness({
      render: (_w, job) =>
        Promise.resolve(
          job.page === '/docs/' ? replyWith(0, 404) : replyWith(2),
        ),
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { check, log: (m) => logged.push(m) });
    expect((await pool.render(jobFor('/about'))).mode).toBe('fresh');
    expect(logged).toContain(
      '[preview] the render isolation check did not finish, so this session renders in fresh workers: the page /docs/ answered 404 without a document list',
    );
  });

  it('switches to fresh when the second render of the home page reads fewer documents than a fresh worker', async () => {
    const harness = new Harness({ render: stateful(7) });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    const answer = await pool.render(jobFor('/blog'));
    expect(answer.mode).toBe('fresh');
    expect(pool.mode()).toEqual({
      configured: 'auto',
      effective: 'fresh',
      spares: 2,
    });
    // The shared worker rendered the check, the home page ran again in a worker of its own, and the request in another.
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual(['/', '/']);
    expect(harness.workers[1]?.rendered).toEqual([CHECK_JOB]);
    expect(harness.workers[0]?.terminations).toEqual([true]);
    const other = harness.workers.find((w) =>
      w.rendered.some((j) => j.page === '/blog'),
    );
    expect(other?.id).not.toBe(1);
    expect(logged).toEqual([
      '[preview] / read 0 documents after 7: the site keeps state between renders, so renders run in fresh workers',
    ]);
  });

  it('holds a render until the warm-up check has decided', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, _job, nth) =>
        nth === 1 ? gate.promise : Promise.resolve(replyWith(3)),
    });
    const pool = poolOf(harness, 'auto');
    const request = pool.render(jobFor('/blog'));
    await settle();
    expect(pool.mode().effective).toBeNull();
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual(['/']);
    gate.resolve(replyWith(3));
    await request;
    expect(pool.mode().effective).toBe('shared');
  });

  it('decides fresh when the home page has no document list, and says why', async () => {
    const harness = new Harness({
      render: (_w, job) =>
        Promise.resolve(job.page === '/' ? replyWith(0, 404) : replyWith(2)),
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    expect((await pool.render(jobFor('/about'))).mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    expect(logged).toContain(
      '[preview] the render isolation check did not finish, so this session renders in fresh workers: the page / answered 404 without a document list',
    );
  });

  it('decides fresh when the check itself fails, and the shared worker of the check is ended', async () => {
    const harness = new Harness({
      render: (_w, job, nth) =>
        job.page === '/' && nth === 1
          ? Promise.reject(new Error('died in the check'))
          : undefined,
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    const answer = await pool.render(jobFor('/about'));
    expect(answer.mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    expect(harness.workers[0]?.terminations).toEqual([true]);
    expect(logged).toContain(
      '[preview] the render isolation check did not finish, so this session renders in fresh workers: died in the check',
    );
  });

  it('warm resolves once the shared worker is warm, before the check decides', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, job, nth) =>
        job.page === '/' && nth === 1
          ? gate.promise
          : Promise.resolve(replyWith(3)),
    });
    const pool = poolOf(harness, 'auto');
    await pool.warm();
    expect(pool.mode().effective).toBeNull();
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual(['/']);
    gate.resolve(replyWith(3));
    await settle(20);
    expect(pool.mode().effective).toBe('shared');
  });

  it('close during the check ends the shared worker, and the check starts no spare', async () => {
    const gate = deferred<WorkerReply>();
    const harness = new Harness({
      render: (_w, job, nth) =>
        job.page === '/' && nth === 1 ? gate.promise : undefined,
    });
    const pool = poolOf(harness, 'auto');
    await pool.warm();
    await pool.close();
    gate.reject(new Error('the worker was killed'));
    await settle(20);
    expect(harness.workers).toHaveLength(1);
    expect(harness.workers[0]?.terminations.length).toBeGreaterThan(0);
    expect(harness.workers[0]?.terminations.every((t) => t)).toBe(true);
  });

  it('logs the page and the first line of a fresh render that did not answer', async () => {
    const logged: string[] = [];
    const harness = new Harness({
      render: (_w, job) =>
        job.page === '/page'
          ? Promise.reject(new Error('the site threw\n  at render'))
          : undefined,
    });
    const pool = poolOf(harness, 'fresh', {
      spares: 0,
      log: (m) => logged.push(m),
    });
    await expect(pool.render(jobFor('/page'))).rejects.toMatchObject({
      code: 'render-worker-failed',
    });
    expect(logged).toContain(
      '[preview] a fresh render of /page did not answer: the site threw',
    );
  });

  it('switches at run time when a fresh worker reads more than the shared one, and answers with the fresh render', async () => {
    const harness = new Harness({
      render: (w, job) => {
        const nth = w.rendered.filter((j) => j.page === '/blog/a').length;
        if (job.page !== '/blog/a') return Promise.resolve(replyWith(5));
        // The shared worker forgets the posts at its third render; a new worker reads them.
        return Promise.resolve(replyWith(w.id === 1 && nth === 3 ? 0 : 4));
      },
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    expect((await pool.render(jobFor('/blog/a'))).mode).toBe('shared');
    expect((await pool.render(jobFor('/blog/a'))).mode).toBe('shared');
    expect(pool.mode().effective).toBe('shared');
    const third = await pool.render(jobFor('/blog/a'));
    expect(third.mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    expect(documentCount(third)).toBe(4);
    expect(logged).toEqual([
      '[preview] /blog/a read 0 documents after 4: the site keeps state between renders, so renders run in fresh workers',
    ]);
    const shared = harness.workers[0];
    expect(shared?.rendered.filter((j) => j.page === '/blog/a')).toHaveLength(
      3,
    );
    expect(shared?.terminations).toEqual([true]);
    const fresh = harness.workers.filter((w) =>
      w.rendered.some((j) => j.page === '/blog/a' && w.id !== 1),
    );
    expect(fresh).toHaveLength(1);
    // Later renders go to fresh workers at once.
    expect((await pool.render(jobFor('/blog/b'))).mode).toBe('fresh');
    expect(shared?.rendered).toHaveLength(5);
  });

  it.each([
    ['the same number', 3, 3],
    ['fewer', 3, 2],
  ])(
    'stays shared when the fresh worker reads %s: the edit is the cause',
    async (_name, sharedCount, freshCount) => {
      const harness = new Harness({
        render: (w, job, nth) => {
          if (job.page === '/') return Promise.resolve(replyWith(1));
          if (w.id !== 1) return Promise.resolve(replyWith(freshCount));
          // w1: two renders of the check, then the page at 5 documents, then the edited page.
          return Promise.resolve(replyWith(nth === 3 ? 5 : sharedCount));
        },
      });
      const logged: string[] = [];
      const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
      await pool.render(jobFor('/blog'));
      const edited = await pool.render(jobFor('/blog', '"hidden"'));
      // The answer is the fresh worker's, of the same job.
      expect(edited.mode).toBe('fresh');
      expect(documentCount(edited)).toBe(freshCount);
      expect(harness.workers[1]?.rendered).toEqual([
        jobFor('/blog', '"hidden"'),
      ]);
      expect(harness.workers[1]?.terminations).toEqual([false]);
      expect(pool.mode().effective).toBe('shared');
      expect(harness.workers[0]?.terminations).toEqual([]);
      // The lower number is the page's count now: the next render is not checked again.
      const next = await pool.render(jobFor('/blog', '"hidden again"'));
      await settle();
      expect(next.mode).toBe('shared');
      // No third worker: no second check, and no spare.
      expect(harness.workers).toHaveLength(2);
      expect(logged).toEqual([]);
    },
  );

  it('finds state after a count that an edit lowered', async () => {
    // What the shared worker lists for /blog, in order. A fresh worker always reads what the drafts of the job leave.
    const counts = [5, 3, 3, 0];
    const harness = new Harness({
      render: (w, job) => {
        if (job.page === '/') return Promise.resolve(replyWith(1));
        if (w.id !== 1) return Promise.resolve(replyWith(3));
        return Promise.resolve(replyWith(counts.shift() ?? 0));
      },
    });
    const pool = poolOf(harness, 'auto');
    await pool.render(jobFor('/blog'));
    await pool.render(jobFor('/blog'));
    expect((await pool.render(jobFor('/blog'))).mode).toBe('shared');
    expect(pool.mode().effective).toBe('shared');
    const lost = await pool.render(jobFor('/blog'));
    expect(lost.mode).toBe('fresh');
    expect(documentCount(lost)).toBe(3);
    expect(pool.mode().effective).toBe('fresh');
  });

  it('finds state in a drop after an edit was undone and the count recovered', async () => {
    // What the shared worker lists for /blog, in order: all, hidden by an edit, undone, lost to state.
    const counts = [5, 0, 5, 0];
    // What a fresh worker lists for the same jobs: the edit, then the undone draft.
    const fresh = [0, 5];
    const harness = new Harness({
      render: (w, job) => {
        if (job.page === '/') return Promise.resolve(replyWith(1));
        const list = w.id === 1 ? counts : fresh;
        return Promise.resolve(replyWith(list.shift() ?? 0));
      },
    });
    const pool = poolOf(harness, 'auto');
    for (let i = 0; i < 3; i++) {
      await pool.render(jobFor('/blog'));
    }
    expect(pool.mode().effective).toBe('shared');
    const lost = await pool.render(jobFor('/blog'));
    expect(lost.mode).toBe('fresh');
    expect(documentCount(lost)).toBe(5);
    expect(pool.mode().effective).toBe('fresh');
  });

  /** The shared worker lists 5 documents for /blog and then 2; every other worker does `fresh`. */
  function suspicion(fresh: () => Promise<WorkerReply>) {
    return new Harness({
      render: (w, job) => {
        if (job.page === '/') return Promise.resolve(replyWith(1));
        if (w.id !== 1) return fresh();
        const nth = w.rendered.filter((j) => j.page === '/blog').length;
        return Promise.resolve(replyWith(nth === 1 ? 5 : 2));
      },
    });
  }

  it('switches to fresh when the fresh render fails, and answers with its error', async () => {
    const harness = suspicion(() => Promise.reject(new Error('it threw')));
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    await pool.render(jobFor('/blog'));
    await expect(pool.render(jobFor('/blog'))).rejects.toMatchObject({
      code: 'render-worker-failed',
      message: 'it threw',
    });
    expect(pool.mode().effective).toBe('fresh');
    expect(harness.workers[0]?.terminations).toEqual([true]);
    expect(logged).toContain(
      '[preview] /blog read 2 documents after 5 and a fresh render did not confirm it, so renders run in fresh workers',
    );
  });

  it('switches to fresh when the fresh render has no document list, and answers with it', async () => {
    const harness = suspicion(() => Promise.resolve(replyWith(2, 500)));
    const pool = poolOf(harness, 'auto');
    await pool.render(jobFor('/blog'));
    const answer = await pool.render(jobFor('/blog'));
    expect(answer.status).toBe(500);
    expect(answer.mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
  });

  it.each([
    ['fails', () => Promise.reject(new Error('it threw'))],
    ['has no document list', () => Promise.resolve(replyWith(2, 500))],
  ])(
    'checks again in the next session when the fresh render %s',
    async (_name, fresh) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const harness = suspicion(fresh);
        const pool = poolOf(harness, 'auto', { idleMs: 1000 });
        await pool.render(jobFor('/blog'));
        await outcome(pool.render(jobFor('/blog')));
        expect(pool.mode().effective).toBe('fresh');
        await vi.advanceTimersByTimeAsync(1000);
        await settle();
        expect(pool.mode().effective).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('keeps a newer request waiting while the fresh worker renders, and drops the one it replaces', async () => {
    const gate = deferred<WorkerReply>();
    const harness = suspicion(() => gate.promise);
    const pool = poolOf(harness, 'auto');
    await pool.render(jobFor('/blog'));
    const checked = pool.render(jobFor('/blog', '"1"'));
    await settle();
    const replaced = outcome(pool.render(jobFor('/blog', '"2"')));
    const newest = pool.render(jobFor('/blog', '"3"'));
    expect(await replaced).toBe('superseded');
    gate.resolve(replyWith(2));
    expect((await checked).mode).toBe('fresh');
    expect((await newest).mode).toBe('shared');
  });

  it.each([0, 1] as const)(
    'ends the shared worker before the fresh render when the memory cap leaves %i spares, and starts a new one after',
    async (spares) => {
      const harness = suspicion(() => Promise.resolve(replyWith(2)));
      const pool = poolOf(harness, 'auto', { spares });
      await pool.render(jobFor('/blog'));
      harness.events.length = 0;
      await pool.render(jobFor('/blog'));
      await settle();
      expect(harness.events.indexOf('w1 exit end')).toBeLessThan(
        harness.events.indexOf('w2 load start'),
      );
      expect(pool.mode().effective).toBe('shared');
      expect(harness.workers).toHaveLength(2);
      const next = await pool.render(jobFor('/blog'));
      expect(next.mode).toBe('shared');
      expect(harness.workers).toHaveLength(3);
      expect(harness.workers[2]?.rendered).toEqual([jobFor('/blog')]);
    },
  );

  it('does not start a shared worker by a warm call while a fresh render runs alone', async () => {
    const gate = deferred<WorkerReply>();
    const harness = suspicion(() => gate.promise);
    const pool = poolOf(harness, 'auto', { spares: 0 });
    await pool.render(jobFor('/blog'));
    const checked = pool.render(jobFor('/blog'));
    await settle();
    await pool.warm();
    expect(harness.workers).toHaveLength(2);
    gate.resolve(replyWith(2));
    await checked;
    await pool.warm();
    expect(harness.workers).toHaveLength(3);
  });

  it('fails the check, for this session only, when the fresh render of the home page fails', async () => {
    const harness = new Harness({
      render: (w, job, nth) => {
        if (w.id === 1) return Promise.resolve(replyWith(nth === 1 ? 7 : 0));
        return job.page === '/'
          ? Promise.reject(new Error('it threw'))
          : undefined;
      },
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', { log: (m) => logged.push(m) });
    expect((await pool.render(jobFor('/about'))).mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    expect(logged).toContain(
      '[preview] the render isolation check did not finish, so this session renders in fresh workers: it threw',
    );
  });

  it('does not switch when a later render reads the same number or more', async () => {
    const harness = new Harness({
      render: perPage({ '/': [3, 3], '/x': [2, 2, 5, 5] }),
    });
    const pool = poolOf(harness, 'auto');
    for (let i = 0; i < 4; i++) {
      expect((await pool.render(jobFor('/x'))).mode).toBe('shared');
    }
    expect(pool.mode().effective).toBe('shared');
  });

  it('does not compare a path that was not read as a 200 answer with documents', async () => {
    const harness = new Harness({
      render: perPage({ '/': [3, 3] }),
    });
    harness.script.render = (w, job, nth) => {
      if (job.page === '/err')
        return Promise.resolve(
          nth % 2 ? replyWith(9) : text('Page render failed', 500),
        );
      return perPage({ '/': [3, 3] })(w, job);
    };
    const pool = poolOf(harness, 'auto');
    await pool.render(jobFor('/err'));
    const second = await pool.render(jobFor('/err'));
    expect(second.status).toBe(500);
    expect(pool.mode().effective).toBe('shared');
  });

  it('a warm call starts the check and answers when the shared worker is warm', async () => {
    const harness = new Harness({ render: perPage({ '/': [1, 1] }) });
    const pool = poolOf(harness, 'auto');
    await pool.warm();
    await settle();
    expect(harness.workers).toHaveLength(1);
    expect(harness.workers[0]?.rendered.map((j) => j.page)).toEqual(['/', '/']);
    expect(pool.mode().effective).toBe('shared');
  });

  it('a warm call after the switch starts the spares and answers at once', async () => {
    const harness = new Harness({ render: stateful(7) });
    const pool = poolOf(harness, 'auto');
    await pool.warm();
    await settle(20);
    expect(pool.mode().effective).toBe('fresh');
    await pool.warm();
    await settle();
    const spares = harness.workers.filter((w) => w.rendered.length === 0);
    expect(spares.length).toBeGreaterThanOrEqual(2);
  });
});

describe('createRenderPool: the check of auto, against the limits', () => {
  const IDLE = 1000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('allows a home render of 15 s: the check has the step limit, not the 10 s render limit', async () => {
    const slow = () =>
      new Promise<WorkerReply>((resolve) =>
        setTimeout(() => resolve(replyWith(3)), 15_000),
      );
    const harness = new Harness({
      render: (_w, job) => (job.page === '/' ? slow() : undefined),
    });
    const pool = poolOf(harness, 'auto');
    const answer = pool.render(jobFor('/blog'));
    await advance(15_000);
    await settle();
    await advance(15_000);
    await settle();
    expect((await answer).mode).toBe('shared');
    expect(pool.mode().effective).toBe('shared');
    expect(harness.workers[0]?.terminations).toEqual([]);
  });

  it('decides fresh when the check times out, and the next session checks again', async () => {
    let homeHangs = true;
    const harness = new Harness({
      render: (_w, job) => {
        if (job.page !== '/') return undefined;
        return homeHangs
          ? new Promise<never>(() => undefined)
          : Promise.resolve(replyWith(3));
      },
    });
    const logged: string[] = [];
    const pool = poolOf(harness, 'auto', {
      stepTimeoutMs: 1000,
      idleMs: IDLE,
      log: (m) => logged.push(m),
    });
    const first = pool.render(jobFor('/about'));
    await advance(1000);
    await settle();
    expect((await first).mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    expect(logged).toContain(
      '[preview] the render isolation check did not finish, so this session renders in fresh workers: The render of / took more than 1 s and was stopped',
    );
    // The check's shared worker is ended, and the spares of the session start.
    expect(harness.workers[0]?.terminations).toEqual([true]);
    expect(harness.workers.length).toBeGreaterThanOrEqual(3);
    expect((await pool.render(jobFor('/about'))).mode).toBe('fresh');

    // The session ends: the failed verdict is cleared.
    await advance(IDLE);
    await settle();
    expect(pool.mode().effective).toBeNull();

    homeHangs = false;
    const next = pool.render(jobFor('/blog'));
    await settle();
    expect((await next).mode).toBe('shared');
    expect(pool.mode().effective).toBe('shared');
    const homeRenders = harness.workers
      .flatMap((w) => w.rendered)
      .filter((j) => j.page === '/');
    expect(homeRenders).toHaveLength(3);
  });

  it('a failed check leaves no baseline: a lower, stable count in the next session decides shared', async () => {
    // The home renders, counted across workers: the first reads 3, the second hangs, the next session reads 2 twice.
    let home = 0;
    const harness = new Harness({
      render: (_w, job) => {
        if (job.page !== '/') return undefined;
        home += 1;
        if (home === 1) return Promise.resolve(replyWith(3));
        if (home === 2) return new Promise<never>(() => undefined);
        return Promise.resolve(replyWith(2));
      },
    });
    const pool = poolOf(harness, 'auto', { stepTimeoutMs: 1000, idleMs: IDLE });
    const first = pool.render(jobFor('/about'));
    await advance(1000);
    await settle();
    expect((await first).mode).toBe('fresh');
    expect(pool.mode().effective).toBe('fresh');
    await advance(IDLE);
    await settle();
    expect(pool.mode().effective).toBeNull();

    const next = pool.render(jobFor('/blog'));
    await settle();
    expect((await next).mode).toBe('shared');
    expect(pool.mode().effective).toBe('shared');
    expect(home).toBe(4);
  });

  it('keeps a verdict of shared after the session: only a failed check is checked again', async () => {
    const harness = new Harness({
      render: (_w, job) =>
        job.page === '/' ? Promise.resolve(replyWith(3)) : undefined,
    });
    const pool = poolOf(harness, 'auto', { idleMs: IDLE });
    await pool.render(jobFor('/blog'));
    await advance(IDLE);
    await settle();
    expect(pool.mode().effective).toBe('shared');
  });
});

describe('createRenderPool: timing lines', () => {
  const MB = 1_048_576;

  /** A pool that writes its timing lines into `lines`. The clock reads 0 unless the test gives one, and the free memory is 300 MB. */
  function timed(
    harness: Harness,
    mode: PoolOptions['mode'],
    extra: Partial<PoolOptions> = {},
  ): { pool: RenderPool; lines: string[] } {
    const lines: string[] = [];
    const pool = poolOf(harness, mode, {
      now: () => 0,
      freeMemory: () => 300 * MB,
      timing: (line) => lines.push(line),
      ...extra,
    });
    return { pool, lines };
  }

  it('writes the load line of a cold worker, then its render line with state cold', async () => {
    const { pool, lines } = timed(new Harness(), 'fresh', { spares: 0 });
    await pool.render(jobFor('/a'));
    expect(lines).toEqual([
      '[timing] load 0ms rss=100 free=300 mode=fresh importMs=40',
      '[timing] render 0ms rss=100 free=300 mode=fresh state=cold limit=30000',
    ]);
  });

  it('writes load, warm and render lines for the shared worker, the render as ready', async () => {
    const { pool, lines } = timed(new Harness(), 'shared');
    await pool.render(jobFor('/a'));
    expect(lines).toEqual([
      '[timing] load 0ms rss=100 free=300 mode=shared importMs=40',
      '[timing] warm 0ms rss=100 free=300 mode=shared',
      '[timing] render 0ms rss=100 free=300 mode=shared state=ready limit=10000',
    ]);
  });

  it('labels the two renders of the isolation check, and leaves the render of a page unlabelled', async () => {
    const { pool, lines } = timed(new Harness(), 'auto');
    await pool.render(jobFor('/a'));
    expect(lines.filter((line) => line.includes(' render '))).toEqual([
      '[timing] render 0ms rss=100 free=300 mode=shared state=ready limit=30000 check=1',
      '[timing] render 0ms rss=100 free=300 mode=shared state=ready limit=30000 check=2',
      '[timing] render 0ms rss=100 free=300 mode=shared state=ready limit=10000',
    ]);
  });

  it('writes nothing without a timing sink', async () => {
    const logs: string[] = [];
    const pool = poolOf(new Harness(), 'shared', {
      log: (message) => logs.push(message),
    });
    await pool.render(jobFor('/a'));
    expect(logs).toEqual([]);
  });

  it('gives the same answer with the sink as without it', async () => {
    const plain = await poolOf(new Harness(), 'fresh', { spares: 0 }).render(
      jobFor('/a'),
    );
    const { pool } = timed(new Harness(), 'fresh', { spares: 0 });
    expect(await pool.render(jobFor('/a'))).toEqual(plain);
  });

  it('stops a slow render at the same limit with the sink set, and writes its line', async () => {
    vi.useFakeTimers();
    try {
      const harness = new Harness({
        render: () => new Promise<never>(() => undefined),
      });
      const { pool, lines } = timed(harness, 'fresh', {
        spares: 0,
        stepTimeoutMs: 10_000,
        now: Date.now,
      });
      const result = expect(pool.render(jobFor('/slow'))).rejects.toMatchObject(
        {
          code: 'render-timeout',
          message: 'The render of /slow took more than 10 s and was stopped',
        },
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await result;
      expect(lines.at(-1)).toBe(
        '[timing] render 10000ms rss=100 free=300 mode=fresh state=cold limit=10000',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      'a sink that throws',
      {
        timing: () => {
          throw new Error('the sink failed');
        },
      },
    ],
    [
      'a memory read that throws',
      {
        freeMemory: () => {
          throw new Error('no memory figure');
        },
      },
    ],
  ])(
    'gives the same answer with %s as without a sink',
    async (_name, extra) => {
      const plain = await poolOf(new Harness(), 'shared').render(jobFor('/a'));
      const { pool } = timed(new Harness(), 'shared', extra);
      expect(await pool.render(jobFor('/a'))).toEqual(plain);
    },
  );

  it('gives the same load failure with a sink that throws as without one', async () => {
    const failing = () =>
      new Harness({ load: () => Promise.reject(new Error('the site failed')) });
    const plain = await poolOf(failing(), 'fresh', { spares: 0 })
      .render(jobFor('/a'))
      .catch((error: unknown) => error);
    const { pool } = timed(failing(), 'fresh', {
      spares: 0,
      timing: () => {
        throw new Error('the sink failed');
      },
    });
    const thrown = await pool
      .render(jobFor('/a'))
      .catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(PoolError);
    expect(thrown).toMatchObject({
      code: (plain as PoolError).code,
      message: (plain as PoolError).message,
    });
    expect((plain as PoolError).message).toBe('the site failed');
  });

  it('stops a slow render at the same limit with a sink that throws', async () => {
    vi.useFakeTimers();
    try {
      const harness = new Harness({
        render: () => new Promise<never>(() => undefined),
      });
      const { pool } = timed(harness, 'fresh', {
        spares: 0,
        stepTimeoutMs: 10_000,
        now: Date.now,
        timing: () => {
          throw new Error('the sink failed');
        },
      });
      const result = expect(pool.render(jobFor('/slow'))).rejects.toMatchObject(
        {
          code: 'render-timeout',
          message: 'The render of /slow took more than 10 s and was stopped',
        },
      );
      await vi.advanceTimersByTimeAsync(9_999);
      expect(harness.workers[0]?.terminations).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await result;
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.workers[0]?.terminations).toEqual([true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createRenderPool: close', () => {
  it('ends the shared worker and the spares, and starts nothing after', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'fresh');
    await pool.warm();
    await settle();
    await pool.close();
    await settle();
    expect(harness.workers).toHaveLength(2);
    for (const worker of harness.workers) {
      expect(worker.terminations).toEqual([true]);
    }
    await outcome(pool.render(jobFor('/')));
    await settle();
    expect(harness.workers.length).toBeLessThanOrEqual(3);
  });

  it('ends the shared worker', async () => {
    const harness = new Harness();
    const pool = poolOf(harness, 'shared');
    await pool.render(jobFor('/'));
    await pool.close();
    expect(harness.workers[0]?.terminations).toEqual([true]);
  });
});
