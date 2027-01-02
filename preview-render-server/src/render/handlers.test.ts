import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ValidationError } from '../overlay/content-api.ts';
import { currentOverlay, type OverlayContext } from '../overlay/context.ts';
import { proxyData } from '../overlay/data-proxy.ts';
import { DraftError } from '../overlay/errors.ts';
import { addPlaceholder } from '../overlay/placeholder.ts';
import { replaceEntry } from '../overlay/probe.ts';
import type { HandlerDeps } from './handlers.ts';
import { handleRender, handleValidate, MAX_BODY_BYTES } from './handlers.ts';
import type { RenderPageDeps } from './render-page.ts';
import { NotFoundError, renderPage } from './render-page.ts';

const page = {
  html: '<html><head><title>T</title><meta name="a" content="b"></head><body>hi</body></html>',
  route: '/',
  evidence: { address: [], params: {}, props: {}, pathCollections: [] },
  pathsMs: 1,
  renderMs: 2,
};

function makeDeps(overrides: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    renderPage: vi.fn(async () => page),
    validate: vi.fn(async () => []),
    declaredPages: () => new Map(),
    builtDocuments: () => [
      { key: 'blog/a', format: 'md', buildTime: false, revision: 'r-blog' },
    ],
    probeSetup: () => ({}),
    ...overrides,
  };
}

