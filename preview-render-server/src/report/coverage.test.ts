import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProbeResult, ProbeToken, RenderResponse } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderJob, WorkerHandle, WorkerReply } from '../pool/pool.ts';
import { countFields, coverageOf } from './coverage.ts';

const token = (
  path: ProbeToken['path'],
  kind: ProbeToken['kind'] = 'string',
  document = 'notes/a',
): ProbeToken => ({ document, path, kind });

const NOTHING = { own: 0, near: 0, unsure: 0, page: 0, none: 0 };

/** The count for a page written with each value in it, and with a marker in its place. */
const count = (
  html: string,
  marked: string,
  tokens: Record<string, ProbeToken>,
  more: Partial<ProbeResult> = {},
  own?: string,
) =>
  coverageOf(
    html,
    { html: marked, ...(own && { own: { document: own, rule: 'props' } }) },
    { capped: false, tokens, ...more },
  );

describe('coverageOf', () => {
  it('tells apart a shown field, one its part stands for, one with no place, and one of a document that is not there', async () => {
    const list = (a: string, b: string, c: string, d: string): string =>
      `<ul><li><b>${a}</b><i>${b}</i></li><li><b>${c}</b><i>${d}</i></li></ul>`;
    expect(
      await count(
        list('One', 'First', 'Two', 'Second'),
        list('xcms1x', 'xcms2x', 'xcms3x', 'xcms4x'),
        {
          xcms1x: token(['items', 0, 'name']),
          xcms2x: token(['items', 0, 'text']),
          xcms3x: token(['items', 1, 'name']),
          xcms4x: token(['items', 1, 'text']),
          xcms5x: token(['unused']),
          xcms6x: token(['title'], 'string', 'notes/b'),
        },
        // A field that code reads too has a token as well: it counts once.
        { skipped: { 'notes/a': [['items', 0, 'open'], ['unused']] } },
      ),
    ).toStrictEqual({ own: 4, near: 1, unsure: 0, page: 1, none: 1 });
  });

  const menu = (a: string, b: string, c: string, d: string): string =>
    `<nav><ul><li>${a}</li><li>${b}</li></ul><ul><li>${c}</li><li>${d}</li></ul></nav>`;

  it('counts a field as not sure when the only part that could stand for it may hold another document', async () => {
    expect(
      await count(
        menu('One', 'Something else', 'Three', 'Four'),
        menu('xcms1x', 'Go to xcms2x', 'xcms3x', 'xcms4x'),
        {
          xcms1x: token(['title'], 'string', 'notes/a'),
          xcms2x: token(['title'], 'string', 'notes/b'),
          xcms3x: token(['title'], 'string', 'notes/c'),
          xcms4x: token(['title'], 'string', 'notes/d'),
        },
        { skipped: { 'notes/a': [['order']], 'notes/c': [['order']] } },
      ),
    ).toStrictEqual({ own: 3, near: 1, unsure: 1, page: 0, none: 1 });
  });

  // The page no longer shows the title of the second item, so nothing stands for it: the list is not its place.
  it('counts only the fields of an item that is not sure as not sure', async () => {
    expect(
      await count(
        `<main><h1>Menu</h1>${menu('One', 'Something else', 'Three', 'Four')}</main>`,
        `<main><h1>xcms5x</h1>${menu('xcms1x', 'Go to xcms2x', 'xcms3x', 'xcms4x')}</main>`,
        {
          xcms1x: token(['items', 0, 'title']),
          xcms2x: token(['items', 1, 'title']),
          xcms3x: token(['items', 2, 'title']),
          xcms4x: token(['items', 3, 'title']),
          xcms5x: token(['title']),
        },
        {
          skipped: {
            'notes/a': [
              ['items', 0, 'order'],
              ['items', 2, 'order'],
              ['draft'],
              ['other', 0, 'order'],
            ],
          },
        },
        'notes/a',
      ),
    ).toStrictEqual({ own: 4, near: 1, unsure: 1, page: 3, none: 0 });
  });

  it('knows a picture and a Markdown text by their place, and any other text by its words', async () => {
    expect(
      await count(
        '<main><img src="/photos/a.png"><p>Text</p><b>One</b></main>',
        '<main><img src="/_image?href=xcms1x"><p>xcms2x (draft)</p><b>xcms3x (draft)</b></main>',
        {
          xcms1x: token(['photo'], 'image', 'notes/a'),
          xcms2x: token(['body'], 'markdown', 'notes/b'),
          xcms3x: token(['title'], 'string', 'notes/c'),
        },
      ),
    ).toStrictEqual({ ...NOTHING, own: 2, none: 1 });
  });

  it('trusts no place of a page that has another shape with markers', async () => {
    expect(
      await count(
        '<div><img src="/photos/a.png"><p>Text</p><b>One</b></div>',
        '<section><img src="xcms1x"><p>xcms2x</p><b>xcms3x</b></section>',
        {
          xcms1x: token(['photo'], 'image', 'notes/a'),
          xcms2x: token(['body'], 'markdown', 'notes/b'),
          xcms3x: token(['title'], 'string', 'notes/c'),
        },
      ),
    ).toStrictEqual({ ...NOTHING, none: 3 });
  });

  it('counts a picture for another width of the page as shown', async () => {
    const picture = (wide: string): string =>
      `<picture><source media="(min-width: 90000px)" srcset="${wide}"><img src="/small.png"></picture>`;
    expect(
      await count(picture('/wide.png'), picture('xcms1x'), {
        xcms1x: token(['wide'], 'image'),
      }),
    ).toStrictEqual({ ...NOTHING, own: 1 });
  });

  it('finds a field that names a document where that document stands', async () => {
    const tokens = { xcms1x: token(['name'], 'string', 'people/ann') };
    const skipped = { 'notes/a': [['author']] };
    const page = (name: string): string => `<main><p>${name}</p></main>`;
    const ask = (more: Partial<ProbeResult>) =>
      count(
        page('Ann'),
        page('xcms1x'),
        tokens,
        { skipped, ...more },
        'notes/a',
      );
    expect(await ask({})).toStrictEqual({ ...NOTHING, own: 1, page: 1 });
    expect(
      await ask({
        references: [
          { document: 'notes/a', path: ['author'], target: 'people/ann' },
        ],
      }),
    ).toStrictEqual({ ...NOTHING, own: 2 });
  });

  it('reads the marks of the page, by the id of an item too', async () => {
    const html = '<p data-cms="notes/a#items[id=b].text">Set</p>';
    const skipped = { 'notes/a': [['items', 1, 'text']] };
    const items = [{ document: 'notes/a', path: ['items', 1], id: 'b' }];
    expect(await count(html, html, {}, { skipped, items })).toStrictEqual({
      ...NOTHING,
      own: 1,
    });
    expect(await count(html, html, {}, { skipped })).toStrictEqual({
      ...NOTHING,
      none: 1,
    });
  });

  it('counts nothing on a page that reads nothing', async () => {
    expect(await count('<p>Set</p>', '<p>Set</p>', {})).toStrictEqual(NOTHING);
  });

  it('runs no script of the page and asks for none of its files', async () => {
    const asked: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      asked.push(request.url);
      response.end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      const at = `http://127.0.0.1:${port}`;
      const html = `<head><link rel="stylesheet" href="${at}/a.css"><script src="${at}/a.js"></script></head><body><p>One</p><iframe src="${at}/frame"></iframe><img src="${at}/a.png"><script>document.querySelector('p').remove()</script></body>`;
      expect(
        await count(html, html.replace('One', 'xcms1x'), {
          xcms1x: token(['title']),
        }),
      ).toStrictEqual({ ...NOTHING, own: 1 });
      // A request that was made would be here by now: this one is made after it.
      await fetch(`${at}/last`);
      expect(asked).toStrictEqual(['/last']);
    } finally {
      server.closeAllConnections();
      server.close();
    }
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

  const PROBE = { capped: false, tokens: {} };
  it.each([
    [
      'answers with an error',
      reply({ html: '', documents: [], probe: PROBE }, 500),
    ],
    ['answers with nothing', reply(null)],
    ['answers with no HTML', reply({ html: 3, documents: [], probe: PROBE })],
    ['answers with no documents', reply({ html: '', probe: PROBE })],
    ['has no markers', reply({ html: '', documents: [] })],
  ])('names a page that %s, and counts the others', async (_, answer) => {
    const { createWorker } = site(async (job) =>
      job.page === '/a' && job.probe ? answer : undefined,
    );
    const { coverage, uncounted } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect(uncounted).toStrictEqual(['/a']);
    expect([...coverage]).toStrictEqual([['/b', ONE]]);
  });

  it('names a page that renders with markers only', async () => {
    const { createWorker } = site(async ({ page: path, probe }) =>
      path === '/a' && !probe ? reply({}, 404) : undefined,
    );
    const { coverage, uncounted } = await countFields({
      paths: ['/a', '/b'],
      createWorker,
    });
    expect(uncounted).toStrictEqual(['/a']);
    expect([...coverage]).toStrictEqual([['/b', ONE]]);
  });

  it('asks for a page as the editor does, with no draft', async () => {
    const jobs: RenderJob[] = [];
    const { createWorker } = site(async ({ nth, probe: _, ...job }) => {
      if (nth === 0) jobs.push(job);
      return undefined;
    });
    await countFields({ paths: ['/a b'], createWorker });
    const job = {
      page: '/a b',
      url: '/__preview/render?path=%2Fa%20b',
      headers: { 'content-type': 'application/json' },
    };
    expect(jobs).toStrictEqual([
      { ...job, body: '{"documents":{},"media":{}}' },
      { ...job, body: '{"documents":{},"media":{},"probe":true}' },
    ]);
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
