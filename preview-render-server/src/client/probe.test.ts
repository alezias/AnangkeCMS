// @vitest-environment happy-dom

import type { PageMessage } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProbeBridge } from './probe.ts';
import { startProbe } from './probe.ts';

interface Harness {
  probe: ProbeBridge;
  sent: PageMessage[];
  fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
  idle(): void;
  win: Window & typeof globalThis;
}

function setup(): Harness {
  const idleCallbacks: Array<() => void> = [];
  const win = Object.assign(window, {
    requestIdleCallback: (cb: () => void) => {
      idleCallbacks.push(cb);
      return idleCallbacks.length;
    },
  }) as Window & typeof globalThis;
  const sent: PageMessage[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>();
  win.fetch = fetch;
  const probe = startProbe({
    win,
    send: (message) => sent.push(message),
    currentPath: () => '/blog/a',
    frame: '0123456789abcdef0123456789abcdef',
  });
  return {
    probe,
    sent,
    fetch,
    idle: () => idleCallbacks.shift()?.(),
    win,
  };
}

const probeAnswer = () =>
  Response.json({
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

let harness: Harness | undefined;
afterEach(() => {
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
});
