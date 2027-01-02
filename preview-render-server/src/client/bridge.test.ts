// @vitest-environment happy-dom

import {
  type PageMessage,
  PROTOCOL_VERSION,
  type RenderResponse,
} from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathWithoutPreviewToken, startBridge } from './bridge.ts';

const ORIGIN = 'http://localhost:4400';
const EDITOR = 'https://editor.example';
const PAGE =
  '<main><div data-preview-region="blocks"><p>saved</p></div></main>';

/**
 * A page inside an iframe: real DOM (happy-dom), fake parent, fetch and location.
 * `config` is the answer to `GET /__preview/config`: the origins it lists, or a
 * response or an error to give instead. Resolves once the bridge has started.
 */
async function setup(
  html = PAGE,
  config: string[] | Response | Error | Promise<Response> = [],
  location: { pathname: string; search: string; hash?: string } = {
    pathname: '/blog/blog-1',
    search: '',
  },
  debug?: boolean,
  debugFlag?: boolean,
  extra: { name?: string; state?: unknown } = {},
) {
  document.head.innerHTML = '<title>Saved</title>';
  document.body.innerHTML = html;
  const parent = { postMessage: vi.fn() };
  const fetch = vi.fn<typeof globalThis.fetch>();
  if (config instanceof Error) fetch.mockRejectedValueOnce(config);
  else if (config instanceof Promise) fetch.mockReturnValueOnce(config);
  else
    fetch.mockResolvedValueOnce(
      Array.isArray(config) ? Response.json({ editorOrigins: config }) : config,
    );
  const reload = vi.fn();
  const loc = { origin: ORIGIN, hash: '', ...location, reload };
  let routerState: unknown = extra.state ?? null;
  // replaceState moves the fake location and keeps the state, as the browser does for the same URL.
  const replaceState = vi.fn((state: unknown, _title: string, url: string) => {
    routerState = state;
    const hashAt = url.indexOf('#');
    const target = hashAt < 0 ? url : url.slice(0, hashAt);
    loc.hash = hashAt < 0 ? '' : url.slice(hashAt);
    const cut = target.indexOf('?');
    loc.pathname = cut < 0 ? target : target.slice(0, cut);
    loc.search = cut < 0 ? '' : target.slice(cut);
  });
  const win = Object.assign(new EventTarget(), {
    parent,
    document,
    DOMParser: window.DOMParser,
    MutationObserver: window.MutationObserver,
    location: loc,
    history: {
      get state() {
        return routerState;
      },
      replaceState,
    },
    name: extra.name ?? '',
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    __PREVIEW_BRIDGE_DEBUG__: debugFlag,
  }) as unknown as Window & typeof globalThis;
  const stop = await startBridge(win, fetch, debug);

  const sent = () =>
    parent.postMessage.mock.calls.map(([message]) => message as PageMessage);
  const targets = () =>
    parent.postMessage.mock.calls.map(([, target]) => target as string);
  const post = (
    data: unknown,
    { source = parent as unknown, origin = ORIGIN } = {},
  ) => {
    win.dispatchEvent(
      Object.assign(new Event('message'), { data, source, origin }),
    );
  };
  // The render requests, without the one that read the origins.
  const renders = () =>
    fetch.mock.calls.filter(([url]) => url !== '/__preview/config');
  return {
    win,
    parent,
    fetch,
    stop,
    sent,
    targets,
    post,
    renders,
    reload,
    replaceState,
  };
}

const rendered = (body: string, extra: Partial<RenderResponse> = {}) =>
  Response.json({
    html: `<!DOCTYPE html><html><head><title>Saved</title></head><body>${body}</body></html>`,
    head: { meta: [] },
    documents: ['blog/blog-1'],
    collections: [],
    limits: [],
    placeholders: [],
    renderMs: 4.2,
    ...extra,
  } satisfies RenderResponse);
const draft = (
  documents: Record<string, unknown> = {},
  media: Record<string, unknown> = {},
) => ({ type: 'preview:draft', protocol: PROTOCOL_VERSION, documents, media });
const region = () => document.querySelector('[data-preview-region="blocks"]')!;
const blocks = (inner: string) =>
  `<main><div data-preview-region="blocks">${inner}</div></main>`;

let bridge: Awaited<ReturnType<typeof setup>>;
afterEach(() => bridge?.stop?.());

// The preview token is `preview_token`. The name `token`
// was the earlier placeholder; a site's own `token` parameter is not ours.
describe('pathWithoutPreviewToken', () => {
  it.each([
    ['/blog/blog-1?preview_token=secret&locale=en', '/blog/blog-1?locale=en'],
    ['/blog/blog-1?locale=en&preview_token=secret', '/blog/blog-1?locale=en'],
    [
      '/blog/blog-1?locale=en&preview_token=secret&page=2',
      '/blog/blog-1?locale=en&page=2',
    ],
    ['/blog/blog-1?preview_token=secret', '/blog/blog-1'],
    ['/blog/blog-1?preview_token', '/blog/blog-1'],
    ['/blog/blog-1?preview_token=', '/blog/blog-1'],
    [
      '/blog/blog-1?preview_token=a&locale=en&preview_token=b',
      '/blog/blog-1?locale=en',
    ],
    ['/blog/blog-1?&preview_token=secret&locale=en', '/blog/blog-1?locale=en'],
    ['/blog/blog-1?preview_token=secret&', '/blog/blog-1'],
    ['/blog/blog-1?preview%5Ftoken=secret&locale=en', '/blog/blog-1?locale=en'],
    ['/blog/blog-1?locale=a%20b&preview_token=x', '/blog/blog-1?locale=a%20b'],
    ['/blog/blog-1?%zz=1&preview_token=secret', '/blog/blog-1?%zz=1'],
    [
      '/blog/blog-1?token=secret&preview_token=abc',
      '/blog/blog-1?token=secret',
    ],
  ])('drops the preview token from %s', (path, expected) => {
    expect(pathWithoutPreviewToken(path)).toBe(expected);
  });

  it.each([
    ['/blog/blog-1'],
    ['/blog/blog-1?'],
    ['/blog/blog-1?locale=en'],
    ['/blog/blog-1?token=secret'],
    ['/blog/blog-1?token'],
    ['/blog/blog-1?preview_tokens=1'],
    ['/blog/blog-1?mypreview_token=1'],
    ['/blog/blog-1?preview_token.id=1'],
    ['/blog/blog-1?Preview_token=1'],
    ['/blog/blog-1?preview-token=1'],
    ['/blog/blog-1?locale=en&&page=2'],
  ])('leaves %s as it is (near miss)', (path) => {
    expect(pathWithoutPreviewToken(path)).toBe(path);
  });
});

