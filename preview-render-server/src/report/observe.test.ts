import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import type { RenderJob, WorkerHandle, WorkerReply } from '../pool/pool.ts';
import { JOB_TIMEOUT_MS, observe } from './observe.ts';

const route = (pattern: string): RouteRecord => ({
  pattern,
  component: pattern,
  type: 'page',
  dynamic: false,
  params: [],
  restParams: [],
  hasStaticPaths: false,
});

const reply = (body: unknown, status = 200): WorkerReply => ({
  status,
  headers: {},
  body: new TextEncoder().encode(
    typeof body === 'string' ? body : JSON.stringify(body),
  ),
});

type Answer = (job: RenderJob) => Promise<WorkerReply>;

/** Lists each route as its one address, and renders it with what `render` gives. */
const site =
  (render: Answer): Answer =>
  async (job) =>
    job.url.startsWith('/__preview/addresses')
      ? reply({ addresses: [{ path: job.page, render: false }] })
      : render(job);

function workers(answer: Answer, load = async (): Promise<void> => undefined) {
  const made: { terminated: (boolean | undefined)[]; jobs: string[] }[] = [];
  const createWorker = (): WorkerHandle => {
    const seen = {
      terminated: [] as (boolean | undefined)[],
      jobs: [] as string[],
    };
    made.push(seen);
    return {
      load,
      warm: async () => undefined,
      render: (job) => {
        seen.jobs.push(job.url);
        return answer(job);
      },
      terminate: async (force) => {
        seen.terminated.push(force);
      },
      exited: new Promise<void>(() => undefined),
    };
  };
  return { made, createWorker };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('observe', () => {
  it('lists the routes and renders the samples in one worker, then ends it', async () => {
    const { made, createWorker } = workers(
      site(async () =>
        reply({
          documents: ['blog/a', 3],
          collections: ['blog'],
          named: ['blog/a'],
          html: '<p data-cms="blog/a#title">x</p>',
        }),
      ),
    );
    const observed = await observe({
      routes: [route('/a')],
      base: '/',
      createWorker,
    });
    expect(made).toStrictEqual([
      {
        terminated: [undefined],
        jobs: [
          '/__preview/addresses?route=%2Fa',
          '/__preview/render?path=%2Fa',
        ],
      },
    ]);
    expect([...observed.renders]).toStrictEqual([
      [
        '/a',
        {
          documents: ['blog/a'],
          collections: ['blog'],
          marks: ['blog/a#title'],
        },
      ],
    ]);
    expect(observed.problems).toStrictEqual([]);
    expect(observed.book.state).toBe('complete');
    // The page read a document no address is about, and the report renders it once all the same.
    expect(observed.book.routes).toStrictEqual([
      {
        route: '/a',
        pages: 1,
        samples: [{ path: '/a', named: ['blog/a'], read: ['blog/a'] }],
      },
    ]);
  });

  it('takes an answer with no lists as a page that read nothing, and skips one that is not an object', async () => {
    const { createWorker } = workers(
      site(async (job) => reply(job.page === '/a' ? {} : '[')),
    );
    const observed = await observe({
      routes: [route('/a'), route('/b'), route('/c')],
      base: '/',
      createWorker,
    });
    expect([...observed.renders]).toStrictEqual([
      ['/a', { documents: [], collections: [], marks: [] }],
    ]);
  });

  it('skips a render answer that is JSON but no object', async () => {
    const { createWorker } = workers(site(async () => reply('null')));
    const observed = await observe({
      routes: [route('/a')],
      base: '/',
      createWorker,
    });
    expect(observed.renders.size).toBe(0);
  });

  it('keeps the status and first line of a job that fails, cut at 200 characters', async () => {
    const { createWorker } = workers(async (job) => {
      if (job.page === '/a') return reply(' Listing failed: boom \nstack', 500);
      if (job.page === '/b') return reply('', 500);
      return reply('x'.repeat(250), 500);
    });
    const observed = await observe({
      routes: [route('/a'), route('/b'), route('/c')],
      base: '/',
      createWorker,
    });
    expect(observed.problems).toStrictEqual([
      { target: '/a', reason: '500 Listing failed: boom' },
      { target: '/b', reason: '500' },
      { target: '/c', reason: `500 ${'x'.repeat(200)}` },
    ]);
    expect(observed.book.failed).toStrictEqual(['/a', '/b', '/c']);
  });

  it('records no render for a page that answers with an error', async () => {
    const { createWorker } = workers(
      site(async () => reply({ documents: [] }, 404)),
    );
    const observed = await observe({
      routes: [route('/a')],
      base: '/',
      createWorker,
    });
    expect(observed.renders.size).toBe(0);
    expect(observed.problems).toStrictEqual([
      { target: '/a', reason: '404 {"documents":[]}' },
    ]);
  });

  it('kills the worker of a job that does not answer and starts another', async () => {
    vi.useFakeTimers();
    const { made, createWorker } = workers((job) =>
      job.page === '/a'
        ? new Promise<WorkerReply>(() => undefined)
        : site(async () => reply({}))(job),
    );
    const running = observe({
      routes: [route('/a'), route('/b')],
      base: '/',
      createWorker,
    });
    await vi.advanceTimersByTimeAsync(JOB_TIMEOUT_MS - 1);
    expect(made).toHaveLength(1);
    expect(made[0]?.terminated).toStrictEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const observed = await running;
    expect(made.map(({ terminated }) => terminated)).toStrictEqual([
      [true],
      [undefined],
    ]);
    expect(observed.problems).toStrictEqual([
      { target: '/a', reason: 'no answer in 30 s' },
    ]);
    expect(observed.book.failed).toStrictEqual(['/a']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs no more jobs after three in a row with no answer, and names what was left', async () => {
    const { made, createWorker } = workers(async (job) => {
      if (job.url.startsWith('/__preview/render')) throw new Error('crashed');
      return reply({ addresses: [{ path: job.page, render: false }] });
    });
    const observed = await observe({
      routes: ['/a', '/b', '/c', '/d', '/e'].map(route),
      base: '/',
      createWorker,
    });
    expect(made.flatMap(({ jobs }) => jobs)).toHaveLength(8);
    expect(observed.stopped).toStrictEqual({ pages: 2 });
    expect(observed.problems.map(({ target }) => target)).toStrictEqual([
      '/a',
      '/b',
      '/c',
    ]);
  });

  it('names the routes it did not list after it stopped', async () => {
    const { made, createWorker } = workers(async () => {
      throw new Error('crashed');
    });
    const observed = await observe({
      routes: ['/a', '/b', '/c', '/d', '/e'].map(route),
      base: '/',
      createWorker,
    });
    expect(made).toHaveLength(3);
    expect(observed.problems.slice(3)).toStrictEqual([
      { target: '/d', reason: 'not tried' },
      { target: '/e', reason: 'not tried' },
    ]);
    expect(observed.book.failed).toStrictEqual(['/a', '/b', '/c', '/d', '/e']);
    expect(observed.stopped).toStrictEqual({ pages: 0 });
  });

  it('counts the jobs with no answer in a row only', async () => {
    const { createWorker } = workers(async (job) => {
      if (job.page === '/c') return reply('', 500);
      throw new Error('crashed');
    });
    const observed = await observe({
      routes: ['/a', '/b', '/c', '/d', '/e'].map(route),
      base: '/',
      createWorker,
    });
    expect(observed.stopped).toBeUndefined();
    expect(observed.problems).toHaveLength(5);
  });

  it('fails, and kills the worker, when the code of the site does not load', async () => {
    const { made, createWorker } = workers(
      async () => reply({}),
      async () => {
        throw new Error('no such module');
      },
    );
    await expect(
      observe({ routes: [route('/a')], base: '/', createWorker }),
    ).rejects.toThrow(
      new Error("The site's code did not load: no such module"),
    );
    expect(made[0]?.terminated).toStrictEqual([true]);
  });

  it('gives the load the time limit it is given', async () => {
    const { createWorker } = workers(
      async () => reply({}),
      () => new Promise<void>(() => undefined),
    );
    await expect(
      observe({
        routes: [route('/a')],
        base: '/',
        createWorker,
        timeoutMs: 10,
      }),
    ).rejects.toThrow(
      new Error("The site's code did not load: no answer in 0.01 s"),
    );
  });

  it('starts no worker for a site with no page', async () => {
    const { made, createWorker } = workers(async () => reply({}));
    const observed = await observe({ routes: [], base: '/', createWorker });
    expect(made).toStrictEqual([]);
    expect(observed.book.state).toBe('complete');
  });
});