const post = (
  body: unknown,
  {
    path = '/',
    type = 'application/json',
    headers = {} as Record<string, string>,
  } = {},
) =>
  new Request(`http://x/__preview/render?path=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { 'content-type': type, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('image placeholders', () => {
  it('the answer lists each placeholder src once, as { src } only', async () => {
    const deps = makeDeps({
      renderPage: vi.fn(async () => {
        const context = currentOverlay()!;
        addPlaceholder(context, '');
        addPlaceholder(context, '');
        addPlaceholder(context, 'missing.png');
        return page;
      }),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.placeholders).toStrictEqual([
      { src: '' },
      { src: 'missing.png' },
    ]);
  });

  it('a render with no placeholder answers an empty list', async () => {
    const response = await handleRender(post({ documents: {} }), makeDeps());
    const body = await response.json();
    expect(body.placeholders).toStrictEqual([]);
  });

  it('a render runs with the placeholder flag, and a validate without it', async () => {
    const seen: boolean[] = [];
    const deps = makeDeps({
      renderPage: vi.fn(async () => {
        seen.push(currentOverlay()?.imagePlaceholders === true);
        return page;
      }),
      validate: vi.fn(async (context: OverlayContext) => {
        seen.push(context.imagePlaceholders);
        return [];
      }),
    });
    await handleRender(post({ documents: {} }), deps);
    await handleValidate(post({ documents: {} }), deps);
    expect(seen).toEqual([true, false]);
  });
});

describe('a probe render', () => {
  it.each([true, {}])(
    'sets a probe state for probe %j and answers the token map',
    async (probe) => {
      const deps = makeDeps({
        renderPage: vi.fn(async () => {
          const context = currentOverlay()!;
          expect(context.probeState).toBeDefined();
          expect(context.probeState?.entries).toBeInstanceOf(Map);
          return page;
        }),
      });
      const response = await handleRender(post({ documents: {}, probe }), deps);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.probe).toEqual({ tokens: {}, capped: false });
    },
  );

  it('a normal render answers no probe, and no collections beyond the empty list', async () => {
    const response = await handleRender(post({ documents: {} }), makeDeps());
    const body = await response.json();
    expect(body.probe).toBeUndefined();
    expect(body.collections).toEqual([]);
  });

  it('answers the whole-collection reads, not the documents or data files', async () => {
    const deps = makeDeps({
      renderPage: vi.fn(async () => {
        const context = currentOverlay()!;
        context.reads.add('blog');
        context.reads.add('blog/a');
        context.reads.add('data:src/config/menu.json');
        return page;
      }),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    const body = await response.json();
    expect(body.collections).toEqual(['blog']);
  });
});

describe('handleRender', () => {
  it('answers html, head, documents, limits and timings', async () => {
    const deps = makeDeps({
      renderPage: vi.fn(async () => {
        const context = currentOverlay()!;
        context.reads.add('blog');
        context.limits.add('code-language:cpp');
        context.limits.add('mdx-body');
        return page;
      }),
    });
    const response = await handleRender(
      post({ documents: { 'blog/new': { data: {} } } }, { path: '/blog?x=1' }),
      deps,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('server-timing')).toBe(
      'paths;dur=1.0, render;dur=2.0',
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toMatchObject({
      html: page.html,
      head: { title: 'T', meta: [{ name: 'a', content: 'b' }] },
      documents: ['blog/a', 'blog/new'],
      limits: ['code-language:cpp', 'mdx-body'],
    });
    expect(typeof body.renderMs).toBe('number');
    expect(deps.renderPage).toHaveBeenCalledWith(
      new URL('http://x/blog?x=1'),
      undefined,
    );
  });

  it('leaves every noscript out of the html and the head', async () => {
    const deps = makeDeps({
      renderPage: vi.fn(async () => ({
        ...page,
        html: '<html><head><title>T</title><noscript><meta http-equiv="refresh" content="0"></noscript></head><body><noscript><img src="/a.png"></noscript>hi</body></html>',
      })),
    });
    const response = await handleRender(
      post({ documents: {} }, { path: '/blog' }),
      deps,
    );
    expect(await response.json()).toMatchObject({
      html: '<html><head><title>T</title></head><body>hi</body></html>',
      head: { title: 'T', meta: [] },
    });
  });

  it('the page sees the overlay of its own request', async () => {
    const seen: unknown[] = [];
    const deps = makeDeps({
      renderPage: async () => {
        await Promise.resolve();
        seen.push(currentOverlay()?.documents);
        return page;
      },
    });
    await Promise.all([
      handleRender(post({ documents: { a: 1 } }), deps),
      handleRender(post({ documents: { b: 2 } }), deps),
    ]);
    expect(seen).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('refuses what is not JSON, the wrong content type and cross-site calls', async () => {
    const deps = makeDeps();
    expect(
      (
        await handleRender(
          post({ documents: {} }, { type: 'text/plain' }),
          deps,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await handleRender(
          post(
            { documents: {} },
            { headers: { 'sec-fetch-site': 'cross-site' } },
          ),
          deps,
        )
      ).status,
    ).toBe(403);
    expect((await handleRender(post('{not json'), deps)).status).toBe(400);
    expect(deps.renderPage).not.toHaveBeenCalled();
  });

  it('400 names the part of the envelope that failed', async () => {
    const deps = makeDeps();
    for (const [body, text] of [
      ['"text"', /JSON object/],
      [{}, /"documents" must be an object/],
      [{ documents: [] }, /"documents" must be an object/],
      [
        {
          documents: {},
          media: { 'x.png': { url: 1, width: 1, height: 1, format: 'png' } },
        },
        /"url" must be a string/,
      ],
      [
        {
          documents: {},
          media: { 'x.png': { url: 'u', width: 0, height: 1, format: 'png' } },
        },
        /"width"/,
      ],
      [
        {
          documents: {},
          media: {
            'x.png': { url: 'u', width: 1.5, height: 1, format: 'png' },
          },
        },
        /"width"/,
      ],
      [
        {
          documents: {},
          media: { 'x.png': { url: 'u', width: 1, height: 1, format: 'bmp' } },
        },
        /"format"/,
      ],
    ] as const) {
      const response = await handleRender(post(body), deps);
      expect(response.status).toBe(400);
      expect(await response.text()).toMatch(text);
    }
  });

  it('400 when the path is missing or not a path', async () => {
    const deps = makeDeps();
    expect(
      (await handleRender(post({ documents: {} }, { path: 'blog' }), deps))
        .status,
    ).toBe(400);
    expect(
      (
        await handleRender(
          post({ documents: {} }, { path: '//evil.example/x' }),
          deps,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handleRender(
          new Request('http://x/__preview/render', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"documents":{}}',
          }),
          deps,
        )
      ).status,
    ).toBe(400);
  });

  it('404 when no page matches', async () => {
    const deps = makeDeps({
      renderPage: async () => Promise.reject(new NotFoundError('/nope')),
    });
    const response = await handleRender(
      post({ documents: {} }, { path: '/nope' }),
      deps,
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('/nope');
  });

  it('422 lists every failing field when a draft does not fit its schema, also when Astro wraps the error', async () => {
    const draft = new DraftError('blog/a', [
      { path: ['title'], message: 'required', kind: 'invalid' },
    ]);
    const wrapped = Object.assign(new Error('render failed'), { cause: draft });
    const all = [
      {
        key: 'blog/a',
        path: ['title'],
        message: 'required',
        kind: 'invalid' as const,
      },
      {
        key: 'authors/b',
        path: ['name'],
        message: 'bad',
        kind: 'invalid' as const,
      },
    ];
    const deps = makeDeps({
      renderPage: async () => Promise.reject(wrapped),
      validate: vi.fn(async () => all),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: all,
    });
  });

  it('422 falls back to the error the render hit when validation finds nothing', async () => {
    const draft = new DraftError('blog/a', [
      { path: ['title'], message: 'required', kind: 'invalid' },
    ]);
    const deps = makeDeps({ renderPage: async () => Promise.reject(draft) });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: [
        {
          key: 'blog/a',
          path: ['title'],
          message: 'required',
          kind: 'invalid',
        },
      ],
    });
  });

  it('500 with the message for any other error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const deps = makeDeps({
      renderPage: async () => Promise.reject(new Error('component broke')),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain('component broke');
  });
});

describe('handleValidate', () => {
  const validateRequest = (body: unknown) =>
    new Request('http://x/__preview/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('200 valid when every document fits, and renders nothing', async () => {
    const deps = makeDeps();
    const response = await handleValidate(
      validateRequest({ documents: { 'blog/a': {} } }),
      deps,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ valid: true });
    expect(deps.renderPage).not.toHaveBeenCalled();
    expect(deps.validate).toHaveBeenCalledOnce();
  });

  it('hands the keys beyond the build of the request body to the check', async () => {
    const seen: OverlayContext['unbuilt'][] = [];
    const deps = makeDeps({
      validate: async (context) => {
        seen.push(context.unbuilt);
        return [];
      },
    });
    await handleValidate(
      validateRequest({
        documents: {},
        unbuilt: { added: ['blog/new'], removed: ['blog/a'] },
      }),
      deps,
    );
    await handleValidate(validateRequest({ documents: {} }), deps);
    expect(seen).toStrictEqual([
      { added: new Set(['blog/new']), removed: new Set(['blog/a']) },
      { added: new Set(), removed: new Set() },
    ]);
  });

  it.each([
    'blog/new',
    {},
    { added: [] },
    { added: [1], removed: [] },
    { added: [], removed: 'blog/a' },
  ])('400 for "unbuilt" of %j', async (unbuilt) => {
    const response = await handleValidate(
      validateRequest({ documents: {}, unbuilt }),
      makeDeps(),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toBe(
      '"unbuilt" must list added and removed keys',
    );
  });

  it('422 with the errors', async () => {
    const errors = [
      {
        key: 'blog/a',
        path: ['title'],
        message: 'required',
        kind: 'invalid' as const,
      },
    ];
    const deps = makeDeps({ validate: async () => errors });
    const response = await handleValidate(
      validateRequest({ documents: { 'blog/a': {} } }),
      deps,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors,
    });
  });

  it('shares the guard and the envelope checks with render', async () => {
    const deps = makeDeps();
    expect((await handleValidate(validateRequest({}), deps)).status).toBe(400);
    expect((await handleValidate(validateRequest([]), deps)).status).toBe(400);
  });
});

// -- Failure paths and details -------------------------------------------------

const draftError = () =>
  new DraftError('blog/a', [
    { path: ['title'], message: 'required', kind: 'invalid' },
  ]);
/** An error whose `cause` chain holds `inner` after `depth` wrappers. */
const wrapped = (inner: unknown, depth: number) => {
  let error = inner;
  for (let i = 0; i < depth; i++)
    error = Object.assign(new Error(`wrapper ${i}`), { cause: error });
  return error;
};
const failingRender = (error: unknown) =>
  makeDeps({ renderPage: async () => Promise.reject(error) });

describe('handleRender: how far down a cause chain a DraftError is found', () => {
  it.each([0, 1, 2, 3, 4])('finds it under %i wrappers', async (depth) => {
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(wrapped(draftError(), depth)),
    );
    expect(response.status).toBe(422);
  });

  it('gives up after five errors in the chain', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(wrapped(draftError(), 5)),
    );
    expect(response.status).toBe(500);
  });

  it('stops at an error without a cause', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(wrapped(new Error('plain'), 2)),
    );
    expect(response.status).toBe(500);
  });
});

describe('handleRender: the failure answers', () => {
  it('uses the issues of the error when validating again fails', async () => {
    const deps = makeDeps({
      renderPage: async () => Promise.reject(draftError()),
      validate: async () => Promise.reject(new Error('validate broke')),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: [
        {
          key: 'blog/a',
          path: ['title'],
          message: 'required',
          kind: 'invalid',
        },
      ],
    });
  });

  it('validates again inside the overlay of the request', async () => {
    let seen: unknown;
    const deps = makeDeps({
      renderPage: async () => Promise.reject(draftError()),
      validate: async () => {
        seen = currentOverlay()?.documents;
        return [];
      },
    });
    await handleRender(post({ documents: { x: 1 } }), deps);
    expect(seen).toEqual({ x: 1 });
  });

  it('answers 422 as JSON that is not cached', async () => {
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(draftError()),
    );
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 500 with the message, and logs the error with the path', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('component broke');
    const response = await handleRender(
      post({ documents: {} }, { path: '/blog/x' }),
      failingRender(error),
    );
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Page render failed: component broke');
    expect(log).toHaveBeenCalledWith(
      '[preview] render of "/blog/x" failed:',
      error,
    );
  });

  it('answers 500 with one line, without secrets and folders, and logs the whole error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.PREVIEW_TOKEN_SECRET = 'very-secret-value';
    const error = new Error(
      `cannot read ${process.cwd()}/a.json with very-secret-value\n    at more`,
    );
    try {
      const response = await handleRender(
        post({ documents: {} }),
        failingRender(error),
      );
      expect(await response.text()).toBe(
        'Page render failed: cannot read ./a.json with ***',
      );
    } finally {
      delete process.env.PREVIEW_TOKEN_SECRET;
    }
    expect(log).toHaveBeenCalledWith(expect.any(String), error);
  });

  it.each([
    ['a string', 'boom', 'boom'],
    ['null', null, 'null'],
    ['a number', 42, '42'],
  ])('answers 500 when %s was thrown', async (_name, thrown, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(thrown),
    );
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(`Page render failed: ${message}`);
  });

  it('answers 404 with the message of the error, as plain text', async () => {
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(new NotFoundError('/nope')),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(new NotFoundError('/nope').message);
  });
});

describe('handleRender: request checks', () => {
  it('says what is wrong with the body and with the path', async () => {
    const deps = makeDeps();
    const notJson = await handleRender(post('{not json'), deps);
    expect(await notJson.text()).toBe('Body must be JSON');
    const badPath = await handleRender(
      post({ documents: {} }, { path: 'blog' }),
      deps,
    );
    expect(await badPath.text()).toBe(
      'Query "path" must be a URL path starting with "/"',
    );
  });

  it('accepts paths that start with one slash, also with //inside, and refuses an empty one', async () => {
    const deps = makeDeps();
    expect(
      (await handleRender(post({ documents: {} }, { path: '/a//b' }), deps))
        .status,
    ).toBe(200);
    expect(
      (await handleRender(post({ documents: {} }, { path: '/' }), deps)).status,
    ).toBe(200);
    expect(
      (await handleRender(post({ documents: {} }, { path: '' }), deps)).status,
    ).toBe(400);
    expect(
      (await handleRender(post({ documents: {} }, { path: '/\\evil' }), deps))
        .status,
    ).toBe(200);
  });

  it('accepts JSON with a charset', async () => {
    const response = await handleRender(
      post({ documents: {} }, { type: 'application/json; charset=utf-8' }),
      makeDeps(),
    );
    expect(response.status).toBe(200);
  });

  it('answers 403 "Forbidden" and 404 "Not Found" from the guard', async () => {
    const deps = makeDeps();
    const cross = await handleRender(
      post({ documents: {} }, { headers: { 'sec-fetch-site': 'cross-site' } }),
      deps,
    );
    expect(await cross.text()).toBe('Forbidden');
    const other = await handleRender(
      post({ documents: {} }, { type: 'text/plain' }),
      deps,
    );
    expect(await other.text()).toBe('Not Found');
  });

  it('gives the page the media map of the request', async () => {
    let media: unknown;
    const deps = makeDeps({
      renderPage: async () => {
        media = currentOverlay()?.media;
        return page;
      },
    });
    const entry = {
      url: '/__preview-media/a.png',
      width: 2,
      height: 3,
      format: 'png',
    };
    await handleRender(
      post({ documents: {}, media: { 'a.png': entry } }),
      deps,
    );
    expect(media).toEqual({ 'a.png': entry });
  });
});

describe('handleRender: the answer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('rounds the render time to one decimal', async () => {
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValueOnce(100).mockReturnValueOnce(112.36);
    const body = await (
      await handleRender(post({ documents: {} }), makeDeps())
    ).json();
    expect(body.renderMs).toBe(12.4);
  });

  it('measures from before the render to after it', async () => {
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValueOnce(5).mockReturnValueOnce(7);
    const body = await (
      await handleRender(post({ documents: {} }), makeDeps())
    ).json();
    expect(body.renderMs).toBe(2);
  });

  it('gives the timings of the page with one decimal', async () => {
    const deps = makeDeps({
      renderPage: async () => ({ ...page, pathsMs: 1.26, renderMs: 20 }),
    });
    const response = await handleRender(post({ documents: {} }), deps);
    expect(response.headers.get('server-timing')).toBe(
      'paths;dur=1.3, render;dur=20.0',
    );
    expect(response.headers.get('content-type')).toBe('application/json');
  });

  it('sorts the limits', async () => {
    const deps = makeDeps({
      renderPage: async () => {
        for (const limit of [
          'mdx-body',
          'code-language:ruby',
          'code-language:cpp',
        ])
          currentOverlay()!.limits.add(limit as never);
        return page;
      },
    });
    const body = await (
      await handleRender(post({ documents: {} }), deps)
    ).json();
    expect(body.limits).toEqual([
      'code-language:cpp',
      'code-language:ruby',
      'mdx-body',
    ]);
  });

  it('lists no documents when the page read none and there is no built list', async () => {
    const deps = makeDeps({ builtDocuments: () => undefined });
    const body = await (
      await handleRender(post({ documents: { 'blog/new': {} } }), deps)
    ).json();
    expect(body.documents).toEqual([]);
  });

  it('has an empty limits list when the page hit none', async () => {
    const body = await (
      await handleRender(post({ documents: {} }), makeDeps())
    ).json();
    expect(body.limits).toEqual([]);
  });
});

describe('handleValidate: failures and answers', () => {
  const validateRequest = (body: unknown) =>
    new Request('http://x/__preview/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('answers 500 with the message and logs the error when validating throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('schema broke');
    const deps = makeDeps({ validate: async () => Promise.reject(error) });
    const response = await handleValidate(
      validateRequest({ documents: {} }),
      deps,
    );
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Validation failed: schema broke');
    expect(log).toHaveBeenCalledWith('[preview] validation failed:', error);
  });

  it('answers 500 with one line, without secrets and folders, and logs the whole error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.PREVIEW_TOKEN_SECRET = 'very-secret-value';
    const error = new Error(
      `cannot read ${process.cwd()}/a.json with very-secret-value\n    at more`,
    );
    try {
      const response = await handleValidate(
        validateRequest({ documents: {} }),
        makeDeps({ validate: async () => Promise.reject(error) }),
      );
      expect(response.status).toBe(500);
      expect(await response.text()).toBe(
        'Validation failed: cannot read ./a.json with ***',
      );
    } finally {
      delete process.env.PREVIEW_TOKEN_SECRET;
    }
    expect(log).toHaveBeenCalledWith('[preview] validation failed:', error);
  });

  it('answers 500 also when something that is not an Error was thrown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const deps = makeDeps({ validate: async () => Promise.reject('nope') });
    const response = await handleValidate(
      validateRequest({ documents: {} }),
      deps,
    );
    expect(await response.text()).toBe('Validation failed: nope');
  });

  it('validates the documents of the request, inside its overlay', async () => {
    let seen: unknown;
    const deps = makeDeps({
      validate: async (context) => {
        seen = [currentOverlay()?.documents, context.documents];
        return [];
      },
    });
    await handleValidate(validateRequest({ documents: { a: 1 } }), deps);
    expect(seen).toEqual([{ a: 1 }, { a: 1 }]);
  });

  it('answers JSON that is not cached', async () => {
    const ok = await handleValidate(
      validateRequest({ documents: {} }),
      makeDeps(),
    );
    expect(ok.headers.get('content-type')).toBe('application/json');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    const bad = await handleValidate(
      validateRequest({ documents: {} }),
      makeDeps({
        validate: async () => [
          { key: 'a', path: [], message: 'm', kind: 'invalid' },
        ],
      }),
    );
    expect(bad.headers.get('content-type')).toBe('application/json');
  });

  it('says "Body must be JSON" for a body that is not JSON', async () => {
    const request = new Request('http://x/__preview/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    const response = await handleValidate(request, makeDeps());
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Body must be JSON');
  });
});

// -- Body cap ------------------------------------------------------------

const CAP_ROUTES = [
  ['render', handleRender],
  ['validate', handleValidate],
] as const;

/** A JSON envelope of exactly `bytes` bytes (ASCII, so characters are bytes). */
function jsonOfSize(bytes: number): string {
  const head = '{"documents":{},"pad":"';
  const tail = '"}';
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
}

/** The same text as a stream of 1 MiB chunks, so no Content-Length is implied. */
function streamed(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const chunk = 1024 * 1024;
  return new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += chunk)
        controller.enqueue(bytes.slice(at, at + chunk));
      controller.close();
    },
  });
}

const capRequest = (
  route: string,
  body: BodyInit,
  headers: Record<string, string> = {},
) =>
  new Request(`http://x/__preview/${route}?path=%2F`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
    duplex: 'half',
  } as RequestInit);