describe('protocol version', () => {
  it.each([
    [
      'a different protocol',
      { type: 'preview:draft', protocol: 1, documents: {}, media: {} },
      'sent 1',
    ],
    [
      'the protocol before this one',
      { type: 'preview:draft', protocol: 3, documents: {}, media: {} },
      'sent 3',
    ],
    [
      'no protocol',
      { type: 'preview:draft', documents: {}, media: {} },
      'sent none',
    ],
  ])(
    'answers %s with an error and does not render',
    async (_, message, text) => {
      bridge = await setup();
      bridge.post(message);
      expect(bridge.renders()).toEqual([]);
      const error = bridge.sent().at(-1)!;
      expect(error).toMatchObject({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 500,
      });
      expect((error as { message: string }).message).toContain(
        'protocol mismatch',
      );
      expect((error as { message: string }).message).toContain(
        text.replace('sent', 'other sent'),
      );
    },
  );
});

describe('startBridge', () => {
  it('does nothing outside an iframe, and does not even read the origins', async () => {
    const win = Object.assign(new EventTarget(), {
      document,
      location: { origin: ORIGIN },
    });
    (win as { parent?: unknown }).parent = win;
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(
      await startBridge(win as unknown as Window & typeof globalThis, fetch),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads the editor origins from /__preview/config before it announces anything', async () => {
    bridge = await setup(PAGE, [EDITOR]);
    expect(bridge.fetch).toHaveBeenCalledExactlyOnceWith('/__preview/config', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    expect(bridge.targets()).toEqual([ORIGIN, EDITOR]);
  });

  it('owes a ready for a navigation that happens while the origins are read, and sends it once they are known', async () => {
    let answer!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const started = setup(PAGE, pending);
    // The first load's astro:page-load can fire before the origins arrive.
    document.dispatchEvent(new Event('astro:page-load'));
    answer(Response.json({ editorOrigins: [EDITOR] }));
    bridge = await started;
    const ready = {
      type: 'preview:ready',
      path: '/blog/blog-1',
      protocol: PROTOCOL_VERSION,
    };
    // Two readies, each sent to the page's origin and the editor's.
    expect(bridge.sent()).toEqual([ready, ready, ready, ready]);
    expect(bridge.targets()).toEqual([ORIGIN, EDITOR, ORIGIN, EDITOR]);
  });

  it.each([
    ['an unreachable route', new TypeError('Failed to fetch')],
    ['a status other than 200', new Response('nope', { status: 503 })],
    // A valid origin list must not override a failed response status.
    [
      '403 with valid origins',
      Response.json({ editorOrigins: [EDITOR] }, { status: 403 }),
    ],
    [
      '500 with valid origins',
      Response.json({ editorOrigins: [EDITOR] }, { status: 500 }),
    ],
    ['JSON that is not valid', new Response('{not json')],
    [
      'JSON without an origin list',
      Response.json({ editorOrigins: 'https://editor.example' }),
    ],
    ['a list with a non-string', Response.json({ editorOrigins: [1] })],
  ])(
    'fails closed on %s: logs once, sends nothing and answers nobody',
    async (_label, config) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        bridge = await setup(PAGE, config);
        expect(bridge.stop).toBeNull();
        expect(bridge.sent()).toEqual([]);
        bridge.post(draft());
        bridge.post(draft(), { origin: EDITOR });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(bridge.fetch).toHaveBeenCalledOnce();
        expect(bridge.parent.postMessage).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledOnce();
        expect(log.mock.calls[0]?.[0]).toBe(
          '[preview-bridge] no editor origins; the bridge stays off',
        );
      } finally {
        log.mockRestore();
      }
    },
  );

  it.each([
    ['null', 'null'],
    ['a string', '"text"'],
    ['a number', '5'],
    ['a boolean', 'true'],
  ])(
    'rejects a config that is %s with the config error, not a TypeError',
    async (_label, body) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        bridge = await setup(PAGE, new Response(body));
        expect(bridge.stop).toBeNull();
        expect(log).toHaveBeenCalledExactlyOnceWith(
          '[preview-bridge] no editor origins; the bridge stays off',
          new Error('/__preview/config is not { editorOrigins: string[] }'),
        );
      } finally {
        log.mockRestore();
      }
    },
  );

  it.each([
    ['an exact https origin', EDITOR, true],
    ['an exact http origin with a port', 'http://localhost:3000', true],
    ['an origin with a trailing slash', `${EDITOR}/`, false],
    ['an origin with a path', `${EDITOR}/editor`, false],
    ['an origin with a default port', `${EDITOR}:443`, false],
    ['an origin in capitals', 'https://Editor.example', false],
    ['a wildcard', '*', false],
    ['the literal null origin', 'null', false],
    ['another scheme', 'ftp://editor.example', false],
  ])(
    'keeps only exact http or https origins from the route: %s',
    async (_label, listed, kept) => {
      bridge = await setup(PAGE, [listed]);
      expect(bridge.targets()).toEqual(kept ? [ORIGIN, listed] : [ORIGIN]);
      expect(bridge.targets()).not.toContain('*');
    },
  );

  it('announces the page path to the editor, with an explicit target origin', async () => {
    bridge = await setup();
    expect(bridge.parent.postMessage).toHaveBeenCalledExactlyOnceWith(
      {
        type: 'preview:ready',
        path: '/blog/blog-1',
        protocol: PROTOCOL_VERSION,
      },
      ORIGIN,
    );
  });

  it('omits the preview_token query parameter from the ready path, and keeps a site token', async () => {
    bridge = await setup(PAGE, [], {
      pathname: '/blog/blog-1',
      search: '?token=site&preview_token=secret&locale=en',
    });

    expect(bridge.sent()).toEqual([
      {
        type: 'preview:ready',
        path: '/blog/blog-1?token=site&locale=en',
        protocol: PROTOCOL_VERSION,
      },
    ]);
  });

  it('sends no preview token in the render request or in the answer', async () => {
    bridge = await setup(PAGE, [], {
      pathname: '/blog/blog-1',
      search: '?preview_token=secret&locale=en',
    });
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>x</p>')));

    bridge.post(draft());

    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(bridge.fetch).toHaveBeenCalledWith(
      '/__preview/render?path=%2Fblog%2Fblog-1%3Flocale%3Den',
      expect.anything(),
    );
    expect(bridge.sent().at(-1)).toMatchObject({
      type: 'preview:rendered',
      path: '/blog/blog-1?locale=en',
    });
  });

  it.each<[string, Partial<RenderResponse>, Partial<PageMessage>]>([
    ['an older bundle, without `own` and `named`', {}, {}],
    [
      'a bundle with them',
      {
        own: { document: 'blog/blog-1', rule: 'props' },
        named: ['products/x'],
      },
      {
        own: { document: 'blog/blog-1', rule: 'props' },
        named: ['products/x'],
      },
    ],
  ])(
    'reports the same render for the answer of %s',
    async (_, extra, added) => {
      bridge = await setup(PAGE, []);
      bridge.fetch.mockResolvedValue(rendered(blocks('<p>x</p>'), extra));

      bridge.post(draft());

      await vi.waitFor(() =>
        expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
      );
      expect(bridge.sent().at(-1)).toStrictEqual({
        type: 'preview:rendered',
        path: '/blog/blog-1',
        documents: ['blog/blog-1'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 4.2,
        ...added,
      });
    },
  );

  it('sends the answer without its markup, head, mode or probe, and the draft id last', async () => {
    bridge = await setup(PAGE, []);
    // The answer also carries a `type` and a `path` of its own: the message keeps its own.
    const answer = {
      mode: 'same',
      probe: { tokens: {} },
      type: 'preview:error',
      path: '/elsewhere',
    };
    bridge.fetch.mockResolvedValue(
      rendered(
        blocks('<p>x</p>'),
        answer as unknown as Partial<RenderResponse>,
      ),
    );

    bridge.post({ ...draft({ 'blog/blog-1': {} }), draftId: 3 });

    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    const sent = bridge.sent().at(-1) as Record<string, unknown>;
    expect(sent).toStrictEqual({
      type: 'preview:rendered',
      path: '/blog/blog-1',
      documents: ['blog/blog-1'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 4.2,
      draftId: 3,
    });
    expect(sent).not.toHaveProperty('html');
    expect(sent).not.toHaveProperty('head');
    expect(sent).not.toHaveProperty('mode');
    expect(sent).not.toHaveProperty('probe');
  });

  it('sends no draft id for a draft without one, even when the answer carries a draft id', async () => {
    bridge = await setup(PAGE, []);
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>x</p>'), {
        draftId: 9,
      } as unknown as Partial<RenderResponse>),
    );

    bridge.post(draft({ 'blog/blog-1': {} }));

    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(bridge.sent().at(-1)).not.toHaveProperty('draftId');
  });

  it('answers the newest of two quick drafts with its id, and drops the answer to the older one', async () => {
    bridge = await setup(PAGE, []);
    let releaseFirst: (response: Response) => void = () => undefined;
    bridge.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        releaseFirst = resolve;
      }),
    );
    bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>second</p>')));

    bridge.post({ ...draft(), draftId: 1 });
    bridge.post({ ...draft(), draftId: 2 });
    await vi.waitFor(() =>
      expect(
        bridge.sent().filter((message) => message.type === 'preview:rendered'),
      ).toHaveLength(1),
    );
    releaseFirst(rendered(blocks('<p>first</p>')));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const answers = bridge
      .sent()
      .filter((message) => message.type === 'preview:rendered');
    expect(
      answers.map((message) => (message as { draftId?: number }).draftId),
    ).toStrictEqual([2]);
  });

  it('passes the placeholders of the render on to the editor, unchanged', async () => {
    bridge = await setup(PAGE, []);
    const placeholders = [{ src: '/images/missing.png' }, { src: '' }];
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>x</p>'), { placeholders }),
    );

    bridge.post(draft());

    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(bridge.sent().at(-1)).toMatchObject({
      type: 'preview:rendered',
      documents: ['blog/blog-1'],
      limits: [],
      placeholders,
      renderMs: 4.2,
    });
  });

  it('announces to every allowed editor origin, never "*"', async () => {
    bridge = await setup(PAGE, [EDITOR]);
    expect(bridge.targets().sort()).toEqual([EDITOR, ORIGIN].sort());
    expect(bridge.targets()).not.toContain('*');
  });

  it('announces the new path after a ClientRouter navigation', async () => {
    bridge = await setup();
    bridge.parent.postMessage.mockClear();
    (bridge.win.location as { pathname: string }).pathname = '/faq';
    document.dispatchEvent(new Event('astro:page-load'));
    expect(bridge.sent()).toEqual([
      { type: 'preview:ready', path: '/faq', protocol: PROTOCOL_VERSION },
    ]);
  });

  it('drops the answer to a draft sent before a navigation', async () => {
    bridge = await setup();
    let answer!: (response: Response) => void;
    bridge.fetch.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    bridge.post(draft({ n: 1 }));
    (bridge.win.location as { pathname: string }).pathname = '/faq';
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.parent.postMessage.mockClear();
    answer(rendered(blocks('<p>old page</p>')));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(bridge.sent()).toEqual([]);
  });

  it('drops both older answers after navigation with two renders in flight', async () => {
    bridge = await setup();
    let answerFirst!: (response: Response) => void;
    let answerSecond!: (response: Response) => void;
    bridge.fetch
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerSecond = resolve;
        }),
      );
    bridge.post(draft({ n: 1 }));
    bridge.post(draft({ n: 2 }));
    (bridge.win.location as { pathname: string }).pathname = '/faq';
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.parent.postMessage.mockClear();
    answerFirst(rendered(blocks('<p>old first</p>')));
    answerSecond(rendered(blocks('<p>old second</p>')));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(bridge.sent()).toEqual([]);
  });

  it('keeps the answer to a draft sent before a repeat ready for the same path', async () => {
    bridge = await setup();
    let answer!: (response: Response) => void;
    bridge.fetch.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    bridge.post(draft({ n: 1 }));
    document.dispatchEvent(new Event('astro:page-load'));
    answer(rendered(blocks('<p>draft</p>')));

    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>draft</p>'));
  });
});

