// @vitest-environment happy-dom

import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProbeBridge } from './probe.ts';
import { startProbe } from './probe.ts';

interface IdleCall {
  cb: () => void;
  options?: { timeout?: number } | undefined;
}

interface Harness {
  probe: ProbeBridge;
  sent: PageMessage[];
  fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
  idleCallbacks: IdleCall[];
  idle(): void;
  win: Window & typeof globalThis;
}

const probes: ProbeBridge[] = [];

function setup({ noIdle = false } = {}): Harness {
  const idleCallbacks: IdleCall[] = [];
  const win = window as Window & typeof globalThis;
  const idleHost = win as unknown as {
    requestIdleCallback?: (
      cb: () => void,
      options?: { timeout?: number },
    ) => number;
  };
  if (noIdle) {
    delete idleHost.requestIdleCallback;
  } else {
    idleHost.requestIdleCallback = (cb, options) => {
      idleCallbacks.push({ cb, options });
      return idleCallbacks.length;
    };
  }
  const sent: PageMessage[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>();
  win.fetch = fetch;
  const probe = startProbe({
    win,
    send: (message) => sent.push(message),
    currentPath: () => '/blog/a',
    frame: '0123456789abcdef0123456789abcdef',
  });
  probes.push(probe);
  return {
    probe,
    sent,
    fetch,
    idleCallbacks,
    idle: () => idleCallbacks.shift()?.cb(),
    win,
  };
}

const probePayload = () => ({
  html: '<html><head><title>T</title></head><body><h1>xcms1x Hello</h1></body></html>',
  head: { meta: [] },
  documents: ['blog/a'],
  collections: ['blog'],
  limits: [],
  placeholders: [],
  renderMs: 2,
  probe: {
    tokens: {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    },
    capped: false,
  },
});

const probeAnswer = () => Response.json(probePayload());

let harness: Harness | undefined;
afterEach(() => {
  for (const probe of probes) probe.reset();
  probes.length = 0;
  harness = undefined;
  document.body.innerHTML = '';
});

describe('startProbe: edit-clicks and clicks', () => {
  it('a click while edit-clicks is on is reported with text and tag', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    const button = document.createElement('button');
    button.textContent = 'Read More';
    document.body.append(button);
    button.dispatchEvent(
      Object.assign(new Event('click', { bubbles: true, cancelable: true })),
    );
    expect(harness.sent).toEqual([
      { type: 'preview:click', text: 'Read More', tag: 'BUTTON' },
    ]);
  });

  it('a click while edit-clicks is off is ignored', () => {
    harness = setup();
    const button = document.createElement('button');
    button.textContent = 'Read More';
    document.body.append(button);
    button.dispatchEvent(new Event('click', { bubbles: true }));
    expect(harness.sent).toEqual([]);
  });

  it('ignores messages that are neither edit-clicks nor scroll-to', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:other' });
    harness.probe.handle(null);
    expect(harness.sent).toEqual([]);
  });
});

describe('startProbe: scroll-to', () => {
  it('answers found: no when nothing is located', () => {
    harness = setup();
    harness.probe.handle({
      type: 'preview:scroll-to',
      requestId: 5,
      document: 'blog/a',
      path: ['title'],
    });
    expect(harness.sent).toEqual([
      { type: 'preview:scroll-result', requestId: 5, found: 'no' },
    ]);
  });
});

describe('startProbe: a probe render', () => {
  it('runs on idle after a render and answers preview:shown', async () => {
    harness = setup();
    harness.fetch.mockResolvedValue(probeAnswer());
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() =>
      expect(harness?.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    const shown = harness.sent.find((m) => m.type === 'preview:shown');
    expect(shown).toEqual({
      type: 'preview:shown',
      path: '/blog/a',
      documents: { 'blog/a': { body: [['title']], head: [] } },
      complete: true,
    });
    expect(harness.fetch).toHaveBeenCalledWith(
      '/__preview/render?path=%2Fblog%2Fa',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          documents: { 'blog/a': {} },
          media: {},
          probe: true,
        }),
      }),
    );
  });

  it('never patches the probe HTML into the page', async () => {
    harness = setup();
    document.body.innerHTML = '<main><p>live</p></main>';
    harness.fetch.mockResolvedValue(probeAnswer());
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() =>
      expect(harness?.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    // The probe HTML (which carries the token) never reaches the live page.
    expect(document.body.innerHTML).toBe('<main><p>live</p></main>');
  });

  it('does not probe again for the same path and read documents', async () => {
    harness = setup();
    harness.fetch.mockResolvedValue(probeAnswer());
    const draft = { documents: { 'blog/a': {} }, media: {} };
    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    harness.idle();
    await vi.waitFor(() => expect(harness?.fetch).toHaveBeenCalledOnce());
    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    harness.idle();
    expect(harness.fetch).toHaveBeenCalledOnce();
  });

  it('discards a stale probe and runs the newer page probe', async () => {
    harness = setup();
    let release: (response: Response) => void = () => undefined;
    harness.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    harness.fetch.mockResolvedValue(probeAnswer());

    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() => expect(harness?.fetch).toHaveBeenCalledOnce());

    // The page moves on while the first probe is in flight.
    harness.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });

    // The stale probe completes: it emits no shown, and the newer page is owed one.
    release(probeAnswer());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.sent.filter((m) => m.type === 'preview:shown')).toHaveLength(
      0,
    );

    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((m) => m.type === 'preview:shown'),
      ).toHaveLength(1),
    );
  });

  it('answers complete: false when the probe is capped', async () => {
    harness = setup();
    harness.fetch.mockResolvedValue(
      Response.json({
        html: '<html><head></head><body></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: { tokens: {}, capped: true },
      }),
    );
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() =>
      expect(harness?.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    const shown = harness.sent.find((m) => m.type === 'preview:shown');
    expect(shown).toMatchObject({ complete: false });
  });
});