describe.each(CAP_ROUTES)('%s: body cap', (route, handle) => {
  afterEach(() => vi.restoreAllMocks());

  it('accepts a body of exactly MAX_BODY_BYTES', async () => {
    const deps = makeDeps();
    const response = await handle(
      capRequest(route, jsonOfSize(MAX_BODY_BYTES)),
      deps,
    );
    expect(response.status).toBe(200);
  });

  it('answers 413 to one byte more, without parsing the body', async () => {
    const deps = makeDeps();
    const parse = vi.spyOn(JSON, 'parse');
    const response = await handle(
      capRequest(route, jsonOfSize(MAX_BODY_BYTES + 1)),
      deps,
    );
    expect(response.status).toBe(413);
    expect(await response.text()).toBe(
      `Body must be at most ${MAX_BODY_BYTES} bytes`,
    );
    expect(parse).not.toHaveBeenCalled();
    expect(deps.renderPage).not.toHaveBeenCalled();
    expect(deps.validate).not.toHaveBeenCalled();
  });

  it('answers 413 from a Content-Length over the cap, before reading the body', async () => {
    const deps = makeDeps();
    const parse = vi.spyOn(JSON, 'parse');
    const response = await handle(
      capRequest(route, '{"documents":{}}', {
        'content-length': String(MAX_BODY_BYTES + 1),
      }),
      deps,
    );
    expect(response.status).toBe(413);
    expect(parse).not.toHaveBeenCalled();
  });

  it('counts the stream when Content-Length is false and answers 413', async () => {
    const deps = makeDeps();
    const response = await handle(
      capRequest(route, streamed(jsonOfSize(MAX_BODY_BYTES + 1)), {
        'content-length': '2',
      }),
      deps,
    );
    expect(response.status).toBe(413);
    expect(deps.renderPage).not.toHaveBeenCalled();
    expect(deps.validate).not.toHaveBeenCalled();
  });

  it('counts the stream when Content-Length is missing and answers 413', async () => {
    const deps = makeDeps();
    const response = await handle(
      capRequest(route, streamed(jsonOfSize(MAX_BODY_BYTES + 1))),
      deps,
    );
    expect(response.status).toBe(413);
    expect(deps.renderPage).not.toHaveBeenCalled();
    expect(deps.validate).not.toHaveBeenCalled();
  });

  it('accepts a streamed body of exactly MAX_BODY_BYTES (near miss)', async () => {
    const response = await handle(
      capRequest(route, streamed(jsonOfSize(MAX_BODY_BYTES))),
      makeDeps(),
    );
    expect(response.status).toBe(200);
  });

  it('says "Body must be JSON" when the body stream fails', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new Error('client went away'));
      },
    });
    const response = await handle(capRequest(route, broken), makeDeps());
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Body must be JSON');
  });
});