describe('on a draft', () => {
  beforeEach(async () => {
    bridge = await setup();
  });

  it('POSTs the overlay to the render route for the current path and patches the page', async () => {
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>draft</p>'), { limits: ['code-language:cpp'] }),
    );
    const documents = { 'blog/blog-1': { data: { title: 'x' }, body: '' } };
    const media = {
      'a.png': {
        url: '/__preview-media/0123456789abcdef.png',
        width: 1,
        height: 1,
        format: 'png',
      },
    };
    bridge.post(draft(documents, media));

    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>draft</p>'));
    expect(bridge.renders()).toHaveLength(1);
    expect(bridge.fetch).toHaveBeenCalledWith(
      '/__preview/render?path=%2Fblog%2Fblog-1',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Preview-Frame': bridge.win.name.replace('avc-frame:', ''),
        },
        body: JSON.stringify(draft(documents, media)),
        cache: 'no-store',
        credentials: 'same-origin',
      },
    );
    expect(bridge.sent().at(-1)).toEqual({
      type: 'preview:rendered',
      placeholders: [],
      path: '/blog/blog-1',
      documents: ['blog/blog-1'],
      limits: ['code-language:cpp'],
      collections: [],
      renderMs: 4.2,
    });
  });

  it('keeps the query string in the path it asks for', async () => {
    bridge.stop?.();
    bridge = await setup(PAGE, [], { pathname: '/blog', search: '?page=2' });
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>x</p>')));
    bridge.post(draft());
    await vi.waitFor(() => expect(bridge.renders()).not.toEqual([]));
    expect(bridge.renders()[0]![0]).toBe(
      '/__preview/render?path=%2Fblog%3Fpage%3D2',
    );
  });

  it('renders an empty overlay without changing the built page', async () => {
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>newer saved</p>')));
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
  });

  it('skips an empty overlay again after navigation to a built page', async () => {
    bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ n: 1 }));
    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>draft</p>'));
    (bridge.win.location as { pathname: string }).pathname = '/faq';
    document.body.innerHTML = blocks('<p>built page</p>');
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>rendered page</p>')),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(region().innerHTML).toBe('<p>built page</p>');
  });

  it('recognises a replaced body on a same-path navigation as built content', async () => {
    bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ n: 1 }));
    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>draft</p>'));
    const body = document.createElement('body');
    body.innerHTML = blocks('<p>built page</p>');
    document.body.replaceWith(body);
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>rendered page</p>')),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(region().innerHTML).toBe('<p>built page</p>');
  });

  it.each([
    ['document', draft({ 'blog/blog-1': { title: 'draft' } })],
    ['media', draft({}, { image: { src: '/image.png' } })],
  ])(
    'restores saved content when the last %s draft is discarded',
    async (_kind, overlay) => {
      bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>draft</p>')));
      bridge.post(overlay);
      await vi.waitFor(() => expect(region().innerHTML).toBe('<p>draft</p>'));

      // The first page-load event can arrive after the first draft.
      document.dispatchEvent(new Event('astro:page-load'));
      bridge.fetch.mockResolvedValueOnce(
        rendered(blocks('<p>saved again</p>')),
      );
      bridge.post(draft());
      await vi.waitFor(() =>
        expect(region().innerHTML).toBe('<p>saved again</p>'),
      );
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered');
    },
  );

  it('patches a media-only overlay without a debug log by default', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      bridge.fetch.mockResolvedValue(rendered(blocks('<p>media</p>')));
      bridge.post(draft({}, { image: { src: '/image.png' } }));
      await vi.waitFor(() => expect(region().innerHTML).toBe('<p>media</p>'));
      expect(info).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
  });

  it('answers to the origin of the editor that sent the draft', async () => {
    bridge.stop?.();
    bridge = await setup(PAGE, [EDITOR]);
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>x</p>')));
    bridge.post(draft(), { origin: EDITOR });
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(bridge.targets().at(-1)).toBe(EDITOR);
  });

  it('lets only the newest draft land when answers arrive out of order', async () => {
    let answerFirst!: (response: Response) => void;
    bridge.fetch
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(rendered(blocks('<p>second</p>')));

    bridge.post(draft({ n: 1 }));
    bridge.post(draft({ n: 2 }));
    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>second</p>'));
    answerFirst(rendered(blocks('<p>first</p>')));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(region().innerHTML).toBe('<p>second</p>');
    expect(
      bridge.sent().filter((message) => message.type === 'preview:rendered'),
    ).toHaveLength(1);
  });

  it('reports a failed render and keeps the last good page', async () => {
    bridge.fetch.mockResolvedValue(
      new Response('Page render failed: boom', { status: 500 }),
    );
    bridge.post(draft());

    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toEqual({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 500,
        message: 'Page render failed: boom',
      }),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
  });

  it('a 422 hands the route message and field errors to the editor', async () => {
    const errors = [
      {
        key: 'blog/blog-1',
        path: ['title'],
        message: 'Invalid input',
        kind: 'invalid',
      },
    ];
    bridge.fetch.mockResolvedValue(
      Response.json(
        { message: 'Unsaved changes do not fit the schema', errors },
        { status: 422 },
      ),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toEqual({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
        errors,
      }),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
  });

  it('a 422 passes each field error on with the kind the route gave it', async () => {
    const errors = [
      {
        key: 'blog/blog-1',
        path: ['title'],
        message: 'Required',
        kind: 'invalid',
      },
      {
        key: 'blog/blog-1',
        path: [],
        message: 'boom',
        kind: 'refinement-threw',
      },
    ];
    bridge.fetch.mockResolvedValue(
      Response.json(
        { message: 'Unsaved changes do not fit the schema', errors },
        { status: 422 },
      ),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toEqual({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
        errors,
      }),
    );
  });

  it('a 404 (no page for this path in the draft) is reported', async () => {
    bridge.fetch.mockResolvedValue(
      new Response('No page matches "/blog/blog-1"', { status: 404 }),
    );
    bridge.post(draft({ 'blog/blog-1': null }));
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({
        type: 'preview:error',
        status: 404,
      }),
    );
  });

  it('reports a network error', async () => {
    bridge.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toEqual({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 0,
        message: 'TypeError: Failed to fetch',
      }),
    );
  });

  it('reports a 200 that is not the render answer', async () => {
    bridge.fetch.mockResolvedValue(
      new Response('<html>not json</html>', { status: 200 }),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({
        type: 'preview:error',
        status: 500,
      }),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
  });
});

