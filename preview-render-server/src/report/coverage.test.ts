import type { ProbeToken, RenderResponse } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderJob, WorkerHandle, WorkerReply } from '../pool/pool.ts';
import { countFields, coverageOf } from './coverage.ts';

const token = (
  path: ProbeToken['path'],
  kind: ProbeToken['kind'] = 'string',
  document = 'notes/a',
): ProbeToken => ({ document, path, kind });

const NOTHING = { own: 0, near: 0, unsure: 0, page: 0, none: 0 };

describe('coverageOf', () => {
  it('tells apart a shown field, one its part stands for, one with no place, and one of a document that is not there', async () => {
    expect(
      await coverageOf(
        '<body><ul><li><b>One</b><i>First</i></li><li><b>Two</b><i>Second</i></li></ul></body>',
        {
          html: '<body><ul><li><b>xcms1x</b><i>xcms2x</i></li><li><b>xcms3x</b><i>xcms4x</i></li></ul></body>',
          probe: {
            capped: false,
            tokens: {
              xcms1x: token(['items', 0, 'name']),
              xcms2x: token(['items', 0, 'text']),
              xcms3x: token(['items', 1, 'name']),
              xcms4x: token(['items', 1, 'text']),
              xcms5x: token(['unused']),
              xcms6x: token(['title'], 'string', 'notes/b'),
            },
            // A field that code reads too has a token as well: it counts once.
            skipped: { 'notes/a': [['items', 0, 'open'], ['unused']] },
          },
        },
      ),
    ).toStrictEqual({ own: 4, near: 1, unsure: 0, page: 1, none: 1 });
  });

  it('counts a field as not sure when the only part that could stand for it may hold another document', async () => {
    const menu = (a: string, b: string, c: string, d: string): string =>
      `<body><nav><ul><li>${a}</li><li>${b}</li></ul><ul><li>${c}</li><li>${d}</li></ul></nav></body>`;
    expect(
      await coverageOf(menu('One', 'Something else', 'Three', 'Four'), {
        html: menu('xcms1x', 'Go to xcms2x', 'xcms3x', 'xcms4x'),
        probe: {
          capped: false,
          tokens: {
            xcms1x: token(['title'], 'string', 'notes/a'),
            xcms2x: token(['title'], 'string', 'notes/b'),
            xcms3x: token(['title'], 'string', 'notes/c'),
            xcms4x: token(['title'], 'string', 'notes/d'),
          },
          skipped: { 'notes/a': [['order']], 'notes/c': [['order']] },
        },
      }),
    ).toStrictEqual({ own: 3, near: 1, unsure: 1, page: 0, none: 1 });
  });

  it('reads the marks of the page, by the id of an item too', async () => {
    const marked = {
      html: '<body><p data-cms="notes/a#items[id=b].text">Set</p></body>',
      probe: {
        capped: false,
        tokens: {},
        skipped: { 'notes/a': [['items', 1, 'text']] },
        items: [{ document: 'notes/a', path: ['items', 1], id: 'b' }],
      },
    };
    expect(await coverageOf(marked.html, marked)).toStrictEqual({
      ...NOTHING,
      own: 1,
    });
  });

  it('counts nothing on a page that reads nothing', async () => {
    expect(
      await coverageOf('<p>Set</p>', { html: '<p>Set</p>' }),
    ).toStrictEqual(NOTHING);
  });
});

/** A site of pages that each show one title. `answer` can give another reply to a job. */
function site(
  answer: (
    job: RenderJob & { probe: boolean; nth: number },
  ) => Promise<WorkerReply | undefined> | undefined = () => undefined,
) {
  const workers: { jobs: string[]; forced: (boolean | undefined)[] }[] = [];
  const createWorker = (): WorkerHandle => {
    const seen = {
      jobs: [] as string[],
      forced: [] as (boolean | undefined)[],
    };
    workers.push(seen);
    return {
      load: async () => undefined,
      warm: async () => undefined,
      render: async (job) => {
        const probe = JSON.parse(job.body).probe === true;
        const name = `${job.page}${probe ? ' marked' : ''}`;
        const nth = seen.jobs.filter((one) => one === name).length;
        seen.jobs.push(name);
        return (await answer({ ...job, probe, nth })) ?? page(probe);
      },
      terminate: async (force) => {
        seen.forced.push(force);
      },
      exited: new Promise<void>(() => undefined),
    };
  };
  return { workers, createWorker };
}