// -- The kind of each 422 error -----------------------------

describe('the kind of each 422 error', () => {
  it('answers an error with no kind as invalid, and keeps a kind it has', async () => {
    const errors = [
      { key: 'blog/a', path: ['title'], message: 'Required' },
      { key: 'blog/a', path: [], message: 'boom', kind: 'refinement-threw' },
    ] as unknown as ValidationError[];
    const deps = makeDeps({ validate: async () => errors });
    const response = await handleValidate(
      validateRequest({ documents: {} }),
      deps,
    );
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: [
        {
          key: 'blog/a',
          path: ['title'],
          message: 'Required',
          kind: 'invalid',
        },
        { key: 'blog/a', path: [], message: 'boom', kind: 'refinement-threw' },
      ],
    });
  });

  const validateRequest = (body: unknown) =>
    new Request('http://x/__preview/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('a refinement that threw is kind refinement-threw on the validate route, 422', async () => {
    const errors = [
      {
        key: 'blog/a',
        path: [],
        message: 'refinement blew up',
        kind: 'refinement-threw' as const,
      },
    ];
    const response = await handleValidate(
      validateRequest({ documents: { 'blog/a': {} } }),
      makeDeps({ validate: async () => errors }),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors,
    });
  });

  it('a refinement that threw is kind refinement-threw on the render route, 422', async () => {
    const draft = new DraftError('blog/a', [
      { path: [], message: 'refinement blew up', kind: 'refinement-threw' },
    ]);
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(draft),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: [
        {
          key: 'blog/a',
          path: [],
          message: 'refinement blew up',
          kind: 'refinement-threw',
        },
      ],
    });
  });

  it('a schema that rejects the value is kind invalid on the render route, 422', async () => {
    const draft = new DraftError('blog/a', [
      { path: ['title'], message: 'Required', kind: 'invalid' },
    ]);
    const response = await handleRender(
      post({ documents: {} }),
      failingRender(draft),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors: [
        {
          key: 'blog/a',
          path: ['title'],
          message: 'Required',
          kind: 'invalid',
        },
      ],
    });
  });

  it('a schema that rejects the value is kind invalid on the validate route, 422', async () => {
    const errors = [
      {
        key: 'blog/a',
        path: ['title'],
        message: 'Required',
        kind: 'invalid' as const,
      },
    ];
    const response = await handleValidate(
      validateRequest({ documents: { 'blog/a': {} } }),
      makeDeps({ validate: async () => errors }),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Unsaved changes do not fit the schema',
      errors,
    });
  });
});