describe('a page that reloads', () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 700));

  beforeEach(async () => {
    bridge = await setup();
  });

  it('is not patched, and loads again once after the pause', async () => {
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>draft</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({ type: 'preview:rendered' }),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(bridge.reload).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
      timeout: 2000,
    });
  });

  it('loads again once for a run of drafts, after the last one', async () => {
    bridge.fetch
      .mockResolvedValueOnce(rendered(blocks('<p>1</p>'), { mode: 'reload' }))
      .mockResolvedValueOnce(rendered(blocks('<p>2</p>'), { mode: 'reload' }));
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    bridge.post(draft({ 'blog/blog-1': { data: { title: '2' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    await pause();
    expect(bridge.reload).toHaveBeenCalledTimes(1);
  });

  it('is not loaded again when a later draft shows the same render', async () => {
    bridge.fetch
      .mockResolvedValueOnce(rendered(blocks('<p>1</p>'), { mode: 'reload' }))
      .mockResolvedValueOnce(rendered(blocks('<p>1</p>'), { mode: 'same' }));
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(2));
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
  });

  it('is not patched for a render marked same, and is not loaded again', async () => {
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>draft</p>'), { mode: 'same' }),
    );
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    expect(region().innerHTML).toBe('<p>saved</p>');
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
  });

  it('answers the editor for each draft, with its draft id', async () => {
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>draft</p>'), { mode: 'same' }),
    );
    bridge.post({ ...draft({ 'blog/blog-1': {} }), draftId: 7 });
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({
        type: 'preview:rendered',
        draftId: 7,
      }),
    );
  });
});