const reply = (body: unknown, status = 200): WorkerReply => ({
  status,
  headers: {},
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const page = (probe: boolean, documents = ['notes/a']): WorkerReply =>
  reply({
    html: `<body><p>${probe ? 'xcms1x' : 'Hello'}</p></body>`,
    documents,
    ...(probe && {
      probe: { capped: false, tokens: { xcms1x: token(['title']) } },
    }),
  } satisfies Partial<RenderResponse>);

const ONE = { ...NOTHING, own: 1 };

afterEach(() => {
  vi.useRealTimers();
});

describe('countFields', () => {
  it('starts no worker for no pages', async () => {
    const { workers, createWorker } = site();
    expect(await countFields({ paths: [], createWorker })).toStrictEqual({
      coverage: new Map(),
      uncounted: [],
    });
    expect(workers).toStrictEqual([]);
  });

  it('renders the pages twice in one worker, and with markers in another', async () => {
    const { workers, createWorker } = site();
    const { coverage, uncounted } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect([...coverage]).toStrictEqual([
      ['/a', ONE],
      ['/b', ONE],
    ]);
    expect(uncounted).toStrictEqual([]);
    expect(workers).toStrictEqual([
      { jobs: ['/a', '/a', '/b', '/b'], forced: [false] },
      { jobs: ['/a marked', '/b marked'], forced: [false] },
    ]);
  });

  it('gives each marked page a worker of its own when a second render reads less', async () => {
    const { workers, createWorker } = site(
      async ({ page: path, probe, nth }) =>
        path === '/b' && !probe && nth === 1 ? page(false, []) : undefined,
    );
    const { coverage } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect([...coverage.keys()]).toStrictEqual(['/a', '/b']);
    expect(workers.slice(1)).toStrictEqual([
      { jobs: ['/a marked'], forced: [false] },
      { jobs: ['/b marked'], forced: [false] },
    ]);
  });

  it.each([
    ['answers with an error', async () => reply({}, 404)],
    ['answers with no page', async () => reply({ documents: [] })],
    ['has no markers', async () => reply({ html: '', documents: [] })],
  ])('names a page that %s, and counts the others', async (_, answer) => {
    const { createWorker } = site((job) =>
      job.page === '/a' && job.probe ? answer() : undefined,
    );
    const { coverage, uncounted } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect(uncounted).toStrictEqual(['/a']);
    expect([...coverage]).toStrictEqual([['/b', ONE]]);
  });

  it('names a page that the count throws on, and counts the others', async () => {
    const { createWorker } = site(async ({ page: path, probe }) =>
      path === '/a' && probe
        ? reply({
            html: '<p>xcms1x</p>',
            documents: [],
            probe: { capped: false, tokens: { xcms1x: null } },
          })
        : undefined,
    );
    const { coverage, uncounted } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect(uncounted).toStrictEqual(['/a']);
    expect([...coverage]).toStrictEqual([['/b', ONE]]);
  });

  it('kills the worker of a page that does not answer, and names the pages left', async () => {
    vi.useFakeTimers();
    const { workers, createWorker } = site(({ page: path, probe }) =>
      path === '/b' && probe
        ? new Promise<undefined>(() => undefined)
        : undefined,
    );
    const counting = countFields({
      paths: ['/a', '/b', '/c'],
      createWorker,
      timeoutMs: 50,
    });
    await vi.waitFor(() => expect(workers[1]?.jobs).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(50);
    const { coverage, uncounted } = await counting;
    expect([...coverage.keys()]).toStrictEqual(['/a']);
    expect(uncounted).toStrictEqual(['/b', '/c']);
    expect(workers[1]?.forced).toStrictEqual([true]);
  });
});
