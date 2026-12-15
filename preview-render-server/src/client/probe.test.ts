// @vitest-environment happy-dom

import type { PageMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
      tokens: { xcms1x: { document: 'blog/a', path: ['title'] } },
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