describe('a reload out of date, and the frame id', () => {
  const pause = (ms = 700) => new Promise((resolve) => setTimeout(resolve, ms));
  const ID = '0123456789abcdef0123456789abcdef';
  const frameOf = () => bridge.win.name.replace('avc-frame:', '');
  const headerOf = (b: Awaited<ReturnType<typeof setup>>) =>
    (b.renders()[0]?.[1]?.headers as Record<string, string> | undefined)?.[
      'X-Preview-Frame'
    ];

  it('sends the frame id with each render, and the same id on a later start in the same frame', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.renders()).toHaveLength(1));
    const id = frameOf();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(bridge.renders()[0]?.[1]?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Preview-Frame': id,
    });
    bridge.stop?.();
    bridge = await setup(PAGE, [], undefined, undefined, undefined, {
      name: `avc-frame:${id}`,
    });
    expect(frameOf()).toBe(id);
  });

  it('keeps a window name the site set, and takes the reload id from the URL', async () => {
    bridge = await setup(
      PAGE,
      [],
      { pathname: '/blog/blog-1', search: `?__frame=${ID}` },
      undefined,
      undefined,
      { name: 'site-menu' },
    );
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.renders()).toHaveLength(1));
    expect(bridge.win.name).toBe('site-menu');
    expect(headerOf(bridge)).toBe(ID);
  });

  it('keeps a window name the site sets after start, and the preview still renders', async () => {
    bridge = await setup();
    const id = frameOf();
    bridge.win.name = 'site-data';
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.renders()).toHaveLength(1));
    expect(bridge.win.name).toBe('site-data');
    expect(headerOf(bridge)).toBe(id);
  });

  it('gives two frames of one tab their own ids', async () => {
    const first = await setup();
    const second = await setup();
    expect(first.win.name).toMatch(/^avc-frame:[0-9a-f]{32}$/);
    expect(second.win.name).toMatch(/^avc-frame:[0-9a-f]{32}$/);
    expect(second.win.name).not.toBe(first.win.name);
  });

  it('gives a render an id when the frame has no name and its URL names none', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.renders()).toHaveLength(1));
    expect(headerOf(bridge)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('keeps one id over several reload cycles when the frame name is not kept', async () => {
    let search = `?__frame=${ID}`;
    for (let cycle = 0; cycle < 3; cycle++) {
      bridge = await setup(
        PAGE,
        [],
        { pathname: '/blog/blog-1', search },
        undefined,
        undefined,
        { name: '' },
      );
      bridge.fetch.mockResolvedValue(
        rendered(blocks('<p>r</p>'), { mode: 'reload' }),
      );
      bridge.post(draft({ 'blog/blog-1': {} }));
      await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
        timeout: 2000,
      });
      expect(headerOf(bridge)).toBe(ID);
      search = new URL(
        String(bridge.replaceState.mock.lastCall?.[2]),
        'http://localhost',
      ).search;
      bridge.stop?.();
    }
  });

  it('ignores a reload id that is not a frame id, and makes a new one', async () => {
    bridge = await setup(PAGE, [], {
      pathname: '/blog/blog-1',
      search: '?__frame=not-a-frame-id',
    });
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.renders()).toHaveLength(1));
    expect(headerOf(bridge)).toMatch(/^[0-9a-f]{32}$/);
    expect(frameOf()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('keeps the fragment and the router state when the frame starts and when it reloads', async () => {
    const router = { page: 'blog' };
    bridge = await setup(
      PAGE,
      [],
      {
        pathname: '/blog/blog-1',
        search: `?locale=en&__frame=${ID}`,
        hash: '#comments',
      },
      undefined,
      undefined,
      { state: router },
    );
    expect(bridge.replaceState).toHaveBeenLastCalledWith(
      router,
      '',
      '/blog/blog-1?locale=en#comments',
    );
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>r</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
      timeout: 2000,
    });
    expect(bridge.replaceState).toHaveBeenLastCalledWith(
      router,
      '',
      `/blog/blog-1?locale=en&__frame=${ID}#comments`,
    );
  });

  it('writes no URL for a page without preview parameters, so its fragment and state stay', async () => {
    const router = { page: 'about' };
    bridge = await setup(
      PAGE,
      [],
      { pathname: '/about', search: '', hash: '#team' },
      undefined,
      undefined,
      { state: router },
    );
    expect(bridge.replaceState).not.toHaveBeenCalled();
    expect(bridge.win.location.hash).toBe('#team');
  });

  it('puts the frame id on the page URL for a reload, and takes it off again when the frame starts', async () => {
    bridge = await setup(PAGE, [], {
      pathname: '/blog/blog-1',
      search: '?locale=en',
    });
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>r</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
      timeout: 2000,
    });
    expect(bridge.replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      `/blog/blog-1?locale=en&__frame=${frameOf()}`,
    );
    bridge.stop?.();
    bridge = await setup(PAGE, [], {
      pathname: '/blog/blog-1',
      search: `?locale=en&__frame=${frameOf()}`,
    });
    expect(bridge.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/blog/blog-1?locale=en',
    );
    expect(bridge.win.location.search).toBe('?locale=en');
  });

  it('a reload that a newer draft has outdated does not run, when that draft is held', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>1</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    let finish!: (response: Response) => void;
    bridge.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '2' } } }));
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
    finish(rendered(blocks('<p>2</p>'), { mode: 'reload' }));
    await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
      timeout: 2000,
    });
  });

  it('a reload that a newer draft has outdated does not run, when that draft fails validation', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>1</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    bridge.fetch.mockResolvedValueOnce(
      Response.json(
        { message: 'Unsaved changes do not fit the schema', errors: [] },
        { status: 422 },
      ),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '2' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(2));
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
    expect(region().innerHTML).toBe('<p>saved</p>');
  });

  it('a reload that a navigation has outdated does not run', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>1</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    bridge.win.location.pathname = '/blog/blog-2';
    bridge.win.document.dispatchEvent(new Event('astro:page-load'));
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
  });

  it('a reload that is pending does not run after stop()', async () => {
    bridge = await setup();
    bridge.fetch.mockResolvedValueOnce(
      rendered(blocks('<p>1</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': { data: { title: '1' } } }));
    await vi.waitFor(() => expect(bridge.sent()).toHaveLength(1));
    bridge.stop?.();
    await pause();
    expect(bridge.reload).not.toHaveBeenCalled();
  });
});