describe('startProbe: scheduling, request and answer paths', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const flush = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  it('passes the 2 s idle timeout and probes nothing without requestIdleCallback', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    expect(h.idleCallbacks[0]?.options).toEqual({ timeout: 2000 });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledOnce();

    const noIdle = setup({ noIdle: true });
    noIdle.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    expect(noIdle.idleCallbacks).toHaveLength(0);
    expect(noIdle.fetch).not.toHaveBeenCalled();
    expect(noIdle.sent).toEqual([]);
  });

  it('sends the probe request with its headers, body, cache and credentials', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    const documents = { 'blog/a': { title: 'Hello' } };
    const media = {
      '/a.png': { url: '/a.png', width: 1, height: 2, format: 'png' },
    };
    h.probe.rendered('/blog/a', ['blog/a'], { documents, media });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledWith('/__preview/render?path=%2Fblog%2Fa', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Preview-Frame': '0123456789abcdef0123456789abcdef',
      },
      body: JSON.stringify({ documents, media, probe: true }),
      cache: 'no-store',
      credentials: 'same-origin',
    });
  });

  it('groups body and head tokens per document and skips unlocated tokens', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(
      Response.json({
        html: '<html><head><title>xcms2x T</title></head><body><h1>xcms1x Hello</h1><p>xcms4x B</p></body></html>',
        head: { meta: [] },
        documents: ['blog/a', 'blog/b'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['title'],
              kind: 'string',
            },
            xcms2x: {
              document: 'blog/a',
              path: ['meta'],
              kind: 'string',
            },
            xcms3x: {
              document: 'blog/b',
              path: ['missing'],
              kind: 'string',
            },
            xcms4x: {
              document: 'blog/b',
              path: ['other'],
              kind: 'string',
            },
          },
          capped: false,
        },
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a', 'blog/b'], {
      documents: { 'blog/a': {}, 'blog/b': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.sent).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {
          'blog/a': { body: [['title']], head: [['meta']] },
          'blog/b': { body: [['other']], head: [] },
        },
        complete: true,
      },
    ]);
  });

  it.each<[string, Response | Error]>([
    [
      'an HTTP failure',
      new Response(JSON.stringify(probePayload()), { status: 500 }),
    ],
    ['malformed JSON', new Response('not json')],
    [
      'a missing probe field',
      Response.json({
        html: '',
        head: { meta: [] },
        documents: [],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 1,
      }),
    ],
    ['a network rejection', new Error('offline')],
  ])('answers complete: false on %s', async (_label, outcome) => {
    const h = setup();
    if (outcome instanceof Error) h.fetch.mockRejectedValue(outcome);
    else h.fetch.mockResolvedValue(outcome);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.sent).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {},
        complete: false,
      },
    ]);
  });

  it('clears the probing flag after a failure so the page can probe again', async () => {
    const h = setup();
    h.fetch.mockResolvedValueOnce(new Response('nope', { status: 500 }));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.sent.at(-1)).toMatchObject({ complete: false });

    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent.at(-1)).toMatchObject({ complete: true });
  });

  it('abandons a probe after 5 s, ignores its late answer and probes again later', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(h.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sent).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {},
        complete: false,
      },
    ]);

    release(probeAnswer());
    await flush();
    expect(h.sent).toHaveLength(1);

    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(2);
    expect(h.sent.at(-1)).toMatchObject({ complete: true });
  });

  it('sends no shown for a timed-out probe whose page moved on', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(5000);
    release(probeAnswer());
    await flush();
    expect(h.sent).toEqual([]);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ complete: true });
  });

  it('ignores a second idle probe while one is in flight', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    release(probeAnswer());
    await flush();
    expect(h.sent).toHaveLength(1);
  });

  it('ignores a late rejection after the 5 s timeout', async () => {
    const h = setup();
    let rejectFetch: (error: Error) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((_resolve, reject) => {
        rejectFetch = reject;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.sent).toHaveLength(1);
    rejectFetch(new Error('late failure'));
    await flush();
    expect(h.sent).toHaveLength(1);
  });

  it('does not schedule a probe when returning to the last probed page', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
  });
});