describe('a probe render of JSON data', () => {
  const KEY = 'data:src/config/menu.json';
  const file = { name: 'Home', base: 'Site' };
  const menu = proxyData(KEY, file);
  const deps = makeDeps({
    renderPage: vi.fn(async () => ({
      ...page,
      html: `<p>${menu.name}</p><p>${menu.base}</p>`,
    })),
    probeSetup: () => ({ buildTimeFields: { [KEY]: ['base'] } }),
  });
  const answer = async (probe?: unknown) =>
    (
      await handleRender(
        post({ documents: {}, ...(probe === undefined ? {} : { probe }) }),
        deps,
      )
    ).json();

  it('answers the tokens and names the skipped fields', async () => {
    const body = await answer(true);
    expect(body.html).toBe('<p>Home xcms1x</p><p>Site</p>');
    expect(body.probe).toStrictEqual({
      tokens: { xcms1x: { document: KEY, path: ['name'], kind: 'string' } },
      capped: false,
      skipped: { [KEY]: [['base'], ['name']] },
    });
  });

  it('with json: false leaves every value and names every field', async () => {
    const body = await answer({ json: false });
    expect(body.html).toBe('<p>Home</p><p>Site</p>');
    expect(body.probe).toStrictEqual({
      tokens: {},
      capped: false,
      skipped: { [KEY]: [['name'], ['base']] },
    });
  });

  it('gives an excluded field no token and names it as skipped', async () => {
    const body = await answer({ exclude: { [KEY]: [['name']] } });
    expect(body.html).toBe('<p>Home</p><p>Site</p>');
    expect(body.probe).toStrictEqual({
      tokens: {},
      capped: false,
      skipped: { [KEY]: [['name'], ['base']] },
    });
  });

  it('options without json give tokens', async () => {
    expect((await answer({})).html).toContain('xcms1x');
  });

  it('renders at the same time keep their own tokens and options', async () => {
    const [plain, full, bare] = await Promise.all([
      answer(),
      answer(true),
      answer({ json: false }),
    ]);
    expect(plain.html).toBe('<p>Home</p><p>Site</p>');
    expect(plain).not.toHaveProperty('probe');
    expect(full.html).toContain('Home xcms1x');
    expect(bare.probe.tokens).toEqual({});
  });
});