describe('ignores messages', () => {
  beforeEach(async () => {
    bridge = await setup(PAGE, [EDITOR]);
  });

  it.each([
    ['from another window', { source: {} }],
    ['from an origin that is not allowed', { origin: 'https://evil.example' }],
  ])('%s', (_, from) => {
    bridge.post(draft(), from);
    expect(bridge.renders()).toEqual([]);
  });

  it('that are not drafts', async () => {
    bridge.post({ type: 'preview:ready', path: '/' });
    bridge.post({ type: 'preview:draft', region: 'blocks', props: {} }); // protocol v1
    bridge.post({ type: 'preview:draft', documents: [], media: {} });
    bridge.post('hello');
    expect(bridge.renders()).toEqual([]);
  });

  it('after it is stopped', async () => {
    bridge.stop?.();
    bridge.post(draft());
    expect(bridge.renders()).toEqual([]);
  });
});

describe('stale answers', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(async () => {
    bridge = await setup();
  });

  it('drops the answer of a draft when a message with another protocol came after it', async () => {
    let answerFirst!: (response: Response) => void;
    bridge.fetch
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockReturnValueOnce(new Promise(() => {}));
    bridge.post(draft({ n: 1 }));
    bridge.post({
      type: 'preview:draft',
      protocol: 1,
      documents: {},
      media: {},
    });
    bridge.post(draft({ n: 2 })); // in flight, never answered
    bridge.parent.postMessage.mockClear();
    answerFirst(rendered(blocks('<p>first</p>')));
    await tick();
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(bridge.sent()).toEqual([]);
  });

  it('drops the answer of a draft sent before a navigation, also when a newer draft is in flight', async () => {
    let answerFirst!: (response: Response) => void;
    bridge.fetch
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockReturnValueOnce(new Promise(() => {}));
    bridge.post(draft({ n: 1 }));
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.post(draft({ n: 2 })); // in flight, never answered
    bridge.parent.postMessage.mockClear();
    answerFirst(rendered(blocks('<p>first</p>')));
    await tick();
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(bridge.sent()).toEqual([]);
  });

  it('does not report the failure of a draft that a newer one replaced', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let failFirst!: (error: Error) => void;
    bridge.fetch
      .mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)))
      .mockResolvedValueOnce(rendered(blocks('<p>second</p>')));
    bridge.post(draft({ n: 1 }));
    bridge.post(draft({ n: 2 }));
    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>second</p>'));
    bridge.parent.postMessage.mockClear();
    failFirst(new TypeError('Failed to fetch'));
    await tick();
    expect(bridge.sent()).toEqual([]);
    expect(quiet).not.toHaveBeenCalled();
    quiet.mockRestore();
  });

  it('does not report a bad answer to a draft that a newer one replaced', async () => {
    let answerFirst!: (response: Response) => void;
    bridge.fetch
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(rendered(blocks('<p>second</p>')));
    bridge.post(draft({ n: 1 }));
    bridge.post(draft({ n: 2 }));
    await vi.waitFor(() => expect(region().innerHTML).toBe('<p>second</p>'));
    bridge.parent.postMessage.mockClear();
    answerFirst(new Response('not json', { status: 200 }));
    await tick();
    expect(bridge.sent()).toEqual([]);
  });
});