describe('startProbe: stale map validation and structural re-probe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const flush = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  const clicksOf = (h: Harness) =>
    h.sent.filter((m) => m.type === 'preview:click');

  const click = (element: Element): void => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  };

  /** Starts with edit-clicks on and one completed probe for `documents`. */
  async function armed(
    documents: Record<string, unknown>,
    answer: () => Response = probeAnswer,
  ): Promise<Harness> {
    const h = setup();
    h.fetch.mockResolvedValue(answer());
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents, media: {} });
    h.idle();
    await flush();
    expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    return h;
  }

  it('a value edit keeps the locator, and validation passes', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    document.body.innerHTML = '<h1>Hello world</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello world' } },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);

    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'Hello world',
        tag: 'H1',
      },
    ]);
  });

  it('a locator whose old element now shows another field fails and the click falls back to text', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello edited' } },
      media: {},
    });
    // The edited page now puts another field in the element the title locator
    // pointed at.
    document.body.innerHTML = '<h1>Another field</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Another field', tag: 'H1' },
    ]);

    // The failed locator was dropped, so even after the old text returns the
    // click is not mapped by that stale locator.
    document.body.innerHTML = '<h1>Hello edited</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toHaveLength(2);
    expect(clicksOf(h)[1]).toEqual({
      type: 'preview:click',
      text: 'Hello edited',
      tag: 'H1',
    });
  });

  it('adding a list item drops that document locators and triggers one idle re-probe after 1 s', async () => {
    const h = await armed({
      'blog/a': { title: 'Hello', tags: ['a'] },
    });
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    // The document's locators are gone before the re-probe runs.
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    expect(h.fetch).toHaveBeenCalledTimes(1);

    // Another structural change and a value draft coalesce into one re-probe,
    // at least one second after the last draft.
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['b', 'a'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(600);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello there', tags: ['b', 'a'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(999);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('scroll-to falls back to the text match for a string, and answers no for a number', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><p>xcms1x Hello</p><span>900000002</span></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['title'],
              kind: 'string',
            },
            xcms2x: {
              document: 'blog/a',
              path: ['price'],
              kind: 'number',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { title: 'Hello', price: 10 } }, answer);

    // The string's old element index no longer holds a P; the text match finds
    // the moved paragraph.
    document.body.innerHTML = '<main><h1>Other</h1><p>Hello</p></main>';
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this);
    });
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['title'],
    });
    expect(scrolled[0]?.tagName).toBe('P');
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 1,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'yes',
    });

    // The number's span now holds other text: validation fails, and a number
    // has no text fallback, so the answer is no.
    document.body.innerHTML = '<p>Something</p><span>Other</span>';
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 2,
      document: 'blog/a',
      path: ['price'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 2,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 2,
      found: 'no',
    });
  });

  it('typing 20 characters triggers no probe and keeps the locator valid', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    let title = 'Hello';
    for (let index = 0; index < 20; index++) {
      title += String.fromCharCode(97 + (index % 26));
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { title } },
        media: {},
      });
    }
    document.body.innerHTML = `<h1>${title}</h1>`;
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);

    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      type: 'preview:click',
      document: 'blog/a',
      path: ['title'],
    });
  });

  const visibleLayout = (): void => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
  };

  const scrollSpy = (): Element[] => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this);
    });
    return scrolled;
  };

  it('stops the default action and propagation while edit-clicks is on, and leaves them alone when off', () => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    const button = document.createElement('button');
    button.textContent = 'Read More';
    document.body.append(button);
    let bubbled = 0;
    document.body.addEventListener('click', () => {
      bubbled += 1;
    });
    const onEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(onEvent);
    expect(onEvent.defaultPrevented).toBe(true);
    expect(bubbled).toBe(0);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Read More', tag: 'BUTTON' },
    ]);

    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    const offEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(offEvent);
    expect(offEvent.defaultPrevented).toBe(false);
    expect(bubbled).toBe(1);
    expect(clicksOf(h)).toHaveLength(1);
  });

  it('ignores repeated edit-clicks messages in the same state', () => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    const button = document.createElement('button');
    button.textContent = 'Read More';
    document.body.append(button);
    click(button);
    expect(h.sent).toEqual([]);
  });

  it('finds the nearest ancestor with a locator and reports the clicked element text and tag', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><a title="xcms1x Label"><span>Inner text</span></a></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['title'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { title: 'Inner text' } }, answer);
    document.body.innerHTML =
      '<a title="Inner text"><span>Inner text</span></a>';
    click(document.querySelector('span')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'Inner text',
        tag: 'SPAN',
      },
    ]);
  });

  it('treats a missing click text content as empty', () => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    const button = document.createElement('button');
    document.body.append(button);
    Object.defineProperty(button, 'textContent', { value: null });
    click(button);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: '', tag: 'BUTTON' },
    ]);
  });

  it('sends click text with whitespace collapsed and capped at 200 characters', () => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    const short = document.createElement('p');
    short.textContent = '  a\n\t b  ';
    document.body.append(short);
    click(short);
    const long = document.createElement('p');
    long.textContent = 'x'.repeat(250);
    document.body.append(long);
    click(long);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'a b', tag: 'P' },
      { type: 'preview:click', text: 'x'.repeat(200), tag: 'P' },
    ]);
  });

  it('ignores a click target that is not an element and a click outside any locator', async () => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    const docEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(docEvent);
    expect(clicksOf(h)).toEqual([]);
    expect(docEvent.defaultPrevented).toBe(false);

    const h2 = await armed({ 'blog/a': { title: 'Hello' } });
    const p = document.createElement('p');
    p.textContent = 'Elsewhere';
    document.body.append(p);
    click(p);
    expect(clicksOf(h2)).toEqual([
      { type: 'preview:click', text: 'Elsewhere', tag: 'P' },
    ]);
  });

  it('scroll-to finds a visible element, a hidden element and mismatch paths', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    document.body.innerHTML = '<h1>Hello</h1>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['title'],
    });
    expect(scrolled[0]?.tagName).toBe('H1');
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 1,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 1, found: 'yes' });

    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 2,
      document: 'blog/b',
      path: ['title'],
    });
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 3,
      document: 'blog/a',
      path: ['other'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 2,
      ),
    ).toMatchObject({ found: 'no' });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 3,
      ),
    ).toMatchObject({ found: 'no' });

    const hiddenAnswer = () =>
      Response.json({
        html: '<html><head></head><body><section><div><span>xcms1x Hello</span></div></section></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['title'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const hidden = await armed({ 'blog/a': { title: 'Hello' } }, hiddenAnswer);
    document.body.innerHTML =
      '<section id="panel"><div style="display:none"><span id="target">Hello</span></div></section>';
    visibleLayout();
    const hiddenScrolled = scrollSpy();
    hidden.probe.handle({
      type: 'preview:scroll-to',
      requestId: 4,
      document: 'blog/a',
      path: ['title'],
    });
    expect(hiddenScrolled[0]?.id).toBe('panel');
    expect(
      hidden.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 4,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 4,
      found: 'hidden',
    });
  });

  it('scroll-to text fallback answers no for several matches and no matches', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    document.body.innerHTML = '<main><p>Hello</p><p>Hello</p></main>';
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 5,
      document: 'blog/a',
      path: ['title'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 5,
      ),
    ).toMatchObject({ found: 'no' });

    const h2 = await armed({ 'blog/a': { title: 'Hello' } });
    document.body.innerHTML = '<main><p>Other</p></main>';
    h2.probe.handle({
      type: 'preview:scroll-to',
      requestId: 6,
      document: 'blog/a',
      path: ['title'],
    });
    expect(
      h2.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 6,
      ),
    ).toMatchObject({ found: 'no' });
  });

  it('scroll-to drops a failed locator and tries the next locator of the field', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><p>xcms1x Hello</p><p>xcms1x Hello</p></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['title'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { title: 'Hello' } }, answer);
    document.body.innerHTML = '<main></main><p id="second">Hello</p>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 8,
      document: 'blog/a',
      path: ['title'],
    });
    expect(scrolled[0]?.id).toBe('second');
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 8,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 8, found: 'yes' });
  });

  it('scroll-to falls back to the text match for a link field', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><a href="/contact#xcms1x">Contact</a></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['link'],
              kind: 'link',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { link: '/contact' } }, answer);
    document.body.innerHTML =
      '<main><a id="moved" href="/site/contact">Contact</a></main>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 7,
      document: 'blog/a',
      path: ['link'],
    });
    expect(scrolled[0]?.id).toBe('moved');
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 7,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 7, found: 'yes' });
  });

  it('validates a document absent from the overlay by the tag check alone', async () => {
    const h = await armed({});
    document.body.innerHTML = '<h1>Hello</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'Hello',
        tag: 'H1',
      },
    ]);
  });

  it('reads frontmatter values from a markdown document data', async () => {
    const h = await armed({
      'blog/a': { data: { title: 'Hello' }, body: 'Body' },
    });
    document.body.innerHTML = '<h1>Hello</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('validates image and markdown locators by the tag check alone', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><img src="xcms1x"><div>xcms2x Content</div></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['image'],
              kind: 'image',
            },
            xcms2x: {
              document: 'blog/a',
              path: ['body'],
              kind: 'markdown',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      { 'blog/a': { image: '/old.png', body: 'Old body' } },
      answer,
    );
    document.body.innerHTML = '<img src="/new.png"><div>Changed</div>';
    click(document.querySelector('img')!);
    click(document.querySelector('div')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['image'],
        text: '',
        tag: 'IMG',
      },
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['body'],
        text: 'Changed',
        tag: 'DIV',
      },
    ]);
  });

  it('reads nested list paths and fails invalid or missing paths', async () => {
    const paths: Array<[string, (string | number)[]]> = [
      ['xcms1x', ['blocks', 0, 'title']],
      ['xcms2x', ['blocks', 1, 'title']],
      ['xcms3x', ['blocks', -1, 'title']],
      ['xcms4x', ['blocks', 0.5, 'title']],
      ['xcms5x', ['title', 0]],
      ['xcms6x', ['missing']],
      ['xcms7x', ['blocks', '0', 'title']],
      ['xcms8x', ['toString']],
    ];
    const elements = paths
      .map(([token], index) => `<p>${token} Text ${index}</p>`)
      .join('');
    const tokens: Record<string, ProbeToken> = {};
    paths.forEach(([tokenName, path]) => {
      tokens[tokenName] = { document: 'blog/a', path, kind: 'string' };
    });
    tokens.xcms9x = {
      document: 'list/x',
      path: [0],
      kind: 'string',
    };
    const answer = () =>
      Response.json({
        html: `<html><head></head><body>${elements}<p>xcms9x Hello</p></body></html>`,
        head: { meta: [] },
        documents: ['blog/a', 'list/x'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: { tokens, capped: false },
      });
    const h = await armed(
      {
        'blog/a': { title: 'Root', blocks: [{ title: 'Text 0' }] },
        'list/x': ['Hello'],
      },
      answer,
    );
    document.body.innerHTML = `${paths
      .map((_item, index) => `<p>Text ${index}</p>`)
      .join('')}<p>Hello</p>`;
    for (const paragraph of Array.from(document.querySelectorAll('p'))) {
      click(paragraph);
    }
    expect(clicksOf(h)).toHaveLength(9);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['blocks', 0, 'title'],
    });
    for (const index of [1, 2, 3, 4, 5, 6, 7]) {
      expect(clicksOf(h)[index]).not.toHaveProperty('document');
      expect(clicksOf(h)[index]).not.toHaveProperty('path');
    }
    expect(clicksOf(h)[8]).toMatchObject({
      document: 'list/x',
      path: [0],
    });
  });

  it('invalidates every document locators when another document changes', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { title: 'Hello' },
        'authors/x': { name: 'Ana' },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toEqual({
      type: 'preview:click',
      text: 'Hello',
      tag: 'H1',
    });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[1]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('cancels a pending structural re-probe when the page changes', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('coalesces a structural change during the initial probe into a new probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a'] } },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.fetch.mockResolvedValue(probeAnswer());
    release(probeAnswer());
    await flush();
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
  });

  it('coalesces a structural change while a probe is in flight into a new probe', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['b', 'a'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    release(probeAnswer());
    await flush();
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });

  it('does not schedule another probe for a value edit while the initial probe is in flight', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.idle();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello edited' } },
      media: {},
    });
    release(probeAnswer());
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.sent).toHaveLength(1);
    expect(h.idleCallbacks).toHaveLength(0);
  });

  it('reset removes the click listener, tokens, timers and in-flight probe', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    h.probe.reset();
    const before = clicksOf(h).length;
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 10,
      document: 'blog/a',
      path: ['title'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 10,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 10, found: 'no' });

    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('reset while a probe is in flight discards its answer', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    h.probe.reset();
    release(probeAnswer());
    await flush();
    expect(h.sent).toEqual([]);
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
  });

  it('reset clears a newer page probe still owed by the in-flight probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    h.probe.reset();
    release(probeAnswer());
    await flush();
    expect(h.sent).toEqual([]);
    expect(h.idleCallbacks).toHaveLength(0);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not map a same-tag sibling inserted by a boolean branch to the body field', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><p>xcms1x Body text</p></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['body'],
              kind: 'markdown',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'blog/a': { data: { featured: false }, body: 'Body text' },
      },
      answer,
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { featured: true }, body: 'Body text' },
      },
      media: {},
    });
    document.body.innerHTML = '<main><p>Promo</p><p>Body text</p></main>';
    click(document.querySelectorAll('p')[0]!);
    click(document.querySelectorAll('p')[1]!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Promo', tag: 'P' },
      { type: 'preview:click', text: 'Body text', tag: 'P' },
    ]);
  });

  it('invalidates all the document locators on a boolean toggle and re-probes once after the pause', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><p>xcms1x Body text</p></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['body'],
              kind: 'markdown',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'blog/a': { data: { featured: false }, body: 'Body text' },
      },
      answer,
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { featured: true }, body: 'Body text' },
      },
      media: {},
    });
    document.body.innerHTML = '<main><p>Promo</p><p>Body text</p></main>';
    click(document.querySelectorAll('p')[0]!);
    expect(clicksOf(h)[0]).toEqual({
      type: 'preview:click',
      text: 'Promo',
      tag: 'P',
    });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not validate a missing field in the draft against a wrong same-tag element', async () => {
    const h = await armed({ 'blog/a': {} });
    document.body.innerHTML = '<h1>Other field</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Other field', tag: 'H1' },
    ]);
  });

  it('does not validate a built document without a draft against a wrong same-tag element', async () => {
    const h = await armed({});
    document.body.innerHTML = '<h1>Other field</h1>';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Other field', tag: 'H1' },
    ]);
  });

  it('validates a string field in alt against the attribute and falls back when alt changes', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><img id="cover" alt="xcms1x Alt value"></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['alt'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { alt: 'Alt value' } }, answer);
    document.body.innerHTML = '<img id="cover" alt="Alt value">';
    click(document.querySelector('img')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['alt'],
        text: '',
        tag: 'IMG',
      },
    ]);

    document.body.innerHTML = '<img id="cover" alt="Changed alt">';
    click(document.querySelector('img')!);
    expect(clicksOf(h)).toHaveLength(2);
    expect(clicksOf(h)[1]).toEqual({
      type: 'preview:click',
      text: '',
      tag: 'IMG',
    });
  });

  it('validates attribute-backed strings on click and scroll for every attribute kind', async () => {
    const answer = () =>
      Response.json({
        html: [
          '<html><head></head><body><main>',
          '<img id="alt" alt="xcms1x Alt value">',
          '<a id="title" title="xcms2x Title value">Different link</a>',
          '<button id="aria" aria-label="xcms3x Aria value">Different button</button>',
          '<input id="value" value="xcms4x Input value">',
          '<div id="data" data-label="xcms5x Data value">Different data</div>',
          '<div id="content" content="xcms6x Content value">Different content</div>',
          '</main></body></html>',
        ].join(''),
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['alt'], kind: 'string' },
            xcms2x: { document: 'blog/a', path: ['title'], kind: 'string' },
            xcms3x: { document: 'blog/a', path: ['aria'], kind: 'string' },
            xcms4x: { document: 'blog/a', path: ['value'], kind: 'string' },
            xcms5x: { document: 'blog/a', path: ['data'], kind: 'string' },
            xcms6x: {
              document: 'blog/a',
              path: ['content'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'blog/a': {
          alt: 'Alt value',
          title: 'Title value',
          aria: 'Aria value',
          value: 'Input value',
          data: 'Data value',
          content: 'Content value',
        },
      },
      answer,
    );
    document.body.innerHTML = [
      '<main>',
      '<img id="alt" alt="Alt value">',
      '<a id="title" title="Title value">Different link</a>',
      '<button id="aria" aria-label="Aria value">Different button</button>',
      '<input id="value" value="Input value">',
      '<div id="data" data-label="Data value">Different data</div>',
      '<div id="content" content="Content value">Different content</div>',
      '</main>',
    ].join('');
    const ids = ['alt', 'title', 'aria', 'value', 'data', 'content'];
    for (const id of ids) click(document.getElementById(id)!);
    expect(clicksOf(h).map((message) => message.document)).toEqual(
      Array.from({ length: 6 }, () => 'blog/a'),
    );
    expect(clicksOf(h).map((message) => message.path)).toEqual([
      ['alt'],
      ['title'],
      ['aria'],
      ['value'],
      ['data'],
      ['content'],
    ]);

    visibleLayout();
    const scrolled = scrollSpy();
    ids.forEach((_id, index) => {
      const path = clicksOf(h)[index]?.path;
      expect(path).toBeDefined();
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: index + 1,
        document: 'blog/a',
        path: path as (string | number)[],
      });
    });
    expect(scrolled.map((element) => element.id)).toEqual(ids);
    expect(
      h.sent.filter((message) => message.type === 'preview:scroll-result'),
    ).toEqual(
      ids.map((_id, index) => ({
        type: 'preview:scroll-result',
        requestId: index + 1,
        found: 'yes',
      })),
    );
  });

  it('invalidates all document locators on an enum change and re-probes once', async () => {
    const h = await armed({
      'blog/a': { kind: 'a', title: 'Hello' },
    });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { kind: 'b', title: 'Hello' } },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[1]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('invalidates all document locators on an image field change', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><h1>xcms1x Hello</h1><img src="/a.png#xcms2x"></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
            xcms2x: { document: 'blog/a', path: ['cover'], kind: 'image' },
          },
          capped: false,
        },
      });
    const h = await armed(
      { 'blog/a': { title: 'Hello', cover: '/a.png' } },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    document.body.innerHTML = '<main><h1>Hello</h1><img src="/b.png"></main>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', cover: '/b.png' } },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not re-probe when typing inside one body paragraph', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><p>xcms1x Body.</p></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['body'], kind: 'markdown' },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { data: {}, body: 'Body.' } }, answer);
    let body = 'Body.';
    for (let index = 0; index < 20; index++) {
      body += String.fromCharCode(97 + (index % 26));
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { data: {}, body } },
        media: {},
      });
    }
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('re-probes once when a heading line is added to the body, after the last draft', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><h1>xcms1x Hello</h1><p>xcms2x Body.</p></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
            xcms2x: { document: 'blog/a', path: ['body'], kind: 'markdown' },
          },
          capped: false,
        },
      });
    const h = await armed(
      { 'blog/a': { data: { title: 'Hello' }, body: 'Body.' } },
      answer,
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Hello' }, body: 'Body.\n\n## Heading' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(600);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Edited' }, body: 'Body.\n\n## Heading' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(999);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('until the re-probe answers, clicks and scroll use text for strings and no for other kinds', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><main><h1>xcms1x Hello</h1><img src="/cover.png#xcms2x"></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
            xcms2x: { document: 'blog/a', path: ['cover'], kind: 'image' },
          },
          capped: false,
        },
      });
    const h = await armed(
      { 'blog/a': { featured: false, title: 'Hello', cover: '/cover.png' } },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    document.body.innerHTML =
      '<main><h1>Hello</h1><img src="/cover.png"></main>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { featured: true, title: 'Hello', cover: '/cover.png' },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    click(document.querySelector('img')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
      { type: 'preview:click', text: '', tag: 'IMG' },
    ]);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 20,
      document: 'blog/a',
      path: ['title'],
    });
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 21,
      document: 'blog/a',
      path: ['cover'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 20,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 20, found: 'yes' });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 21,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 21, found: 'no' });
    expect(scrolled[0]?.tagName).toBe('H1');

    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    click(document.querySelector('h1')!);
    click(document.querySelector('img')!);
    expect(clicksOf(h).slice(2)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'Hello',
        tag: 'H1',
      },
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['cover'],
        text: '',
        tag: 'IMG',
      },
    ]);
  });

  it('invalidates another document image and markdown locators when a boolean changes', async () => {
    const answer = (withSiblings: boolean) => () =>
      Response.json({
        html: withSiblings
          ? '<html><head></head><body><section><img src="/promo.png"><img src="/cover.png#xcms1x"></section><section><p>Promo</p><p>xcms2x Body text</p></section></body></html>'
          : '<html><head></head><body><section><img src="/cover.png#xcms1x"></section><section><p>xcms2x Body text</p></section></body></html>',
        head: { meta: [] },
        documents: ['a/one', 'b/two'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'b/two', path: ['image'], kind: 'image' },
            xcms2x: { document: 'b/two', path: ['body'], kind: 'markdown' },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'a/one': { featured: false },
        'b/two': { image: '/cover.png', body: 'Body text' },
      },
      answer(false),
    );
    document.body.innerHTML =
      '<section><img id="b-image" src="/cover.png"></section><section><p id="b-body">Body text</p></section>';
    click(document.getElementById('b-image')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'b/two',
      path: ['image'],
    });
    h.fetch.mockImplementationOnce(() => Promise.resolve(answer(true)()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true },
        'b/two': { image: '/cover.png', body: 'Body text' },
      },
      media: {},
    });
    document.body.innerHTML =
      '<section><img id="promo-image" src="/promo.png"><img id="b-image" src="/cover.png"></section><section><p id="promo-body">Promo</p><p id="b-body">Body text</p></section>';
    for (const id of ['promo-image', 'b-image', 'promo-body', 'b-body'])
      click(document.getElementById(id)!);
    for (const message of clicksOf(h).slice(1)) {
      expect(message).not.toHaveProperty('document');
      expect(message).not.toHaveProperty('path');
    }
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    click(document.getElementById('b-image')!);
    click(document.getElementById('b-body')!);
    click(document.getElementById('promo-image')!);
    click(document.getElementById('promo-body')!);
    expect(clicksOf(h).slice(5)).toEqual([
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['image'],
        text: '',
        tag: 'IMG',
      },
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['body'],
        text: 'Body text',
        tag: 'P',
      },
      { type: 'preview:click', text: '', tag: 'IMG' },
      { type: 'preview:click', text: 'Promo', tag: 'P' },
    ]);
  });

  it('never maps another document when its re-probe fails', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><section><img src="/cover.png#xcms1x"></section></body></html>',
        head: { meta: [] },
        documents: ['a/one', 'b/two'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'b/two', path: ['image'], kind: 'image' },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'a/one': { featured: false },
        'b/two': { image: '/cover.png' },
      },
      answer,
    );
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 500 })),
    );
    document.body.innerHTML =
      '<section><img id="promo-image" src="/promo.png"><img id="b-image" src="/cover.png"></section>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true },
        'b/two': { image: '/cover.png' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    click(document.getElementById('promo-image')!);
    click(document.getElementById('b-image')!);
    for (const message of clicksOf(h)) {
      expect(message).not.toHaveProperty('document');
      expect(message).not.toHaveProperty('path');
    }
  });

  it('never maps another document when its re-probe times out, then retries once after 5 s', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><section><h1>xcms1x Hello</h1></section><section><img src="/cover.png#xcms2x"></section></body></html>',
        head: { meta: [] },
        documents: ['a/one', 'b/two'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'b/two', path: ['title'], kind: 'string' },
            xcms2x: { document: 'b/two', path: ['image'], kind: 'image' },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'a/one': { featured: false },
        'b/two': { title: 'Hello', image: '/cover.png' },
      },
      answer,
    );
    h.fetch.mockImplementation(() => new Promise<Response>(() => undefined));
    document.body.innerHTML =
      '<section><h1 id="b-title">Hello</h1></section><section><img id="b-image" src="/cover.png"></section>';
    visibleLayout();
    scrollSpy();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true },
        'b/two': { title: 'Hello', image: '/cover.png' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(
      h.sent.filter((m) => m.type === 'preview:shown').at(-1),
    ).toMatchObject({ complete: false });
    await vi.advanceTimersByTimeAsync(4999);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(20000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);

    click(document.getElementById('b-title')!);
    click(document.getElementById('b-image')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
      { type: 'preview:click', text: '', tag: 'IMG' },
    ]);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 30,
      document: 'b/two',
      path: ['title'],
    });
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 31,
      document: 'b/two',
      path: ['image'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 30,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 30, found: 'yes' });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 31,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 31, found: 'no' });

    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true, tags: ['a'] },
        'b/two': { title: 'Hello', image: '/cover.png' },
      },
      media: {},
    });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true, tags: ['a', 'b'] },
        'b/two': { title: 'Hello', image: '/cover.png' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(4);
    click(document.getElementById('b-title')!);
    click(document.getElementById('b-image')!);
    expect(clicksOf(h).slice(2)).toEqual([
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['title'],
        text: 'Hello',
        tag: 'H1',
      },
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['image'],
        text: '',
        tag: 'IMG',
      },
    ]);
  });

  it('keeps locators for a string edit in another document without a re-probe', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><section><h1>xcms1x Hello</h1></section><section><p>xcms2x Body text</p></section></body></html>',
        head: { meta: [] },
        documents: ['a/one', 'b/two'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'b/two', path: ['title'], kind: 'string' },
            xcms2x: { document: 'b/two', path: ['body'], kind: 'markdown' },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'a/one': { featured: false },
        'b/two': { title: 'Hello', body: 'Body text' },
      },
      answer,
    );
    document.body.innerHTML =
      '<section><h1 id="b-title">Hello</h1></section><section><p id="b-body">Body text</p></section>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: false },
        'b/two': { title: 'Edited', body: 'Body text' },
      },
      media: {},
    });
    document.getElementById('b-title')!.textContent = 'Edited';
    click(document.getElementById('b-title')!);
    click(document.getElementById('b-body')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['title'],
        text: 'Edited',
        tag: 'H1',
      },
      {
        type: 'preview:click',
        document: 'b/two',
        path: ['body'],
        text: 'Body text',
        tag: 'P',
      },
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
});