describe('a marker render that fails on a marked value', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const KEY = 'data:src/config/shop.json';

  /** A page that shows every value of a data file's group, and fails on each of its `codes` whose value is no currency
   *  code. A group, since a text at the root of a data file is also named as skipped. */
  function site(codes: readonly string[]) {
    const file = {
      shop: Object.fromEntries([
        ['title', 'Home'],
        ...codes.map((name) => [name, 'EUR']),
        ['note', 'Hello'],
      ]) as Record<string, string>,
    };
    const data = proxyData(KEY, file);
    const renderPage = vi.fn(async () => {
      const shop = data.shop;
      for (const name of codes)
        new Intl.NumberFormat('en', {
          style: 'currency',
          currency: shop[name] as string,
        });
      return { ...page, html: `<p>${shop.title}</p><p>${shop.note}</p>` };
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    return { deps: makeDeps({ renderPage }), renderPage, warn, error };
  }

  const marked = async (deps: HandlerDeps, probe: unknown = true) => {
    const response = await handleRender(
      post({ documents: {}, probe }, { path: '/shop' }),
      deps,
    );
    return response;
  };

  /** The fields that got a marker, by name. */
  const namesOf = (tokens: Record<string, { path: string[] }>) =>
    Object.values(tokens).map(({ path }) => path[1]);

  it('leaves the field out and renders again, with a marker on every other field', async () => {
    const { deps, renderPage, warn, error } = site(['code']);
    const response = await marked(deps);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(namesOf(body.probe.tokens)).toEqual(['title', 'note']);
    expect(body.probe.skipped).toEqual({ [KEY]: [['shop', 'code']] });
    expect(renderPage).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([
      [
        `[preview] marker render of "/shop" failed on a field's marker; rendering again without it: ${KEY} ["shop","code"]`,
      ],
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it.each([2, 5])(
    'leaves out %i breaking fields of different places, one for each render',
    async (count) => {
      const codes = Array.from({ length: count }, (_, i) => `code${i}`);
      const { deps, renderPage } = site(codes);
      const body = await (await marked(deps)).json();
      expect(namesOf(body.probe.tokens)).toEqual(['title', 'note']);
      expect(body.probe.skipped).toEqual({
        [KEY]: codes.map((name) => ['shop', name]),
      });
      expect(renderPage).toHaveBeenCalledTimes(count + 1);
    },
  );

  it('stops after five more renders and fails as a render does', async () => {
    const codes = Array.from({ length: 6 }, (_, i) => `code${i}`);
    const { deps, renderPage, warn, error } = site(codes);
    const response = await marked(deps);
    expect(response.status).toBe(500);
    expect(await response.text()).toMatch(
      /^Page render failed: Invalid currency code : EUR xcms/,
    );
    expect(renderPage).toHaveBeenCalledTimes(6);
    expect(warn).toHaveBeenCalledTimes(5);
    expect(error.mock.calls).toEqual([
      ['[preview] marker render of "/shop" failed:', expect.any(RangeError)],
    ]);
  });

  it('keeps the fields the request leaves out', async () => {
    const { deps } = site(['code']);
    const body = await (
      await marked(deps, { exclude: { [KEY]: [['shop', 'note']] } })
    ).json();
    expect(namesOf(body.probe.tokens)).toEqual(['title']);
    expect(body.probe.skipped).toEqual({
      [KEY]: [
        ['shop', 'code'],
        ['shop', 'note'],
      ],
    });
  });

  it.each([
    ['quotes no marker', new Error('Invalid time value')],
    ['quotes a marker of no field', new Error('bad xcms9x')],
  ])('renders once when the error %s', async (_name, thrown) => {
    const { warn, error } = site([]);
    const renderPage = vi.fn(async () => {
      throw thrown;
    });
    const response = await marked(makeDeps({ renderPage }));
    expect(response.status).toBe(500);
    expect(renderPage).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([
      ['[preview] marker render of "/shop" failed:', thrown],
    ]);
  });

  /** A fake clock: each render of the page takes `ms`. */
  function slow(codes: readonly string[], ms: number) {
    const made = site(codes);
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const inner = made.renderPage.getMockImplementation() as () => Promise<
      typeof page
    >;
    made.renderPage.mockImplementation(async () => {
      now += ms;
      const context = currentOverlay()!;
      replaceEntry(context.probeState!, {
        data: { title: 'Post' },
        body: undefined,
        entry: {
          schema: { type: 'object', properties: { title: { type: 'string' } } },
        },
        format: 'json',
        document: 'blog/a',
      });
      return inner();
    });
    return made;
  }

  it.each([
    [1999, 2],
    [2000, 1],
    [2500, 1],
  ])(
    'after a first render of %i ms makes %i renders in all',
    async (ms, renders) => {
      const { deps, renderPage } = slow(['code0', 'code1', 'code2'], ms);
      expect((await marked(deps)).status).toBe(500);
      expect(renderPage).toHaveBeenCalledTimes(renders);
    },
  );

  it('leaves a slow page with breaking data fields its collection positions, without data markers', async () => {
    const { deps, renderPage } = slow(['code0', 'code1', 'code2'], 1000);
    expect((await marked(deps)).status).toBe(500);
    expect(renderPage).toHaveBeenCalledTimes(2);
    const body = await (await marked(deps, { json: false })).json();
    expect(
      Object.values(body.probe.tokens).map(
        (token) => (token as { document: string }).document,
      ),
    ).toEqual(['blog/a']);
    expect(renderPage).toHaveBeenCalledTimes(3);
  });

  /** A site that reads a value once and keeps it, marker and all, as `keep` writes it. It fails on `code` until that has
   *  no marker, or on the kept value from its second render on. */
  function keeping(failOn: 'code' | 'kept', keep = (value: string) => value) {
    const file = { shop: { title: 'Home', code: 'EUR', note: 'Hello' } };
    const data = proxyData(KEY, file);
    let kept: string | undefined;
    const renderPage = vi.fn(async () => {
      kept ??= keep(data.shop.title);
      const { code, note } = data.shop;
      if (failOn === 'kept' && renderPage.mock.calls.length > 1)
        throw new Error(`bad value ${kept}`);
      new Intl.NumberFormat('en', { style: 'currency', currency: code });
      return { ...page, html: `<p>${kept}</p><p>${note}</p>` };
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return { deps: makeDeps({ renderPage }), renderPage };
  }

  const field = (name: string) => ({
    document: KEY,
    path: ['shop', name],
    kind: 'string',
  });

  it.each([
    ['as it was given', (value: string) => value, 'Home xcms1x'],
    ['in capitals', (value: string) => value.toUpperCase(), 'HOME XCMS1X'],
  ])(
    'gives a marker the site kept %s its field back, after numbering the next attempt past it',
    async (_name, keep, shown) => {
      const { deps } = keeping('code', keep);
      const body = await (await marked(deps)).json();
      expect(body.html).toContain(shown);
      // The first attempt gave the markers 1 to 3, and the page shows only the first: 2 and 3 are left out.
      expect(body.probe.tokens).toEqual({
        xcms1x: field('title'),
        xcms4x: field('title'),
        xcms5x: field('note'),
      });
    },
  );

  it('answers a marker render that succeeds at once with its own markers and no more', async () => {
    const { deps } = site([]);
    const body = await (await marked(deps)).json();
    expect(body.probe).toEqual({
      tokens: {
        xcms1x: { document: KEY, path: ['shop', 'title'], kind: 'string' },
        xcms2x: { document: KEY, path: ['shop', 'note'], kind: 'string' },
      },
      capped: false,
    });
  });

  it('does not try again for an error that quotes a marker of an earlier attempt', async () => {
    const { deps, renderPage } = keeping('kept');
    expect((await marked(deps)).status).toBe(500);
    expect(renderPage).toHaveBeenCalledTimes(2);
  });

  it('does not run a normal render again', async () => {
    const { error } = site([]);
    const thrown = new Error('bad xcms1x');
    const renderPage = vi.fn(async () => {
      throw thrown;
    });
    const response = await handleRender(
      post({ documents: {} }, { path: '/shop' }),
      makeDeps({ renderPage }),
    );
    expect(response.status).toBe(500);
    expect(renderPage).toHaveBeenCalledTimes(1);
    expect(error.mock.calls).toEqual([
      ['[preview] render of "/shop" failed:', thrown],
    ]);
  });
});

describe('a marker render of a page with several fields that break it', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const GUIDE = 'data:src/data/guide.json';
  const ITEMS = [0, 1, 2, 3, 4, 5, 6, 7];
  const draw = (symbol: unknown) => {
    if (symbol !== 'peak') throw new Error(`Unknown symbol "${symbol}"`);
    return '<svg></svg>';
  };

  /** A trail guide: `lists` lists of eight stops in a data file, and `walks` entries of a collection. Each shows its
   *  name and draws its symbol, which fails on a marker; a symbol that `drawn` leaves out is shown as text. */
  function guide({
    lists = 1,
    walks = 0,
    drawn = (_list: number, _item: number): boolean => true,
  } = {}) {
    const stops = () =>
      ITEMS.map((i) => ({ name: `Stop ${i}`, symbol: 'peak' }));
    const data = proxyData(GUIDE, {
      area: Object.fromEntries(
        Array.from({ length: lists }, (_, list) => [`list${list}`, stops()]),
      ),
    });
    const renderPage = vi.fn(async () => {
      const probe = currentOverlay()!.probeState!;
      const entries = ITEMS.slice(0, walks).map(
        (i) =>
          replaceEntry(probe, {
            data: { name: `Walk ${i}`, symbol: 'peak' },
            body: undefined,
            entry: {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  symbol: { type: 'string' },
                },
              },
            },
            format: 'json',
            document: `walks/w${i}`,
          }).data as { name: string; symbol: string },
      );
      const html = [
        ...Object.values(data.area).flatMap((items, list) =>
          items.map(
            (stop, item) =>
              `<li>${drawn(list, item) ? draw(stop.symbol) : stop.symbol}${stop.name}</li>`,
          ),
        ),
        ...entries.map((walk) => `<li>${draw(walk.symbol)}${walk.name}</li>`),
      ].join('');
      return { ...page, html };
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return { deps: makeDeps({ renderPage }), renderPage, warn };
  }

  const marked = (deps: HandlerDeps) =>
    handleRender(
      post({ documents: {}, probe: true }, { path: '/guide' }),
      deps,
    );

  /** The fields whose marker the page shows, each as its document and path. */
  const shownIn = (body: {
    html: string;
    probe: { tokens: Record<string, { document: string; path: unknown[] }> };
  }) =>
    Object.entries(body.probe.tokens)
      .filter(([token]) => body.html.includes(token))
      .map(([, { document, path }]) => `${document} ${path.join('.')}`)
      .sort();

  const names = (list: number) =>
    ITEMS.map((i) => `${GUIDE} area.list${list}.${i}.name`);
  const symbols = (list: number, items = ITEMS) =>
    items.map((i) => `${GUIDE} area.list${list}.${i}.symbol`);

  it('leaves out one breaking field of a list by itself, and its siblings keep their positions', async () => {
    const { deps, renderPage } = guide({ drawn: (_, item) => item === 3 });
    const body = await (await marked(deps)).json();
    expect(renderPage).toHaveBeenCalledTimes(2);
    expect(shownIn(body)).toEqual(
      [...names(0), ...symbols(0, [0, 1, 2, 4, 5, 6, 7])].sort(),
    );
    expect(body.probe.skipped).toEqual({
      [GUIDE]: [['area', 'list0', 3, 'symbol']],
    });
  });

  it('leaves out the whole place at its second failure', async () => {
    const { deps, renderPage, warn } = guide();
    const body = await (await marked(deps)).json();
    expect(renderPage).toHaveBeenCalledTimes(3);
    expect(shownIn(body)).toEqual(names(0).sort());
    expect(body.probe.skipped).toEqual({
      [GUIDE]: ITEMS.map((i) => ['area', 'list0', i, 'symbol']),
    });
    expect(warn.mock.calls).toEqual([
      [
        `[preview] marker render of "/guide" failed on a field's marker; rendering again without it: ${GUIDE} ["area","list0",0,"symbol"]`,
      ],
      [
        `[preview] marker render of "/guide" failed on a field's marker; rendering again without any marker at its place in the schema: ${GUIDE} ["area","list0",1,"symbol"]`,
      ],
    ]);
  });

  it('fits two places with many breaking fields each, one of them over the entries of a collection', async () => {
    const { deps, renderPage } = guide({ walks: 8 });
    const body = await (await marked(deps)).json();
    expect(renderPage).toHaveBeenCalledTimes(4);
    expect(shownIn(body)).toEqual(
      [...names(0), ...ITEMS.map((i) => `walks/w${i} name`)].sort(),
    );
    expect(body.probe.skipped).toEqual({
      [GUIDE]: ITEMS.map((i) => ['area', 'list0', i, 'symbol']),
      ...Object.fromEntries(ITEMS.map((i) => [`walks/w${i}`, [['symbol']]])),
    });
  });

  it.each([
    [2, 4],
    [3, 5],
    [4, 6],
  ])(
    'fits %i places with many breaking fields in %i renders',
    async (lists, renders) => {
      const { deps, renderPage } = guide({ lists });
      expect((await marked(deps)).status).toBe(200);
      expect(renderPage).toHaveBeenCalledTimes(renders);
    },
  );

  it('fails as a render does with more breaking places than the renders allow', async () => {
    const { deps, renderPage } = guide({ lists: 5 });
    const response = await marked(deps);
    expect(response.status).toBe(500);
    expect(await response.text()).toMatch(
      /^Page render failed: Unknown symbol "peak xcms[0-9a-z]+x"$/,
    );
    expect(renderPage).toHaveBeenCalledTimes(6);
  });

  it('leaves out one field by itself twice, and from the third render on the whole place at once', async () => {
    const { deps, renderPage } = guide({
      lists: 3,
      drawn: (_, item) => item === 3,
    });
    const body = await (await marked(deps)).json();
    expect(renderPage).toHaveBeenCalledTimes(4);
    expect(body.probe.skipped).toEqual({
      [GUIDE]: [
        ['area', 'list0', 3, 'symbol'],
        ['area', 'list1', 3, 'symbol'],
        ...ITEMS.map((i) => ['area', 'list2', i, 'symbol']),
      ],
    });
  });
});

describe('handleRender: the document of the address book', () => {
  const booked = { route: '/', document: 'blog/a', rule: 'read' };

  it('answers it, without the route, for the route that listed the address', async () => {
    const response = await handleRender(
      post({ documents: {}, booked }),
      makeDeps(),
    );
    expect((await response.json()).own).toStrictEqual({
      document: 'blog/a',
      rule: 'read',
    });
  });

  it('leaves it when another route answers the address', async () => {
    const response = await handleRender(
      post({ documents: {}, booked: { ...booked, route: '/[...slug]' } }),
      makeDeps(),
    );
    expect(await response.json()).not.toHaveProperty('own');
  });
});

describe('a marker render of a page whose address is made from a value', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const KEY = 'data:src/config/topics.json';

  /** The route of a site's topic pages, rendered by the real renderPage: one address per topic of a data file, as `write`
   *  makes it, for which the page shows its heading. */
  function site(write: (topic: string) => string) {
    const data = proxyData(KEY, {
      page: { heading: 'Topics', topics: ['Green tea', 'Ink'] },
    });
    const deps: RenderPageDeps = {
      routes: [
        {
          pattern: '/topics/[topic]',
          component: 'src/pages/topics/[topic].astro',
          type: 'page',
          dynamic: true,
          params: ['topic'],
          restParams: [],
          hasStaticPaths: true,
        },
      ],
      rules: { base: '/', trailingSlash: 'ignore' },
      loadPage: async () => ({
        default: 'topics',
        getStaticPaths: () =>
          data.page.topics.map((topic) => ({
            params: { topic: write(topic) },
          })),
      }),
      renderToString: async () => `<h1>${data.page.heading}</h1>`,
    };
    const run = vi.fn((url: URL) => renderPage(deps, url));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    return { deps: makeDeps({ renderPage: run }), run, warn };
  }

  const marked = (deps: HandlerDeps, path: string, probe: unknown = true) =>
    handleRender(
      post({ documents: {}, ...(probe === false ? {} : { probe }) }, { path }),
      deps,
    );

  const slug = (topic: string) => topic.toLowerCase().replaceAll(' ', '-');

  it('renders again without any marker at the places of the address, and keeps the others', async () => {
    const { deps, run, warn } = site(slug);
    const response = await marked(deps, '/topics/green-tea');
    expect(response.status).toBe(200);
    const body = await response.json();
    // The first attempt gave the markers 1 to 3.
    expect(body.probe.tokens).toEqual({
      xcms4x: { document: KEY, path: ['page', 'heading'], kind: 'string' },
    });
    expect(body.probe.skipped).toEqual({
      [KEY]: [
        ['page', 'topics', 0],
        ['page', 'topics', 1],
      ],
    });
    expect(body.html).toBe('<h1>Topics xcms4x</h1>');
    expect(run).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([
      [
        `[preview] marker render of "/topics/green-tea" found no page, as an address is made from a value; rendering again without any marker at these places in the schema: ["${KEY}",["page","topics",null]]`,
      ],
    ]);
  });

  it.each([
    ['as it is', (topic: string) => topic],
    ['in capitals', (topic: string) => topic.toUpperCase()],
    ['escaped for a URL', (topic: string) => encodeURIComponent(topic)],
    [
      'as a slug that splits it at its digits',
      (topic: string) => topic.replace(/\d+/g, '-$&-'),
    ],
  ])('finds the marker in a value written %s', async (_name, write) => {
    const { deps, run } = site(write);
    const path = `/topics/${encodeURIComponent(write('Ink'))}`;
    expect((await marked(deps, path)).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'the marker is cut short',
      (topic: string) => topic.slice(0, -1),
      'Green tea',
      true,
    ],
    ['no path holds a marker', () => 'other', 'green-tea', true],
    ['it is a normal render', slug, 'missing', false],
  ])(
    'answers 404 after one render when %s',
    async (_name, write, last, probe) => {
      const { deps, run, warn } = site(write);
      const response = await marked(
        deps,
        `/topics/${encodeURIComponent(last)}`,
        probe,
      );
      expect(response.status).toBe(404);
      expect(run).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  /** A page that is never found: its paths hold the first marker of the attempt, a field of a collection of its own. The
   *  first `failures` attempts fail on that marker before. */
  function lost(failures = 0) {
    const run = vi.fn(async () => {
      const probe = currentOverlay()!.probeState!;
      replaceEntry(probe, {
        data: { title: 'Post' },
        body: undefined,
        entry: {
          schema: { type: 'object', properties: { title: { type: 'string' } } },
        },
        format: 'json',
        document: `posts${run.mock.calls.length}/a`,
      });
      const marker = [...probe.entries.keys()][0] ?? 'none';
      if (run.mock.calls.length <= failures) throw new Error(`bad ${marker}`);
      throw new NotFoundError('/post', [marker]);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    return { deps: makeDeps({ renderPage: run }), run, warn };
  }

  it('leaves the markers of the addresses out once, and then answers 404', async () => {
    // A site that keeps its paths with the markers of an earlier render gives them again.
    const data = proxyData(KEY, { page: { heading: 'Topics' } });
    let kept: string | undefined;
    const run = vi.fn(async () => {
      kept ??= data.page.heading;
      throw new NotFoundError('/topics/x', [kept]);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await marked(makeDeps({ renderPage: run }), '/topics/x');
    expect(response.status).toBe(404);
    expect(run).toHaveBeenCalledTimes(2);

    // Also when the second attempt's paths hold a marker of its own.
    const fresh = lost();
    expect((await marked(fresh.deps, '/post')).status).toBe(404);
    expect(fresh.run).toHaveBeenCalledTimes(2);
  });

  it.each([
    [4, 6],
    [5, 6],
  ])(
    'counts it among the renders run again: after %i failures on a field, %i renders in all',
    async (failures, renders) => {
      vi.spyOn(performance, 'now').mockReturnValue(0);
      const { deps, run } = lost(failures);
      expect((await marked(deps, '/post')).status).toBe(404);
      expect(run).toHaveBeenCalledTimes(renders);
    },
  );

  it.each([
    [1999, 2],
    [2000, 1],
  ])(
    'after a first render of %i ms makes %i renders in all',
    async (ms, renders) => {
      const { deps, run } = lost();
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const inner = run.getMockImplementation()!;
      run.mockImplementation(async () => {
        now += ms;
        return inner();
      });
      expect((await marked(deps, '/post')).status).toBe(404);
      expect(run).toHaveBeenCalledTimes(renders);
    },
  );
});

describe('a render that says which documents the page shows', () => {
  const mark = (title: string, document: string) =>
    replaceEntry(currentOverlay()!.probeState!, {
      data: { title },
      body: undefined,
      entry: {
        schema: { type: 'object', properties: { title: { type: 'string' } } },
      },
      format: 'json',
      document,
    }).data as { title: string };

  const deps = () =>
    makeDeps({
      renderPage: vi.fn(async () => {
        const state = currentOverlay()!.probeState!;
        const drawn = mark('Drawn words', 'quote/a');
        mark('Unused words', 'quote/b');
        return {
          ...page,
          html: `<body><p>${state.values === undefined ? drawn.title : 'Drawn words'}</p></body>`,
        };
      }),
    });

  it('by the markers in the body of a marker render', async () => {
    const response = await handleRender(
      post({ documents: {}, probe: true, shows: true }),
      deps(),
    );
    const body = await response.json();
    expect(body.shows).toStrictEqual(['quote/a']);
    expect(Object.keys(body.probe.tokens)).toStrictEqual(['xcms1x', 'xcms2x']);
  });

  it('by the values of a render that records them, with no probe in the answer', async () => {
    const response = await handleRender(
      post({ documents: {}, shows: true }),
      deps(),
    );
    const body = await response.json();
    expect(body.shows).toStrictEqual(['quote/a']);
    expect(body).not.toHaveProperty('probe');
  });

  it('by the values of only the fields the request names', async () => {
    const shows = async (only: unknown) => {
      const response = await handleRender(
        post({ documents: {}, shows: true, only }),
        deps(),
      );
      return (await response.json()).shows;
    };
    expect(await shows({ 'quote/a': [['title']] })).toStrictEqual(['quote/a']);
    expect(await shows({ 'quote/a': [['other']] })).toStrictEqual([]);
  });

  it('not by a marker the page rejects: the field is left out and named as skipped', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rejecting = makeDeps({
      renderPage: vi.fn(async () => {
        const { title } = mark('Drawn words', 'quote/a');
        if (title !== 'Drawn words') throw new Error(`Unknown name: ${title}`);
        return { ...page, html: `<body><p>${title}</p></body>` };
      }),
    });
    const response = await handleRender(
      post({ documents: {}, probe: true, shows: true }),
      rejecting,
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.shows).toStrictEqual([]);
    expect(body.probe).toMatchObject({
      capped: false,
      skipped: { 'quote/a': [['title']] },
    });
  });

  it('not by any marker at a place of the schema that is left out whole, and names each field there', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rejecting = makeDeps({
      renderPage: vi.fn(async () => {
        const titles = [
          mark('Drawn words', 'quote/a').title,
          mark('Other words', 'quote/b').title,
        ];
        const marked = titles.find((title) => title.includes('xcms'));
        if (marked !== undefined) throw new Error(`Unknown name: ${marked}`);
        return { ...page, html: `<body><p>${titles.join(' ')}</p></body>` };
      }),
    });
    const response = await handleRender(
      post({ documents: {}, probe: true, shows: true }),
      rejecting,
    );
    const body = await response.json();
    expect(body.shows).toStrictEqual([]);
    expect(body.probe.skipped).toStrictEqual({
      'quote/a': [['title']],
      'quote/b': [['title']],
    });
  });

  it('a render that is not asked answers no such field', async () => {
    const response = await handleRender(post({ documents: {} }), makeDeps());
    expect(await response.json()).not.toHaveProperty('shows');
  });
});