describe('what the bridge does around a draft', () => {
  it('ignores messages that are not drafts completely: nothing is sent and the editor origin does not change', async () => {
    bridge = await setup(PAGE, [EDITOR]);
    bridge.parent.postMessage.mockClear();
    bridge.post({ type: 'preview:ready', path: '/' }, { origin: EDITOR });
    bridge.post('hello', { origin: EDITOR });
    expect(bridge.sent()).toEqual([]);
    bridge.post(
      { type: 'preview:draft', documents: {}, media: {} },
      { origin: ORIGIN },
    ); // mismatch: answered to the page origin
    expect(bridge.targets()).toEqual([ORIGIN]);
  });

  it('forgets the inline scripts it ran when the page is replaced, so the new page gets them', async () => {
    bridge = await setup();
    const inline = '<script>window.island = 1</script>';
    const scripts = () =>
      Array.from(
        document.querySelectorAll('script'),
        (script) => script.textContent,
      );
    bridge.fetch.mockImplementation(async () =>
      rendered(blocks('<p>x</p>') + inline),
    );
    bridge.post(draft({ n: 1 }));
    await vi.waitFor(() => expect(scripts()).toEqual(['window.island = 1']));

    document.body.innerHTML = PAGE; // a navigation replaced the document
    document.dispatchEvent(new Event('astro:page-load'));
    bridge.post(draft({ n: 2 }));
    await vi.waitFor(() => expect(scripts()).toEqual(['window.island = 1']));
  });

  it('logs what it patched and what failed', async () => {
    bridge = await setup(PAGE, [], undefined, true);
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>x</p>')));
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(info).toHaveBeenCalled());
    expect(info).toHaveBeenCalledWith(
      '[preview-bridge] patched',
      '/blog/blog-1',
      {
        changed: expect.any(Array),
        sent: ['blog/blog-1'],
        read: 1,
        limits: [],
        renderMs: 4.2,
      },
    );
    bridge.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        '[preview-bridge] draft failed',
        '/blog/blog-1',
        expect.any(TypeError),
      ),
    );
    info.mockRestore();
    error.mockRestore();
  });

  it.each([true, false])(
    'uses the window debug flag when it is %s',
    async (flag) => {
      bridge = await setup(PAGE, [], undefined, undefined, flag);
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      try {
        bridge.fetch.mockResolvedValueOnce(rendered(blocks('<p>flagged</p>')));
        bridge.post(draft({ n: 1 }));
        await vi.waitFor(() =>
          expect(region().innerHTML).toBe('<p>flagged</p>'),
        );
        expect(
          info.mock.calls.filter(
            ([text]) => text === '[preview-bridge] patched',
          ),
        ).toHaveLength(flag ? 1 : 0);
      } finally {
        info.mockRestore();
      }
    },
  );

  it('stops listening for navigations too', async () => {
    bridge = await setup();
    bridge.stop?.();
    bridge.parent.postMessage.mockClear();
    document.dispatchEvent(new Event('astro:page-load'));
    expect(bridge.sent()).toEqual([]);
  });
});

describe('error answers', () => {
  beforeEach(async () => {
    bridge = await setup();
  });

  it('only a 422 is read as field errors', async () => {
    bridge.fetch.mockResolvedValue(
      Response.json(
        { errors: [{ key: 'a', path: [], message: 'm' }] },
        { status: 500 },
      ),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({
        type: 'preview:error',
        status: 500,
      }),
    );
    const message = bridge.sent().at(-1) as {
      message: string;
      errors?: unknown;
    };
    expect(message.message).toBe(
      '{"errors":[{"key":"a","path":[],"message":"m"}]}',
    );
    expect('errors' in message).toBe(false);
  });

  it('a 422 that is not JSON fails the draft with the parse error, as an answer of the bridge', async () => {
    bridge.fetch.mockResolvedValue(
      new Response('Unprocessable', { status: 422 }),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({
        type: 'preview:error',
        path: '/blog/blog-1',
        status: 500,
      }),
    );
  });

  it('cuts a long message at 500 characters', async () => {
    bridge.fetch.mockResolvedValue(
      new Response(`${'x'.repeat(501)}tail`, { status: 500 }),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({ status: 500 }),
    );
    expect((bridge.sent().at(-1) as { message: string }).message).toBe(
      'x'.repeat(500),
    );
  });

  it('keeps a message of exactly 500 characters whole', async () => {
    bridge.fetch.mockResolvedValue(
      new Response('y'.repeat(500), { status: 500 }),
    );
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)).toMatchObject({ status: 500 }),
    );
    expect((bridge.sent().at(-1) as { message: string }).message).toHaveLength(
      500,
    );
  });
});

describe('a move whose render does not patch the page', () => {
  const drop = vi.fn();

  beforeEach(async () => {
    drop.mockClear();
    vi.resetModules();
    vi.doMock('./probe.ts', () => ({
      startProbe: () => ({
        handle() {},
        rendered() {},
        drop,
        reset() {},
        changed() {},
        stop() {},
      }),
    }));
    bridge = await setup();
  });
  afterEach(() => {
    vi.doUnmock('./probe.ts');
  });

  it.each([
    ['a refused draft', () => new Response('broken', { status: 500 })],
    ['an answer that cannot be read', () => new Response('not JSON')],
    [
      'a page that reloads',
      () => rendered(blocks('<p>r</p>'), { mode: 'reload' }),
    ],
  ])('is dropped by %s', async (_name, answer) => {
    bridge.fetch.mockResolvedValue(answer());
    bridge.post({ ...draft({ 'blog/blog-1': {} }), draftId: 7 });
    await vi.waitFor(() => expect(drop).toHaveBeenCalledWith(7));
  });
});

describe('the editor shortcuts typed in the page', () => {
  /** A keydown as the browser makes it for a real key press; `trusted: false` is one a site script made. */
  function press(init: KeyboardEventInit, { trusted = true } = {}) {
    const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
    Object.defineProperty(event, 'isTrusted', { value: trusted });
    bridge.win.dispatchEvent(event);
    return event;
  }
  const keys = () =>
    bridge.sent().filter((message) => message.type === 'preview:key');

  it.each([
    ['s', { ctrlKey: true }],
    ['S', { metaKey: true }],
    ['\\', { ctrlKey: true }],
    ['\\', { metaKey: true }],
  ])(
    'forwards %j with %j to the editor and stops the browser',
    async (key, modifier) => {
      bridge = await setup(PAGE, [EDITOR]);
      bridge.post(
        { type: 'preview:edit-clicks', on: false },
        { origin: EDITOR },
      );
      bridge.parent.postMessage.mockClear();
      const event = press({ key, ...modifier });
      expect(event.defaultPrevented).toBe(true);
      expect(bridge.parent.postMessage.mock.calls).toEqual([
        [
          { type: 'preview:key', key, mod: true, shift: false, alt: false },
          EDITOR,
        ],
      ]);
    },
  );

  it.each([
    ['a letter alone', { key: 's' }],
    ['another letter', { key: 'f', ctrlKey: true }],
    ['both modifiers', { key: 's', ctrlKey: true, metaKey: true }],
    ['Shift', { key: 's', ctrlKey: true, shiftKey: true }],
    ['AltGr', { key: '\\', ctrlKey: true, altKey: true }],
  ])('leaves %s to the page', async (_name, init) => {
    bridge = await setup();
    const event = press(init);
    expect(event.defaultPrevented).toBe(false);
    expect(keys()).toEqual([]);
  });

  it('sends nothing for an event a site script made', async () => {
    bridge = await setup();
    const event = press({ key: 's', ctrlKey: true }, { trusted: false });
    expect(event.defaultPrevented).toBe(false);
    expect(keys()).toEqual([]);
  });

  it('listens in the capture phase, so a page that stops the event cannot keep it', async () => {
    const added = vi.spyOn(EventTarget.prototype, 'addEventListener');
    bridge = await setup();
    expect(added.mock.calls.filter(([type]) => type === 'keydown')).toEqual([
      ['keydown', expect.any(Function), true],
    ]);
    added.mockRestore();
  });

  it('stops forwarding when it stops', async () => {
    bridge = await setup();
    bridge.stop?.();
    const event = press({ key: 's', ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(keys()).toEqual([]);
  });

  it('takes no key when the origins cannot be read', async () => {
    bridge = await setup(PAGE, new Error('offline'));
    const event = press({ key: 's', ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(keys()).toEqual([]);
  });
});

describe('the cms:updated event on a draft', () => {
  // What the listener saw each time the event came: the region's markup, and the types of the messages sent so far.
  let heard: Array<{ region: string; sent: string[] }>;
  const listener = () =>
    heard.push({
      region: region().innerHTML,
      sent: bridge.sent().map((message) => message.type),
    });

  beforeEach(async () => {
    heard = [];
    document.addEventListener('cms:updated', listener);
    bridge = await setup();
  });
  afterEach(() => {
    document.removeEventListener('cms:updated', listener);
  });

  it('is sent after the page is patched and before the answer', async () => {
    const pageLoad = vi.fn();
    document.addEventListener('astro:page-load', pageLoad);
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>draft</p>')));
    bridge.post(draft({ 'blog/blog-1': { data: { title: 'x' } } }));
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    document.removeEventListener('astro:page-load', pageLoad);

    expect(heard).toEqual([
      { region: '<p>draft</p>', sent: ['preview:ready'] },
    ]);
    expect(pageLoad).not.toHaveBeenCalled();
  });

  it('is not sent for a render that changed nothing', async () => {
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>saved</p>')));
    bridge.post(draft({ 'blog/blog-1': { data: { title: 'x' } } }));
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(heard).toEqual([]);
  });

  it('is not sent for an empty overlay on the first load, which is not patched', async () => {
    bridge.fetch.mockResolvedValue(rendered(blocks('<p>newer saved</p>')));
    bridge.post(draft());
    await vi.waitFor(() =>
      expect(bridge.sent().at(-1)?.type).toBe('preview:rendered'),
    );
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(heard).toEqual([]);
  });

  it('is not sent for a render that reloads the page', async () => {
    bridge.fetch.mockResolvedValue(
      rendered(blocks('<p>draft</p>'), { mode: 'reload' }),
    );
    bridge.post(draft({ 'blog/blog-1': {} }));
    await vi.waitFor(() => expect(bridge.reload).toHaveBeenCalledOnce(), {
      timeout: 2000,
    });
    expect(region().innerHTML).toBe('<p>saved</p>');
    expect(heard).toEqual([]);
  });
});
