// @vitest-environment happy-dom

import {
  createMarkdownProcessor,
  type RemarkPlugin,
} from '@astrojs/markdown-remark';
import {
  type AddedItem,
  type PageMessage,
  PROBE_KINDS,
  type ProbeToken,
} from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProbe, probeResult, replaceEntry } from '../overlay/probe.ts';
import * as clickModule from './click.ts';
import type { HoverAsk, Spot } from './outline.ts';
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
  /** Puts `body` on the page as a render of the last draft: the page and the render's HTML are the same. */
  page(body: string): void;
}

const probes: ProbeBridge[] = [];

// A scroll-to lands its element through the landing module. The tests record the element it is given, which is the
// element the probe chose (the visible ancestor of a hidden one); where the page moves is tested in landing.test.ts.
const revealed = vi.hoisted(() => ({
  sink: undefined as Element[] | undefined,
  /** Whether each reveal was of a whole list item or group. */
  whole: [] as (boolean | undefined)[],
  /** What the view check answers, and what it was asked about. */
  inView: false as boolean | ((element: Element) => boolean),
  checked: [] as Element[],
}));
vi.mock('./landing.ts', async (importOriginal) => ({
  // Which element stands for one, and that the body never does, is the real rule.
  boxOf: (await importOriginal<typeof import('./landing.ts')>()).boxOf,
  isInView: (element: Element) => {
    revealed.checked.push(element);
    return typeof revealed.inView === 'function'
      ? revealed.inView(element)
      : revealed.inView;
  },
  revealElement: (element: Element, _win: unknown, whole?: boolean) => {
    revealed.sink?.push(element);
    revealed.whole.push(whole);
  },
}));

// The box of a highlight is drawn by the outline module. The tests record what the probe asks it to show; how it is drawn
// is tested in outline.test.ts.
const outlined = vi.hoisted(() => ({
  made: 0,
  calls: [] as [Element | undefined, 'field' | 'positions' | undefined][],
  /** The tag each show was given, in the order of `calls`. */
  texts: [] as (string | undefined)[],
  /** Whether each show was for a field that nobody sees, in the order of `calls`. */
  broken: [] as (boolean | undefined)[],
  /** The blocks of a body each show was given, in the order of `calls`. */
  blocks: [] as (readonly Element[] | undefined)[],
  /** The text each corner tag shows after a call: undefined for a hide. */
  corners: [] as (string | undefined)[],
  /** The text the corner tag shows now, which a call keeps through a change of text, as outline.ts does. */
  cornerShown: undefined as string | undefined,
  tints: [] as [string, boolean | undefined][],
  /** What each call of `added` was given. */
  added: [] as (readonly Spot[])[],
  ended: 0,
  /** The movements of a mouse given to the module, and the last question it was given. */
  points: [] as MouseEvent[],
  ask: undefined as HoverAsk | undefined,
  heard: [] as unknown[],
}));
vi.mock('./outline.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./outline.ts')>();
  return {
    createOutline: (win: Window & typeof globalThis) => {
      outlined.made += 1;
      return {
        show: (
          next: Element | undefined,
          why?: 'field' | 'positions',
          text?: string,
          broken?: boolean,
          blocks?: readonly Element[],
        ) => {
          outlined.blocks.push(blocks);
          outlined.calls.push([next, why]);
          outlined.texts.push(text);
          outlined.broken.push(broken);
        },
        corner: (
          text: string | undefined,
          known: boolean,
          why?: 'field' | 'positions',
        ) => {
          const keeps = outlined.cornerShown !== undefined && why !== 'field';
          outlined.cornerShown =
            text !== undefined && (known || keeps) ? text : undefined;
          outlined.corners.push(outlined.cornerShown);
        },
        added: (spots: readonly Spot[]) => {
          outlined.added.push(spots);
        },
        itemOf: actual.createOutline(
          win,
          (element) => element,
          () => undefined,
          () => undefined,
        ).itemOf,
        end: () => {
          outlined.ended += 1;
        },
        point: (event: MouseEvent, ask: HoverAsk) => {
          outlined.points.push(event);
          outlined.ask = ask;
        },
        hear: (data: unknown) => {
          outlined.heard.push(data);
        },
        tint: (place: readonly number[], up?: boolean) => {
          outlined.tints.push([String(place), up]);
          let node: Element | undefined = win.document.body;
          for (const index of place) node = node?.children[index];
          return node;
        },
      };
    },
  };
});

/** A module that is already there: its loader calls back at once, so a click is answered in the tick it is made. What a
 *  click does while the module still loads has its own tests. */
const loaded = <Module>(module: Module): PromiseLike<Module> => ({
  // biome-ignore lint/suspicious/noThenProperty: a stand-in for a promise that has already answered
  then: (done) => Promise.resolve(done?.(module) as never),
});

function setup({
  noIdle = false,
  bundleId = () => null,
  currentPath = () => '/blog/a',
  loadOutline = () => import('./outline.ts'),
  loadClick = () => loaded(clickModule),
}: {
  noIdle?: boolean;
  bundleId?: () => string | null;
  currentPath?: () => string;
  loadOutline?: Parameters<typeof startProbe>[0]['loadOutline'];
  loadClick?: Parameters<typeof startProbe>[0]['loadClick'];
} = {}): Harness {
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
    currentPath,
    frame: '0123456789abcdef0123456789abcdef',
    bundleId,
    loadOutline,
    loadClick,
  });
  probes.push(probe);
  const announce = probe.rendered.bind(probe);
  let lastRender: Parameters<ProbeBridge['rendered']> | undefined;
  // A render announced without HTML is a page that is exactly its render: the live page's HTML stands in.
  probe.rendered = (...args) => {
    lastRender = args;
    announce(args[0], args[1], args[2], args.length > 3 ? args[3] : liveHtml());
  };
  return {
    page(body) {
      document.body.innerHTML = body;
      if (lastRender !== undefined)
        announce(lastRender[0], lastRender[1], lastRender[2], liveHtml());
    },
    probe,
    sent,
    fetch,
    idleCallbacks,
    idle: () => idleCallbacks.shift()?.cb(),
    win,
  };
}

const liveHtml = (): string => document.documentElement.outerHTML;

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
  revealed.sink = undefined;
  revealed.inView = false;
  revealed.whole.length = 0;
  revealed.checked.length = 0;
  document.body.innerHTML = '';
});

describe('startProbe: edit-clicks and clicks', () => {
  it('a click while edit-clicks is on is reported with text, tag and point', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    const button = document.createElement('button');
    button.textContent = 'Read More';
    document.body.append(button);
    button.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: 12,
        clientY: 34,
      }),
    );
    expect(harness.sent).toEqual([
      {
        type: 'preview:click',
        text: 'Read More',
        tag: 'BUTTON',
        x: 12,
        y: 34,
        target: 'text',
        whole: true,
      },
    ]);
  });

  it.each([
    ['<img alt="a">', 'img', 'image'],
    ['<picture><source></picture>', 'source', 'image'],
    ['<svg><text>label</text></svg>', 'text', 'image'],
    ['<video></video>', 'video', 'image'],
    ['<p>words</p>', 'p', 'text'],
    ['<figure><img alt="a"></figure>', 'figure', 'other'],
    ['<div> </div>', 'div', 'other'],
  ])('reports what was clicked: %s', (html, selector, target) => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.body.innerHTML = html;
    document
      .querySelector(selector)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(harness.sent).toEqual([expect.objectContaining({ target })]);
  });

  it('carries the mark of the clicked place', async () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    await Promise.resolve();
    document.body.innerHTML = '<p data-cms="blog/a#price">9.00</p>';
    document
      .querySelector('p')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(harness.sent).toEqual([
      expect.objectContaining({ mark: 'blog/a#price' }),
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

// Runs `run` with the document's adoptedStyleSheets accessor taken away, so the page looks as it does in a browser
// without constructed style sheets, then puts it back.
const withoutAdoptedStyleSheets = (run: () => void): void => {
  let owner: object | null = document;
  while (owner !== null && !Object.hasOwn(owner, 'adoptedStyleSheets')) {
    owner = Object.getPrototypeOf(owner);
  }
  if (owner === null) throw new Error('no adoptedStyleSheets accessor');
  const descriptor = Object.getOwnPropertyDescriptor(
    owner,
    'adoptedStyleSheets',
  );
  delete (owner as { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
  try {
    run();
  } finally {
    if (descriptor !== undefined)
      Object.defineProperty(owner, 'adoptedStyleSheets', descriptor);
  }
};

describe('startProbe: the picker pointer', () => {
  afterEach(() => {
    document.adoptedStyleSheets = [];
  });

  it('adds a crosshair sheet and a frame sheet on edit-clicks, however often it is turned on', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(document.adoptedStyleSheets).toHaveLength(2);
    expect(document.adoptedStyleSheets[0]?.cssRules[0]?.cssText).toContain(
      'cursor: crosshair',
    );
    const frames = document.adoptedStyleSheets[1]?.cssRules[0] as CSSStyleRule;
    expect(frames.selectorText).toBe('iframe, object, embed');
    expect(frames.style.getPropertyValue('pointer-events')).toBe('none');
    expect(frames.style.getPropertyPriority('pointer-events')).toBe(
      'important',
    );
  });

  it('covers the button of a file input with the crosshair too', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    const rule = document.adoptedStyleSheets[0]?.cssRules[0]?.cssText;
    expect(rule).toContain('*::file-selector-button');
    expect(rule).toContain('cursor: crosshair !important');
  });

  it('removes its sheets on Browse and adds it again on the next Edit', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    harness.probe.handle({ type: 'preview:edit-clicks', on: false });
    expect(document.adoptedStyleSheets).toHaveLength(0);
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(document.adoptedStyleSheets).toHaveLength(2);
  });

  it('keeps a sheet the site adopted itself, on and off', () => {
    harness = setup();
    const site = new harness.win.CSSStyleSheet();
    document.adoptedStyleSheets = [site];
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(document.adoptedStyleSheets).toHaveLength(3);
    expect(document.adoptedStyleSheets[0]).toBe(site);
    harness.probe.handle({ type: 'preview:edit-clicks', on: false });
    expect(document.adoptedStyleSheets).toHaveLength(1);
    expect(document.adoptedStyleSheets[0]).toBe(site);
  });

  it('is removed by reset', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:edit-clicks', on: true });
    harness.probe.reset();
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it('leaves clicks reported on a page without adopted style sheets', () => {
    const bridge = setup();
    harness = bridge;
    withoutAdoptedStyleSheets(() => {
      bridge.probe.handle({ type: 'preview:edit-clicks', on: true });
      const button = document.createElement('button');
      button.textContent = 'Read More';
      document.body.append(button);
      button.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      );
    });
    expect(bridge.sent).toEqual([
      {
        type: 'preview:click',
        text: 'Read More',
        tag: 'BUTTON',
        x: 0,
        y: 0,
        target: 'text',
        whole: true,
      },
    ]);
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
  const options = {
    json: false as const,
    exclude: { 'blog/a': [['tags', 0]] },
  };

  const renderAndShow = async (h: Harness) => {
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    const body = JSON.parse(String(h.fetch.mock.calls[0]![1]?.body));
    const shown = h.sent.find((m) => m.type === 'preview:shown');
    return { probe: body.probe, shown };
  };

  it('asks for the probe the editor sent options for, and reports them', async () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:probe-options', options });
    const { probe, shown } = await renderAndShow(harness);
    expect(probe).toEqual(options);
    expect(shown).toMatchObject({ options });
  });

  it('asks for a plain probe without options, and reports none', async () => {
    harness = setup();
    const { probe, shown } = await renderAndShow(harness);
    expect(probe).toBe(true);
    expect(shown).not.toHaveProperty('options');
  });

  it('does not start a probe for probe options', () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:probe-options', options });
    harness.idle();
    expect(harness.fetch).not.toHaveBeenCalled();
    expect(harness.sent).toEqual([]);
  });

  it('forgets the probe options on reset', async () => {
    harness = setup();
    harness.probe.handle({ type: 'preview:probe-options', options });
    harness.probe.reset();
    const { probe } = await renderAndShow(harness);
    expect(probe).toBe(true);
  });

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
      documents: {
        'blog/a': {
          body: [['title']],
          head: [],
          allocated: [['title']],
        },
      },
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

  it('takes the mark of the end of a body for no place that shows it', async () => {
    harness = setup();
    harness.fetch.mockResolvedValue(
      Response.json({
        ...probePayload(),
        html: '<html><head><title>T</title></head><body><p>Two xcms2x</p></body></html>',
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['body'], kind: 'markdown' },
            xcms2x: {
              document: 'blog/a',
              path: ['body'],
              kind: 'markdown',
              end: 'last',
            },
          },
          capped: false,
        },
      }),
    );
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.find((m) => m.type === 'preview:shown'),
      ).toMatchObject({
        documents: { 'blog/a': { body: [], allocated: [['body']] } },
      }),
    );
  });

  it('reports a token the probe allocated even when the page did not locate it', async () => {
    harness = setup();
    harness.fetch.mockResolvedValue(
      Response.json({
        ...probePayload(),
        html: '<html><head><title>T</title></head><body><pre><code>x</code></pre></body></html>',
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['body'], kind: 'markdown' },
          },
          capped: false,
        },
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
    expect(harness.sent.find((m) => m.type === 'preview:shown')).toEqual({
      type: 'preview:shown',
      path: '/blog/a',
      documents: {
        'blog/a': {
          body: [],
          head: [],
          allocated: [['body']],
        },
      },
      complete: true,
    });
  });

  it('places a field by the one of its two markers that the page shows', async () => {
    harness = setup();
    const field = { document: 'blog/a', path: ['title'], kind: 'string' };
    harness.fetch.mockResolvedValue(
      Response.json({
        ...probePayload(),
        probe: {
          // The page kept the value of an earlier render, so the marker of this one is nowhere.
          tokens: { xcms1x: field, xcms4x: field },
          capped: false,
          skipped: { 'blog/a': [['title']] },
        },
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
    expect(harness.sent.find((m) => m.type === 'preview:shown')).toMatchObject({
      documents: {
        'blog/a': { body: [['title']], head: [], allocated: [['title']] },
      },
      complete: true,
    });
    expect(
      harness.sent.find((m) => m.type === 'preview:shown'),
    ).not.toHaveProperty(['documents', 'blog/a', 'skipped']);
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

  it('probes once when the bundle changes with the same path and read documents', async () => {
    let bundle = 'bundle-one';
    harness = setup({ bundleId: () => bundle });
    harness.fetch.mockImplementation(async () => probeAnswer());
    const draft = { documents: { 'blog/a': {} }, media: {} };
    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((message) => message.type === 'preview:shown'),
      ).toHaveLength(1),
    );
    expect(harness.fetch).toHaveBeenCalledOnce();

    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    expect(harness.idleCallbacks).toHaveLength(0);

    bundle = 'bundle-two';
    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    expect(harness.idleCallbacks).toHaveLength(1);
    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((message) => message.type === 'preview:shown'),
      ).toHaveLength(2),
    );
    expect(harness.fetch).toHaveBeenCalledTimes(2);
    expect(harness.idleCallbacks).toHaveLength(0);

    harness.probe.rendered('/blog/a', ['blog/a'], draft);
    expect(harness.idleCallbacks).toHaveLength(0);
    expect(harness.fetch).toHaveBeenCalledTimes(2);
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

  it('answers with the draft of the render its probe started for, when a later render lands before the answer', async () => {
    harness = setup();
    let release: (response: Response) => void = () => undefined;
    harness.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
      draftId: 1,
    });
    harness.idle();
    await vi.waitFor(() => expect(harness?.fetch).toHaveBeenCalledOnce());

    // Draft 2 renders the same page and reads while the probe of draft 1 is in flight.
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
      draftId: 2,
    });
    release(probeAnswer());
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((m) => m.type === 'preview:shown'),
      ).toHaveLength(1),
    );
    expect(harness.sent.find((m) => m.type === 'preview:shown')).toMatchObject({
      draftId: 1,
    });
  });

  // The shell's half of these cases is in cms-editor's shell.test.ts ("a probe answer that comes before the run of its
  // key opens"): it holds or takes this one answer, since the bridge does not probe the unchanged key again.
  it.each([
    {
      name: 'another key, answered before the next draft renders',
      renders: [
        { reads: ['blog/a'], draftId: 1 },
        { reads: ['blog/b'], draftId: 2 },
      ],
      answered: 'before' as const,
      next: { reads: ['blog/b'], draftId: 3 },
      drafts: [1, 2],
    },
    {
      name: 'another key, answered after the next draft renders',
      renders: [
        { reads: ['blog/a'], draftId: 1 },
        { reads: ['blog/b'], draftId: 2 },
      ],
      answered: 'after' as const,
      next: { reads: ['blog/b'], draftId: 3 },
      drafts: [1, 2],
    },
    {
      name: 'the same key, answered before the next draft renders',
      renders: [{ reads: ['blog/b'], draftId: 1 }],
      answered: 'before' as const,
      next: { reads: ['blog/b'], draftId: 2 },
      drafts: [1],
    },
    {
      name: 'the same key, answered after the next draft renders',
      renders: [{ reads: ['blog/b'], draftId: 1 }],
      answered: 'after' as const,
      next: { reads: ['blog/b'], draftId: 2 },
      drafts: [1],
    },
  ])(
    'probes a key once, for the draft it started with: $name',
    async ({ renders, answered, next, drafts }) => {
      harness = setup();
      const h = harness;
      const shownDrafts = () =>
        h.sent.flatMap((m) => (m.type === 'preview:shown' ? [m.draftId] : []));
      let release: (response: Response) => void = () => undefined;
      for (const [index, item] of renders.entries()) {
        h.fetch.mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
        );
        h.probe.rendered('/blog/a', item.reads, {
          documents: {},
          media: {},
          draftId: item.draftId,
        });
        h.idle();
        await vi.waitFor(() =>
          expect(h.fetch).toHaveBeenCalledTimes(index + 1),
        );
        // Every probe but the last answers at once; the last answers before or after the next draft renders.
        if (index < renders.length - 1) {
          release(probeAnswer());
          await vi.waitFor(() => expect(shownDrafts()).toHaveLength(index + 1));
        }
      }
      const renderNext = () =>
        h.probe.rendered('/blog/a', next.reads, {
          documents: {},
          media: {},
          draftId: next.draftId,
        });
      if (answered === 'after') renderNext();
      release(probeAnswer());
      await vi.waitFor(() => expect(shownDrafts()).toHaveLength(drafts.length));
      if (answered === 'before') renderNext();
      // The next draft has the probed key: no probe is scheduled or sent for it.
      expect(h.idleCallbacks).toHaveLength(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(h.fetch).toHaveBeenCalledTimes(renders.length);
      expect(shownDrafts()).toStrictEqual(drafts);
    },
  );

  it('answers with the draft of the render the probe starts after, and no draft id for a render without one', async () => {
    harness = setup();
    harness.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
      draftId: 4,
    });
    harness.fetch.mockResolvedValue(probeAnswer());
    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((m) => m.type === 'preview:shown'),
      ).toHaveLength(1),
    );
    expect(harness.sent.find((m) => m.type === 'preview:shown')).toMatchObject({
      draftId: 4,
    });

    harness.probe.reset();
    harness.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    harness.idle();
    await vi.waitFor(() =>
      expect(
        harness?.sent.filter((m) => m.type === 'preview:shown'),
      ).toHaveLength(2),
    );
    expect(harness.sent.at(-1)).not.toHaveProperty('draftId');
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

  it('passes a short idle timeout and probes nothing without requestIdleCallback', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    expect(h.idleCallbacks[0]?.options).toEqual({ timeout: 100 });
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

  it('groups body, head and allocated tokens per document, keeping unlocated tokens in allocated', async () => {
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
    h.page('<h1>Hello</h1><p>B</p>');
    h.idle();
    await flush();
    expect(h.sent).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {
          'blog/a': {
            body: [['title']],
            head: [['meta']],
            allocated: [['title'], ['meta']],
          },
          'blog/b': {
            body: [['other']],
            head: [],
            allocated: [['missing'], ['other']],
          },
        },
        complete: true,
      },
    ]);
  });

  it.each<[string, Response | Error]>([
    [
      'an HTTP failure',
      new Response(JSON.stringify(probePayload()), { status: 503 }),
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

  it.each(PROBE_KINDS)(
    'accepts a token of kind %s, a kind of the protocol list',
    async (kind) => {
      const h = setup();
      h.fetch.mockResolvedValue(
        Response.json({
          ...probePayload(),
          probe: {
            tokens: { xcms1x: { document: 'blog/a', path: ['title'], kind } },
            capped: false,
          },
        }),
      );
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
          documents: {
            'blog/a': { body: [['title']], head: [], allocated: [['title']] },
          },
          complete: true,
        },
      ]);
    },
  );

  it.each(['String', 'boolean', '', 'toString', '__proto__'])(
    'answers complete: false on a token of kind %j, which the protocol list does not have',
    async (kind) => {
      const h = setup();
      h.fetch.mockResolvedValue(
        Response.json({
          ...probePayload(),
          probe: {
            tokens: { xcms1x: { document: 'blog/a', path: ['title'], kind } },
            capped: false,
          },
        }),
      );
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
    },
  );

  it('clears the probing flag after a failure so the page can probe again', async () => {
    const h = setup();
    h.fetch.mockResolvedValueOnce(new Response('nope', { status: 503 }));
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
    h.sent
      .filter((m) => m.type === 'preview:click')
      // Where and what was clicked has its own tests.
      .map(({ x: _x, y: _y, target: _target, href: _href, ...rest }) => rest);

  const click = (element: Element): void => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  };

  /** A click that no probe answers: with a probe due, it gets its answer at the time limit. */
  const clickUnanswered = async (element: Element): Promise<void> => {
    click(element);
    await vi.advanceTimersByTimeAsync(5000);
  };

  /** Lets the probe that is due run and fail, so that none is due for a while. */
  const failDueProbe = async (h: Harness): Promise<void> => {
    h.fetch.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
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

  it('keeps the position of a value that starts with a link or bold text', async () => {
    const h = await armed({
      'blog/a': {
        title:
          '[Start here](/start) and **bold** then a long text that goes well past the first forty characters',
      },
    });
    const answer =
      '<a href="/start">Start here</a> and <b>bold</b> then a long text that goes well past the first forty characters';
    h.page(`<h1>${answer}</h1>`);
    click(document.querySelector('a')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
      tag: 'A',
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[1]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('does not open the field that had a position before a sorted list changed its order', async () => {
    const before = [{ title: 'Zulu' }, { title: 'Alpha' }];
    const after = [{ title: 'Aardvark' }, { title: 'Alpha' }];
    const h = await armed(
      { 'blog/a': { cards: before } },
      answerFor('<ul><li>xcms2x Alpha</li><li>xcms1x Zulu</li></ul>', {
        xcms1x: {
          document: 'blog/a',
          path: ['cards', 0, 'title'],
          kind: 'string',
        },
        xcms2x: {
          document: 'blog/a',
          path: ['cards', 1, 'title'],
          kind: 'string',
        },
      }),
    );
    const html = '<ul><li>Aardvark</li><li>Alpha</li></ul>';
    document.body.innerHTML = html;
    h.probe.rendered(
      '/blog/a',
      ['blog/a'],
      { documents: { 'blog/a': { cards: after } }, media: {} },
      html,
    );
    const scrolled = scrollSpy();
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
      path: ['cards', 1, 'title'],
    });
    vi.restoreAllMocks();
    expect(scrolled.map((element) => element.textContent)).toEqual(['Alpha']);
    for (const item of Array.from(document.querySelectorAll('li'))) click(item);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Aardvark', tag: 'LI' },
      { type: 'preview:click', text: 'Alpha', tag: 'LI' },
    ]);
  });

  it('does not open another field when the tokens changed the order of a sorted list that has no draft', async () => {
    const titleOf = (index: number): ProbeToken => ({
      document: 'blog/a',
      path: ['cards', index, 'title'],
      kind: 'string',
    });
    const h = await armed(
      {},
      answerFor(
        '<ul><li>Alpha Beta xcms1x</li><li>Alpha xcms2x</li><li>Rank 7 of Gamma xcms4x</li></ul>',
        {
          xcms1x: titleOf(1),
          xcms2x: titleOf(0),
          xcms4x: titleOf(2),
        },
      ),
    );
    h.page(
      '<ul><li>Alpha</li><li>Alpha Beta</li><li>Rank 7 of Gamma</li></ul>',
    );
    for (const item of Array.from(document.querySelectorAll('li'))) click(item);
    const clicks = clicksOf(h);
    expect(clicks.slice(0, 2)).toEqual([
      { type: 'preview:click', text: 'Alpha', tag: 'LI' },
      { type: 'preview:click', text: 'Alpha Beta', tag: 'LI' },
    ]);
    expect(clicks[2]).toMatchObject({ document: 'blog/a' });
  });

  it('does not open a document without a draft when an edit of another one moved its card', async () => {
    const tokens: Record<string, ProbeToken> = {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      xcms2x: { document: 'blog/b', path: ['title'], kind: 'string' },
    };
    const h = await armed(
      { 'blog/a': { title: 'Zulu' } },
      answerFor('<ul><li>Bravo xcms2x</li><li>Zulu xcms1x</li></ul>', tokens),
    );
    const html = '<ul><li>Alpha</li><li>Bravo</li></ul>';
    document.body.innerHTML = html;
    h.probe.rendered(
      '/blog/a',
      ['blog/a'],
      { documents: { 'blog/a': { title: 'Alpha' } }, media: {} },
      html,
    );
    for (const item of Array.from(document.querySelectorAll('li'))) click(item);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Alpha', tag: 'LI' },
      { type: 'preview:click', text: 'Bravo', tag: 'LI' },
    ]);
  });

  it('does not open the link of another document without a draft when an edit moved its card', async () => {
    const link = (document: string): ProbeToken => ({
      document,
      path: ['url'],
      kind: 'link',
    });
    const h = await armed(
      {},
      answerFor(
        '<a href="/plans/1#xcms1x">Go</a><a href="/plans/2#xcms2x">Go</a><a href="/plans/3#top#xcms3x">Go</a>',
        { xcms1x: link('b/a'), xcms2x: link('b/b'), xcms3x: link('b/c') },
      ),
    );
    h.page(
      '<a href="/plans/2">Go</a><a href="/plans/1">Go</a><a href="/plans/3#top">Go</a>',
    );
    for (const item of Array.from(document.querySelectorAll('a'))) click(item);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Go', tag: 'A', whole: true },
      { type: 'preview:click', text: 'Go', tag: 'A', whole: true },
      {
        type: 'preview:click',
        text: 'Go',
        tag: 'A',
        whole: true,
        document: 'b/c',
        path: ['url'],
      },
    ]);
  });

  it('tells apart two texts without a draft that differ only in digits', async () => {
    const title = (document: string): ProbeToken => ({
      document,
      path: ['title'],
      kind: 'string',
    });
    const h = await armed(
      {},
      answerFor('<p>2024 review xcms1x</p><p>2025 review xcms2x</p>', {
        xcms1x: title('blog/a'),
        xcms2x: title('blog/b'),
      }),
    );
    h.page('<p>2025 review</p><p>2024 review</p>');
    for (const item of Array.from(document.querySelectorAll('p'))) click(item);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: '2025 review', tag: 'P' },
      { type: 'preview:click', text: '2024 review', tag: 'P' },
    ]);
  });

  it('tells apart phone numbers and long numbers without a draft', async () => {
    const phone = (document: string): ProbeToken => ({
      document,
      path: ['phone'],
      kind: 'string',
    });
    const h = await armed(
      {},
      answerFor(
        '<p>+1 (555) 111-2222 xcms1x</p><p>+1 (555) 333-4444 xcms2x</p><p>5551112222 xcms3x</p><p>5553334444 xcms4x</p>',
        {
          xcms1x: phone('team/a'),
          xcms2x: phone('team/b'),
          xcms3x: phone('team/c'),
          xcms4x: phone('team/d'),
        },
      ),
    );
    h.page(
      '<p>+1 (555) 333-4444</p><p>+1 (555) 111-2222</p><p>9995550000</p><p>5553334444</p>',
    );
    for (const item of Array.from(document.querySelectorAll('p'))) click(item);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: '+1 (555) 333-4444', tag: 'P' },
      { type: 'preview:click', text: '+1 (555) 111-2222', tag: 'P' },
      { type: 'preview:click', text: '9995550000', tag: 'P' },
      {
        type: 'preview:click',
        text: '5553334444',
        tag: 'P',
        document: 'team/d',
        path: ['phone'],
      },
    ]);
  });

  it('keeps the position of a link whose address holds an encoded token', async () => {
    const h = await armed(
      {},
      answerFor('<a href="/share?u=%2Fa%23xcms1x">Share</a>', {
        xcms1x: { document: 'blog/a', path: ['url'], kind: 'link' },
      }),
    );
    h.page('<a href="/share?u=%2Fa">Share</a>');
    click(document.querySelector('a')!);
    expect(clicksOf(h)[0]).toMatchObject({ document: 'blog/a' });
  });

  it('keeps the position of a text without a draft that holds a noscript', async () => {
    const h = await armed(
      {},
      answerFor('<p>Hello xcms1x<noscript><b>No script</b></noscript></p>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      }),
    );
    const html = '<p>Hello<noscript><b>No script</b></noscript></p>';
    h.page(html);
    // A page that runs scripts holds the content of a noscript as text.
    document.querySelector('noscript')!.textContent = '<b>No script</b>';
    click(document.querySelector('p')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('keeps the position of an attribute in a document that has no draft', async () => {
    const h = await armed(
      {},
      answerFor('<a title="Read it xcms1x">Go</a>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      }),
    );
    h.page('<a title="Read it">Go</a>');
    click(document.querySelector('a')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });

  it('does not trust positions of a list that a script reordered after the render', async () => {
    const h = await armed(
      { 'blog/a': { title: 'Alpha', subtitle: 'Beta' } },
      answerFor('<main><p>xcms1x Alpha</p><p>xcms2x Beta</p></main>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
        xcms2x: { document: 'blog/a', path: ['subtitle'], kind: 'string' },
      }),
    );
    h.page('<main><p id="a">Alpha</p><p id="b">Beta</p></main>');
    const main = document.querySelector('main')!;
    main.append(document.getElementById('a')!);
    click(document.getElementById('a')!);
    click(document.getElementById('b')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Alpha', tag: 'P' },
      { type: 'preview:click', text: 'Beta', tag: 'P' },
    ]);
  });

  it('does not trust a position whose element a script gave other text', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.page('<h1>Hello</h1>');
    document.querySelector('h1')!.textContent = 'Added by a script';
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Added by a script', tag: 'H1' },
    ]);
  });

  it.each(['markdown', 'image'] as const)(
    'keeps the position of a %s block whose text a script changed',
    async (kind) => {
      const h = await armed(
        { 'blog/a': { title: 'Hello' } },
        answerFor('<div>xcms1x Hello</div>', {
          xcms1x: { document: 'blog/a', path: ['title'], kind },
        }),
      );
      h.page('<div><pre>code</pre></div>');
      document.querySelector('pre')!.append('Copy');
      click(document.querySelector('pre')!);
      click(document.querySelector('pre')!);
      for (const message of clicksOf(h))
        expect(message).toMatchObject({ document: 'blog/a', path: ['title'] });
      expect(clicksOf(h)).toHaveLength(2);
    },
  );

  it('does not trust a text position on a page whose probe render had another shape', async () => {
    const h = await armed(
      { 'blog/a': { subtitle: 'Beta' } },
      answerFor('<main><p>xcms1x Beta</p></main>', {
        xcms1x: { document: 'blog/a', path: ['subtitle'], kind: 'string' },
      }),
    );
    h.page('<main><p>News</p><p>Beta</p></main>');
    click(document.querySelector('p')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'News', tag: 'P' },
    ]);
  });

  it('trusts no position when the render html is not known', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered(
      '/blog/a',
      ['blog/a'],
      { documents: { 'blog/a': { title: 'Hello' } }, media: {} },
      undefined,
    );
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
  });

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

    // The render that landed had not this text at the position, so it does not
    // count there.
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
    // The document's locators are gone before the re-probe runs, so a click waits and starts the probe at once.
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    click(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([]);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);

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
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });

  it('scroll-to falls back to the text match for a string, and answers no for an image', async () => {
    const answer = () =>
      Response.json({
        html: '<html><head></head><body><p>xcms1x Hello</p><img src="/a.png#xcms2x"></body></html>',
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
              path: ['cover'],
              kind: 'image',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      { 'blog/a': { title: 'Hello', cover: '/a.png' } },
      answer,
    );

    // The string's old element index no longer holds a P; the text match finds
    // the moved paragraph.
    document.body.innerHTML = '<main><h1>Other</h1><p>Hello</p></main>';
    const scrolled = scrollSpy();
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

    // There is no image where the probe saw it, and an image has no text
    // fallback, so the answer is no.
    document.body.innerHTML = '<p>Something</p><span>Other</span>';
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 2,
      document: 'blog/a',
      path: ['cover'],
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
    h.page(`<h1>${title}</h1>`);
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
    revealed.sink = scrolled;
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
      { type: 'preview:click', text: 'Read More', tag: 'BUTTON', whole: true },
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

  it('probes a page once when edit-clicks is on before its first render', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(0);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.idleCallbacks).toHaveLength(0);
  });

  it('ignores repeated edit-clicks messages in the same state', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    h.sent.length = 0;
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(0);
    h.sent.length = 0;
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
        html: '<html><head></head><body><p>xcms1x<span>Inner text</span></p></body></html>',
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
    h.page('<p><span>Inner text</span></p>');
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
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'yes',
    });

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
      size: true,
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

  it('scroll-to passes over a failed locator and tries the next locator of the field', async () => {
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
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 8,
      found: 'yes',
    });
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
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 7,
      found: 'yes',
    });
  });

  it('validates a document absent from the overlay by the tag check alone', async () => {
    const h = await armed({});
    h.page('<h1>Hello</h1>');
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

  it('reads frontmatter values from a markdown document through their draft path', async () => {
    const answer = () =>
      Response.json({
        ...probePayload(),
        html: '<html><head><title>T</title></head><body><h1>xcms1x Hello</h1></body></html>',
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['data', 'title'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed(
      {
        'blog/a': { data: { title: 'Hello' }, body: 'Body' },
      },
      answer,
    );
    h.page('<h1>Hello</h1>');
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['data', 'title'],
    });
  });

  it('keeps a Markdown body and a frontmatter field named body at their own paths', async () => {
    const answer = () =>
      Response.json({
        ...probePayload(),
        html: '<html><head><title>T</title></head><body><p>xcms1x Front body</p><p>xcms2x Rendered body</p></body></html>',
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['data', 'body'],
              kind: 'string',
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
      {
        'blog/a': {
          data: { title: 'Post', body: 'Front body' },
          body: 'Rendered body',
        },
      },
      answer,
    );
    h.page('<p>Front body</p><p>Rendered body</p>');
    click(document.querySelectorAll('p')[0]!);
    click(document.querySelectorAll('p')[1]!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['data', 'body'],
        text: 'Front body',
        tag: 'P',
      },
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['body'],
        text: 'Rendered body',
        tag: 'P',
      },
    ]);
  });

  it('keeps the body path for a body key of a JSON document', async () => {
    const answer = () =>
      Response.json({
        ...probePayload(),
        html: '<html><head><title>T</title></head><body><p>xcms1x JSON body</p></body></html>',
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['body'],
              kind: 'string',
            },
          },
          capped: false,
        },
      });
    const h = await armed({ 'blog/a': { body: 'JSON body' } }, answer);
    h.page('<p>JSON body</p>');
    click(document.querySelector('p')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['body'],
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
    h.page('<img src="/new.png"><div>Changed</div>');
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

  it('keeps a position the draft has no value for, and drops one whose list item is gone or whose value differs', async () => {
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
    h.page(
      `${paths
        .map((_item, index) => `<p>Text ${index}</p>`)
        .join('')}<p>Hello</p>`,
    );
    for (const paragraph of Array.from(document.querySelectorAll('p'))) {
      click(paragraph);
    }
    expect(clicksOf(h)).toHaveLength(9);
    // The title is text and not a list, and two are set nowhere: there is no value to compare. The one with the text
    // index names a value that is the same as when the probe ran, on an element that shows what the probe had.
    const kept = [0, 4, 5, 6, 7];
    for (const [index, [, path]] of paths.entries()) {
      if (kept.includes(index))
        expect(clicksOf(h)[index]).toMatchObject({ document: 'blog/a', path });
      else expect(clicksOf(h)[index]).not.toHaveProperty('path');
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
    await clickUnanswered(document.querySelector('h1')!);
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
    await clickUnanswered(document.querySelectorAll('p')[0]!);
    await clickUnanswered(document.querySelectorAll('p')[1]!);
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

  it('compares the alt text of an image with the draft, not only its empty text', async () => {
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
    h.page('<img id="cover" alt="Alt value">');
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

    document.querySelector('img')!.setAttribute('alt', 'Changed alt');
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
    h.page(
      [
        '<main>',
        '<img id="alt" alt="Alt value">',
        '<a id="title" title="Title value">Different link</a>',
        '<button id="aria" aria-label="Aria value">Different button</button>',
        '<input id="value" value="Input value">',
        '<div id="data" data-label="Data value">Different data</div>',
        '<div id="content" content="Content value">Different content</div>',
        '</main>',
      ].join(''),
    );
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
      // An attribute that only carries a value says which document its element is about, not that the field stands there.
      [],
      [],
    ]);

    visibleLayout();
    const scrolled = scrollSpy();
    ids.forEach((id, index) => {
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: index + 1,
        document: 'blog/a',
        path: [id],
      });
    });
    // An attribute that shows its value to nobody is no place to go to.
    const shown = ids.slice(0, 4);
    expect(scrolled.map((element) => element.id)).toEqual(shown);
    expect(
      h.sent.filter((message) => message.type === 'preview:scroll-result'),
    ).toEqual(
      ids.map((id, index) => ({
        type: 'preview:scroll-result',
        requestId: index + 1,
        found: shown.includes(id) ? 'yes' : 'no',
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
    await clickUnanswered(document.querySelector('h1')!);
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
    await clickUnanswered(document.querySelector('h1')!);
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
    await clickUnanswered(document.querySelector('h1')!);
    await clickUnanswered(document.querySelector('img')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
      { type: 'preview:click', text: '', tag: 'IMG' },
    ]);
    await failDueProbe(h);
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
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 20,
      found: 'yes',
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 21,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 21, found: 'no' });
    expect(scrolled[0]?.tagName).toBe('H1');

    // The retry of the failed probe.
    await vi.advanceTimersByTimeAsync(5000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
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
    h.page(
      '<section><img id="b-image" src="/cover.png"></section><section><p id="b-body">Body text</p></section>',
    );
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
    h.page(
      '<section><img id="promo-image" src="/promo.png"><img id="b-image" src="/cover.png"></section><section><p id="promo-body">Promo</p><p id="b-body">Body text</p></section>',
    );
    for (const id of ['promo-image', 'b-image', 'promo-body', 'b-body'])
      await clickUnanswered(document.getElementById(id)!);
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
      Promise.resolve(new Response('nope', { status: 503 })),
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

    // The first click starts one more probe, which times out too.
    click(document.getElementById('b-title')!);
    h.idle();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.fetch).toHaveBeenCalledTimes(4);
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
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 30,
      found: 'yes',
    });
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
    expect(h.fetch).toHaveBeenCalledTimes(5);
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
    h.page(
      '<section><h1 id="b-title">Hello</h1></section><section><p id="b-body">Body text</p></section>',
    );
    document.getElementById('b-title')!.textContent = 'Edited';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: false },
        'b/two': { title: 'Edited', body: 'Body text' },
      },
      media: {},
    });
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

  const answerFor =
    (
      html: string,
      tokens: Record<string, ProbeToken>,
      documents: string[] = ['blog/a'],
    ) =>
    () =>
      Response.json({
        html: `<html><head></head><body>${html}</body></html>`,
        head: { meta: [] },
        documents,
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: { tokens, capped: false },
      });

  it('maps same-tag sibling elements to their own fields', async () => {
    const h = await armed(
      { 'blog/a': { title: 'First', subtitle: 'Second' } },
      answerFor('<main><p>xcms1x First</p><p>xcms2x Second</p></main>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
        xcms2x: { document: 'blog/a', path: ['subtitle'], kind: 'string' },
      }),
    );
    h.page('<main><p>First</p><p>Second</p></main>');
    click(document.querySelectorAll('p')[0]!);
    click(document.querySelectorAll('p')[1]!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'First',
        tag: 'P',
      },
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['subtitle'],
        text: 'Second',
        tag: 'P',
      },
    ]);
  });

  describe('a click or a scroll request after a failed probe', () => {
    const busy = () => Promise.resolve(new Response('busy', { status: 503 }));

    /** A page whose first probe failed: it has no positions. */
    async function failed(): Promise<Harness> {
      const h = setup();
      h.fetch.mockImplementationOnce(busy);
      const answer = answerFor('<h1>xcms1x Hello</h1><p>Other</p>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      });
      h.fetch.mockImplementation(() => Promise.resolve(answer()));
      h.probe.handle({ type: 'preview:edit-clicks', on: true });
      document.body.innerHTML = '<h1>Hello</h1><p>Other</p>';
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { title: 'Hello' } },
        media: {},
      });
      h.idle();
      await flush();
      expect(h.fetch).toHaveBeenCalledTimes(1);
      return h;
    }

    /** Runs the probe that is due. */
    const answerProbe = async (h: Harness): Promise<void> => {
      h.idle();
      await vi.advanceTimersByTimeAsync(0);
    };

    const heading = () => document.querySelector('h1')!;
    const mapped = {
      type: 'preview:click',
      document: 'blog/a',
      path: ['title'],
      text: 'Hello',
      tag: 'H1',
    };

    it('starts one more probe for a click and answers the click with it', async () => {
      const h = await failed();
      click(heading());
      expect(clicksOf(h)).toEqual([]);
      expect(h.idleCallbacks).toHaveLength(1);
      await answerProbe(h);

      expect(h.fetch).toHaveBeenCalledTimes(2);
      expect(clicksOf(h)).toEqual([mapped]);
    });

    it('starts one more probe for a scroll request and answers it with it', async () => {
      const h = await failed();
      visibleLayout();
      scrollSpy();
      scrollToTitle(h, 4);
      expect(h.idleCallbacks).toHaveLength(1);
      await answerProbe(h);

      expect(h.fetch).toHaveBeenCalledTimes(2);
      expect(h.sent.at(-1)).toEqual({
        type: 'preview:scroll-result',
        requestId: 4,
        found: 'yes',
      });
    });

    it('starts no more probes for a request of a field edited or a group opened than for any other', async () => {
      const h = await failed();
      h.fetch.mockImplementationOnce(busy);
      const ask = (requestId: number, request: object): void => {
        h.probe.handle({
          type: 'preview:scroll-to',
          requestId,
          document: 'blog/a',
          ...request,
        });
      };
      ask(1, { path: ['title'], ifAway: true });
      expect(h.idleCallbacks).toHaveLength(1);
      await answerProbe(h);

      ask(2, { path: ['seo'] });
      ask(3, { path: ['title'], ifAway: true });

      expect(h.idleCallbacks).toHaveLength(0);
      expect(h.fetch).toHaveBeenCalledTimes(2);
      expect(
        h.sent.filter((message) => message.type === 'preview:scroll-result'),
      ).toEqual(
        [1, 2, 3].map((requestId) => ({
          type: 'preview:scroll-result',
          requestId,
          found: 'no',
        })),
      );
    });

    it('asks again at most once in 30 s', async () => {
      const h = await failed();
      h.fetch.mockImplementationOnce(busy);
      click(heading());
      await answerProbe(h);
      expect(clicksOf(h)).toEqual([
        { type: 'preview:click', text: 'Hello', tag: 'H1' },
      ]);

      await vi.advanceTimersByTimeAsync(29_999);
      click(heading());
      expect(h.idleCallbacks).toHaveLength(0);
      expect(clicksOf(h)).toHaveLength(2);

      await vi.advanceTimersByTimeAsync(1);
      click(heading());
      expect(h.idleCallbacks).toHaveLength(1);
      await answerProbe(h);
      expect(h.fetch).toHaveBeenCalledTimes(3);
      expect(clicksOf(h)[2]).toEqual(mapped);
    });

    it('asks nothing once a probe has answered', async () => {
      const h = await failed();
      click(heading());
      await answerProbe(h);
      await vi.advanceTimersByTimeAsync(30_000);
      click(document.querySelector('p')!);

      expect(h.idleCallbacks).toHaveLength(0);
      expect(clicksOf(h).at(-1)).toEqual({
        type: 'preview:click',
        text: 'Other',
        tag: 'P',
      });
    });

    it('asks nothing while the retry of the failed probe waits', async () => {
      const h = await pendingRetry();
      document.body.innerHTML = '<p>Other</p>';
      click(document.querySelector('p')!);

      expect(h.idleCallbacks).toHaveLength(0);
      expect(clicksOf(h)).toEqual([
        { type: 'preview:click', text: 'Other', tag: 'P' },
      ]);
    });
  });

  const titleShown = {
    type: 'preview:click',
    document: 'blog/a',
    path: ['title'],
    text: 'Words of the week',
    tag: 'H1',
  };

  async function headingChanged(): Promise<Harness> {
    const h = await armed(
      { 'blog/a': { title: 'Words of the *week*' } },
      answerFor('<h1>xcms1x</h1>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      }),
    );
    h.page('<h1>Words of the <em>week</em></h1>');
    document.querySelector('h1')!.textContent = 'Wor';
    return h;
  }

  const scrollToTitle = (h: Harness, requestId: number): void => {
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId,
      document: 'blog/a',
      path: ['title'],
    });
  };

  it('keeps a position through a moment where the element shows another text, with no new probe', async () => {
    const h = await headingChanged();
    visibleLayout();
    scrollSpy();
    const heading = document.querySelector('h1')!;
    click(heading);
    scrollToTitle(h, 1);
    heading.innerHTML = 'Words of the <em>week</em>';
    click(heading);
    scrollToTitle(h, 2);

    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Wor', tag: 'H1' },
      titleShown,
    ]);
    expect(h.sent.filter((m) => m.type === 'preview:scroll-result')).toEqual([
      { type: 'preview:scroll-result', requestId: 1, found: 'no' },
      {
        type: 'preview:scroll-result',
        requestId: 2,
        found: 'yes',
      },
    ]);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.idleCallbacks).toHaveLength(0);
  });

  it('never opens the field of an element whose text stays changed', async () => {
    const h = await headingChanged();
    const heading = document.querySelector('h1')!;
    click(heading);
    click(heading);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Wor', tag: 'H1' },
      { type: 'preview:click', text: 'Wor', tag: 'H1' },
    ]);
  });

  it('does not climb from a failed inner locator to climbing to a valid ancestor locator', async () => {
    const h = await armed(
      { 'blog/a': { inner: 'Expected', outer: 'Parent' } },
      answerFor('<div>xcms2x Parent<span>xcms1x Wrong</span></div>', {
        xcms1x: { document: 'blog/a', path: ['inner'], kind: 'string' },
        xcms2x: { document: 'blog/a', path: ['outer'], kind: 'string' },
      }),
    );
    document.body.innerHTML = '<div>Parent<span>Wrong</span></div>';
    // The second click gets the answer of the first.
    click(document.querySelector('span')!);
    click(document.querySelector('span')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Wrong', tag: 'SPAN' },
      { type: 'preview:click', text: 'Wrong', tag: 'SPAN' },
    ]);
  });

  it('maps a built document link by tag check without a draft', async () => {
    const h = await armed(
      {},
      answerFor('<a href="/site/contact#xcms1x">Read More</a>', {
        xcms1x: { document: 'blog/a', path: ['link'], kind: 'link' },
      }),
    );
    h.page('<a href="/site/contact">Read More</a>');
    click(document.querySelector('a')!);
    expect(clicksOf(h)).toEqual([
      {
        type: 'preview:click',
        document: 'blog/a',
        path: ['link'],
        text: 'Read More',
        tag: 'A',
        whole: true,
      },
    ]);
  });

  it('keeps locators for a string edit inside a list item', async () => {
    const h = await armed(
      { 'blog/a': { blocks: [{ title: 'A' }] } },
      answerFor('<p>xcms1x A</p>', {
        xcms1x: {
          document: 'blog/a',
          path: ['blocks', 0, 'title'],
          kind: 'string',
        },
      }),
    );
    document.body.innerHTML = '<p>B</p>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { blocks: [{ title: 'B' }] } },
      media: {},
    });
    click(document.querySelector('p')!);
    expect(clicksOf(h)[0]).toEqual({
      type: 'preview:click',
      document: 'blog/a',
      path: ['blocks', 0, 'title'],
      text: 'B',
      tag: 'P',
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('invalidates all locators when an unmappable field inside a list item changes', async () => {
    const h = await armed(
      { 'blog/a': { blocks: [{ title: 'A', enabled: false }] } },
      answerFor('<p>xcms1x A</p>', {
        xcms1x: {
          document: 'blog/a',
          path: ['blocks', 0, 'title'],
          kind: 'string',
        },
      }),
    );
    h.fetch.mockImplementation(() =>
      Promise.resolve(
        answerFor('<p>xcms1x A</p>', {
          xcms1x: {
            document: 'blog/a',
            path: ['blocks', 0, 'title'],
            kind: 'string',
          },
        })(),
      ),
    );
    document.body.innerHTML = '<p>A</p>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { blocks: [{ title: 'A', enabled: true }] } },
      media: {},
    });
    await clickUnanswered(document.querySelector('p')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'A', tag: 'P' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps locators for a markdown frontmatter string edit', async () => {
    const h = await armed(
      { 'blog/a': { data: { title: 'Hello' }, body: 'Body' } },
      answerFor('<h1>xcms1x Hello</h1>', {
        xcms1x: {
          document: 'blog/a',
          path: ['data', 'title'],
          kind: 'string',
        },
      }),
    );
    document.body.innerHTML = '<h1>Edited</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Edited' }, body: 'Body' },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['data', 'title'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps locators for a JSON string edit inside a data object', async () => {
    const h = await armed(
      { 'blog/a': { data: { title: 'Hello' } } },
      answerFor('<h1>xcms1x Hello</h1>', {
        xcms1x: {
          document: 'blog/a',
          path: ['data', 'title'],
          kind: 'string',
        },
      }),
    );
    document.body.innerHTML = '<h1>Edited</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { data: { title: 'Edited' } } },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['data', 'title'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('selects the token kind by document when two documents share a path', async () => {
    const h = await armed(
      {
        'a/one': { cover: '/a.png' },
        'b/two': { cover: 'Hello' },
      },
      answerFor(
        '<h1>xcms1x Hello</h1><img src="/a.png#xcms2x">',
        {
          xcms1x: { document: 'b/two', path: ['cover'], kind: 'string' },
          xcms2x: { document: 'a/one', path: ['cover'], kind: 'image' },
        },
        ['a/one', 'b/two'],
      ),
    );
    document.body.innerHTML = '<h1>Edited</h1><img src="/a.png">';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { cover: '/a.png' },
        'b/two': { cover: 'Edited' },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'b/two',
      path: ['cover'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('invalidates when a value changes type during the initial probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    const answer = answerFor(
      '<p>xcms1x Hello</p>',
      {
        xcms1x: { document: 'a/one', path: ['value'], kind: 'string' },
      },
      ['a/one'],
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { value: 'Hello' } },
      media: {},
    });
    h.idle();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { value: 42 } },
      media: {},
    });
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    release(answer());
    await flush();
    expect(h.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
  });

  it('invalidates on a mixed string and non-string change during the initial probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    const answer = answerFor(
      '<h1>xcms1x Hello</h1>',
      {
        xcms1x: { document: 'a/one', path: ['title'], kind: 'string' },
      },
      ['a/one'],
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { featured: false, title: 'Hello' } },
      media: {},
    });
    h.idle();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { featured: true, title: 'Edited' } },
      media: {},
    });
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    release(answer());
    await flush();
    expect(h.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
  });

  it.each([
    ['to a number', 'Some text', 123],
    ['from a number', 123, 'Some text'],
  ])(
    'invalidates a markdown field change %s',
    async (_label, beforeValue, afterValue) => {
      const answer = answerFor('<div>xcms1x Some text</div>', {
        xcms1x: { document: 'blog/a', path: ['md'], kind: 'markdown' },
      });
      const probePayload = {
        html: '<html><head></head><body><div>xcms1x Some text</div></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['md'], kind: 'markdown' },
          },
          capped: false,
        },
      };
      const h = await armed({ 'blog/a': { md: beforeValue } }, () =>
        Response.json(probePayload),
      );
      h.fetch.mockImplementation(() =>
        Promise.resolve(Response.json(probePayload)),
      );
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { md: afterValue } },
        media: {},
      });
      await vi.advanceTimersByTimeAsync(1000);
      h.idle();
      await flush();
      expect(h.fetch).toHaveBeenCalledTimes(2);
      expect(answer).toBeDefined();
    },
  );

  it('invalidates a body without a token when its block signature changes', async () => {
    const h = await armed(
      { 'blog/a': { data: { title: 'Hello' }, body: '<Foo />' } },
      answerFor('<h1>xcms1x Hello</h1>', {
        xcms1x: {
          document: 'blog/a',
          path: ['data', 'title'],
          kind: 'string',
        },
      }),
    );
    document.body.innerHTML = '<h1>Hello</h1>';
    h.fetch.mockImplementation(() =>
      Promise.resolve(
        answerFor('<h1>xcms1x Hello</h1>', {
          xcms1x: {
            document: 'blog/a',
            path: ['data', 'title'],
            kind: 'string',
          },
        })(),
      ),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Hello' }, body: '<Foo />\n<Bar />' },
      },
      media: {},
    });
    await clickUnanswered(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps locators when a body without a token keeps its block signature', async () => {
    const h = await armed(
      { 'blog/a': { data: { title: 'Hello' }, body: '<Foo />' } },
      answerFor('<h1>xcms1x Hello</h1>', {
        xcms1x: {
          document: 'blog/a',
          path: ['data', 'title'],
          kind: 'string',
        },
      }),
    );
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Hello' }, body: '<Foo> changed</Foo>' },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['data', 'title'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps locators for a link value edit', async () => {
    const h = await armed(
      { 'blog/a': { link: '/contact' } },
      answerFor('<a href="/contact#xcms1x">Read More</a>', {
        xcms1x: { document: 'blog/a', path: ['link'], kind: 'link' },
      }),
    );
    document.body.innerHTML = '<a href="/site/about">Read More</a>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { link: '/about' } },
      media: {},
    });
    click(document.querySelector('a')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['link'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('uses no fallback for an invalidated markdown body while the probe is pending', async () => {
    const h = await armed(
      {
        'a/one': { featured: false },
        'b/two': { body: 'Body text' },
      },
      answerFor(
        '<section><p>xcms1x Body text</p></section>',
        {
          xcms1x: { document: 'b/two', path: ['body'], kind: 'markdown' },
        },
        ['a/one', 'b/two'],
      ),
    );
    h.fetch.mockImplementation(() =>
      Promise.resolve(
        answerFor(
          '<section><p>xcms1x Body text</p></section>',
          {
            xcms1x: { document: 'b/two', path: ['body'], kind: 'markdown' },
          },
          ['a/one', 'b/two'],
        )(),
      ),
    );
    document.body.innerHTML = '<section><p>Body text</p></section>';
    visibleLayout();
    scrollSpy();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true },
        'b/two': { body: 'Body text' },
      },
      media: {},
    });
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 40,
      document: 'b/two',
      path: ['body'],
    });
    // The request waits for the probe; a click overtakes it.
    await clickUnanswered(document.querySelector('p')!);
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 40,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 40, found: 'no' });
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Body text', tag: 'P' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 41,
      document: 'b/two',
      path: ['body'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 41,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 41,
      found: 'yes',
    });
  });

  it('uses a scroll locator again once its element is back', async () => {
    const h = await armed(
      { 'blog/a': { cover: '/a.png' } },
      answerFor('<img src="/a.png#xcms2x">', {
        xcms2x: { document: 'blog/a', path: ['cover'], kind: 'image' },
      }),
    );
    h.page('<img src="/a.png">');
    document.body.innerHTML = '<span>Other</span>';
    visibleLayout();
    scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 50,
      document: 'blog/a',
      path: ['cover'],
    });
    document.body.innerHTML = '<img src="/a.png">';
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 51,
      document: 'blog/a',
      path: ['cover'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 50,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 50, found: 'no' });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 51,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 51,
      found: 'yes',
    });
  });

  it('does not schedule a probe for repeated or off edit-clicks messages after probing', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(0);
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    expect(h.idleCallbacks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('re-enables click reporting after reset', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.probe.reset();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    const h1 = document.createElement('h1');
    h1.textContent = 'Hello';
    document.body.append(h1);
    click(h1);
    expect(clicksOf(h)).toHaveLength(1);
    expect(clicksOf(h)[0]).toEqual({
      type: 'preview:click',
      text: 'Hello',
      tag: 'H1',
    });
  });

  it('keeps locators for a nullable field that stays null', async () => {
    const h = await armed({
      'blog/a': { title: 'Hello', subtitle: null },
    });
    document.body.innerHTML = '<h1>Edited</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { title: 'Edited', subtitle: null },
      },
      media: {},
    });
    click(document.querySelector('h1')!);
    expect(clicksOf(h)[0]).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('maps same-tag elements whose unseparated indexes collide', async () => {
    const filler = '<i></i>'.repeat(8);
    const tree = (nested: string, top: string) =>
      `<section><i></i><div><p>${nested}</p></div>${filler}<p>${top}</p></section>`;
    const h = await armed(
      { 'blog/a': { title: 'Same', subtitle: 'Same' } },
      answerFor(tree('xcms2x Same', 'xcms1x Same'), {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
        xcms2x: { document: 'blog/a', path: ['subtitle'], kind: 'string' },
      }),
    );
    h.page(tree('Same', 'Same'));
    const paragraphs = Array.from(document.querySelectorAll('p'));
    click(paragraphs[0]!);
    click(paragraphs[1]!);
    expect(clicksOf(h).map((message) => message.path)).toEqual([
      ['subtitle'],
      ['title'],
    ]);
  });

  it('rejects paths through non-list fields, missing object keys and null', async () => {
    const paths: Array<[string, (string | number)[]]> = [
      ['xcms1x', ['title', 0]],
      ['xcms2x', ['list', 0]],
      ['xcms3x', ['nested', 'missing']],
    ];
    const tokens: Record<string, ProbeToken> = {};
    for (const [token, path] of paths) {
      tokens[token] = { document: 'blog/a', path, kind: 'string' };
    }
    const h = await armed(
      {
        'blog/a': { title: 'Hello', list: { 0: 'Hello' }, nested: null },
      },
      answerFor(
        '<main><p>xcms1x Hello</p><p>xcms2x Hello</p><p>xcms3x Hello</p></main>',
        tokens,
      ),
    );
    document.body.innerHTML =
      '<main><p>Hello</p><p>Hello</p><p>Hello</p></main>';
    for (const paragraph of Array.from(document.querySelectorAll('p'))) {
      click(paragraph);
    }
    expect(clicksOf(h)).toHaveLength(3);
    for (const message of clicksOf(h)) {
      expect(message).not.toHaveProperty('document');
      expect(message).not.toHaveProperty('path');
    }
  });

  it('does not map a click to a locator on the body itself', async () => {
    const h = await armed(
      { 'blog/a': { title: 'Hello' } },
      answerFor('xcms1x Hello', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      }),
    );
    document.body.innerHTML = '<p>Hello</p>';
    click(document.querySelector('p')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'P' },
    ]);
  });

  it('ignores a click on an element outside the body', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    const meta = document.createElement('meta');
    document.head.append(meta);
    click(meta);
    meta.remove();
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: '', tag: 'META' },
    ]);
  });

  it('invalidates all locators on a number field change', async () => {
    const answer = answerFor('<span>xcms1x Item</span>', {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const h = await armed({ 'blog/a': { title: 'Item', price: 10 } }, answer);
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    document.body.innerHTML = '<span>Item</span>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Item', price: 11 } },
      media: {},
    });
    await clickUnanswered(document.querySelector('span')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Item', tag: 'SPAN' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not schedule another probe after a coalesced structural probe settles', async () => {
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
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    release(probeAnswer());
    await flush();
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.idleCallbacks).toHaveLength(0);

    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Edited', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('defers a structural timer that fires during an in-flight probe', async () => {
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
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    release(probeAnswer());
    await flush();
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not arm a structural timer for a non-structural edit', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    expect(vi.getTimerCount()).toBe(0);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Edited' } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears a pending structural timer on reset', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
    h.probe.reset();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears a pending structural timer when a probe is scheduled', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears a pending structural timer when the scheduled probe starts', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.idle();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(0);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not arm a structural timer for a value edit during the initial probe', async () => {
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
    await flush();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello edited' } },
      media: {},
    });
    release(probeAnswer());
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.sent).toHaveLength(1);
  });

  it('keys a page by the read documents as an unordered set', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.probe.rendered('/blog/a', ['a', 'b'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.probe.rendered('/blog/a', ['b', 'a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(0);
    h.probe.rendered('/blog/a', ['ab'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
  });

  it('does not invalidate when a string field value becomes a list', async () => {
    const h = await armed({ 'blog/a': { title: 'Old' } });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: ['New'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not report a failed probe for a page that moved on', async () => {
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
      documents: { 'blog/a': {} },
      media: {},
    });
    release(new Response('nope', { status: 503 }));
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([]);
  });

  it('does not report a failed probe after the same page was structurally invalidated', async () => {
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
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    release(new Response('nope', { status: 503 }));
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([]);
  });

  it('discards a successful probe answer after a move to another page with the same draft', async () => {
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
    await flush();
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    release(probeAnswer());
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([]);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toHaveLength(1);
  });

  it('re-probes the old page after a stale answer and a failed newer probe', async () => {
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
    await flush();
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 503 })),
    );
    release(probeAnswer());
    await flush();
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {},
        complete: false,
      },
    ]);
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });

  it('uses text fallback for an invalidated link and rejects several matches', async () => {
    const answer = answerFor(
      '<section><a id="link" href="/contact#xcms1x">Contact</a></section>',
      {
        xcms1x: { document: 'b/two', path: ['link'], kind: 'link' },
      },
      ['a/one', 'b/two'],
    );
    const h = await armed(
      { 'a/one': { featured: false }, 'b/two': { link: '/contact' } },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    document.body.innerHTML =
      '<section><a id="link" href="/site/contact">Contact</a></section>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'a/one': { featured: true },
        'b/two': { link: '/contact' },
      },
      media: {},
    });
    await failDueProbe(h);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 60,
      document: 'b/two',
      path: ['link'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 60,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 60,
      found: 'yes',
    });
    expect(scrolled[0]?.id).toBe('link');

    document.body.innerHTML =
      '<section><a href="/a">Contact</a><a href="/b">Contact</a></section>';
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 61,
      document: 'b/two',
      path: ['link'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 61,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 61, found: 'no' });
  });

  it('does not text-fall-back to a moved markdown locator', async () => {
    const answer = answerFor('<div>xcms1x Body text</div>', {
      xcms1x: { document: 'blog/a', path: ['body'], kind: 'markdown' },
    });
    const h = await armed(
      { 'blog/a': { data: {}, body: 'Body text' } },
      answer,
    );
    document.body.innerHTML = '<main><div>Body text</div></main>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 62,
      document: 'blog/a',
      path: ['body'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 62,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 62, found: 'no' });
    expect(scrolled).toHaveLength(0);
  });

  it('keeps the located element instead of overwriting it with a text match', async () => {
    const answer = answerFor('<p>xcms1x Hello world</p><span>Other</span>', {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const h = await armed({ 'blog/a': { title: 'Hello' } }, answer);
    h.page(
      '<p id="target">Hello world extra</p><span id="other">Hello world</span>',
    );
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 63,
      document: 'blog/a',
      path: ['title'],
    });
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 63,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 63,
      found: 'yes',
    });
    expect(scrolled[0]?.id).toBe('target');
  });

  it('maps a built document string in an attribute without draft text', async () => {
    const h = await armed(
      {},
      answerFor('<img alt="xcms1x">', {
        xcms1x: { document: 'blog/a', path: ['alt'], kind: 'string' },
      }),
    );
    h.page('<img alt="Alt value">');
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
  });

  it('invalidates when a number changes to a string during the initial probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    const answer = answerFor(
      '<p>xcms1x Hello</p>',
      {
        xcms1x: { document: 'a/one', path: ['value'], kind: 'string' },
      },
      ['a/one'],
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { value: 42 } },
      media: {},
    });
    h.idle();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'a/one': { value: 'Hello' } },
      media: {},
    });
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    release(answer());
    await flush();
    expect(h.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(h.sent).toHaveLength(1);
  });

  it('invalidates a nested change under a frontmatter body field', async () => {
    const answer = answerFor('<h1>xcms1x Hello</h1>', {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const h = await armed(
      {
        'blog/a': {
          data: { title: 'Hello', body: { enabled: false } },
          body: 'Body',
        },
      },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    document.body.innerHTML = '<h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': {
          data: { title: 'Hello', body: { enabled: true } },
          body: 'Body',
        },
      },
      media: {},
    });
    await clickUnanswered(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'missing to empty',
      { data: { title: 'Hello' } },
      { data: { title: 'Hello' }, body: '' },
    ],
    [
      'empty to missing',
      { data: { title: 'Hello' }, body: '' },
      { data: { title: 'Hello' } },
    ],
  ])(
    'keeps locators on a tokenless markdown body change from %s',
    async (_label, beforeDoc, afterDoc) => {
      const answer = answerFor('<h1>xcms1x Hello</h1>', {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      });
      const h = await armed({ 'blog/a': beforeDoc }, answer);
      h.fetch.mockImplementation(() => Promise.resolve(answer()));
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': afterDoc },
        media: {},
      });
      await vi.advanceTimersByTimeAsync(2000);
      h.idle();
      await flush();
      expect(h.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps locators when a data-only document gains an empty markdown body', async () => {
    const answer = answerFor('<h1>xcms1x Hello</h1>', {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const h = await armed({ 'blog/a': { data: { title: 'Hello' } } }, answer);
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': { data: { title: 'Hello' }, body: '' },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not probe again when returning to the last probed page after a failed probe', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 503 })),
    );
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  async function pendingRetry(): Promise<Harness> {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 503 })),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    return h;
  }

  it('does not schedule a retry for a failure with no invalidated document', async () => {
    const h = setup();
    h.fetch.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.sent.at(-1)).toMatchObject({ complete: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a pending retry timer on reset', async () => {
    const h = await pendingRetry();
    h.probe.reset();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a pending retry timer when a probe is scheduled', async () => {
    const h = await pendingRetry();
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a pending retry timer on a structural render', async () => {
    const h = await pendingRetry();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'c'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('schedules a retry after a failed probe on a new page', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 503 })),
    );
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('cancels a pending retry when returning to the last probed page', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(new Response('nope', { status: 503 })),
    );
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/b': {} },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not schedule a retry while a structural timer is pending', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(2);
    release(new Response('nope', { status: 503 }));
    await flush();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('keeps the newer page probe owed after another value edit during the initial probe', async () => {
    const h = setup();
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.idle();
    await flush();
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/a': { title: 'Hello' } },
      media: {},
    });
    release(probeAnswer());
    await flush();
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps both locators of a token when one of them fails validation for a time', async () => {
    const answer = answerFor(
      '<main><p>xcms1x Hello</p><p>xcms1x Hello</p></main>',
      {
        xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
      },
    );
    const h = await armed({ 'blog/a': { title: 'Hello' } }, answer);
    h.page('<main><p id="first">Hello</p><p id="second">Hello</p></main>');
    document.getElementById('second')!.textContent = 'Wrong';
    click(document.getElementById('second')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Wrong', tag: 'P' },
    ]);
    click(document.getElementById('first')!);
    expect(clicksOf(h)[1]).toEqual({
      type: 'preview:click',
      document: 'blog/a',
      path: ['title'],
      text: 'Hello',
      tag: 'P',
    });
    document.getElementById('second')!.textContent = 'Hello';
    click(document.getElementById('second')!);
    expect(clicksOf(h)[2]).toEqual({
      type: 'preview:click',
      document: 'blog/a',
      path: ['title'],
      text: 'Hello',
      tag: 'P',
    });
  });

  it('retries when the invalidating re-probe answers without a probe field', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: '<html><head></head><body></body></html>',
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
        }),
      ),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(
      h.sent.filter((m) => m.type === 'preview:shown').at(-1),
    ).toMatchObject({ complete: false });
    h.fetch.mockImplementation(() => Promise.resolve(probeAnswer()));
    await vi.advanceTimersByTimeAsync(4999);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
  });

  it('rejects invalid array path parts even with own or proxy properties', async () => {
    const neg = Object.assign(['a'], {
      '-1': 'Hello',
      '0.5': 'Hello',
    });
    const edge = new Proxy(['a'], {
      get(target, property, receiver) {
        if (property === '1' || property === '2') return 'Hello';
        return Reflect.get(target, property, receiver);
      },
    });
    const h = await armed(
      { 'blog/a': { neg, edge } },
      answerFor(
        '<main><p>xcms1x Hello</p><p>xcms2x Hello</p><p>xcms3x Hello</p></main>',
        {
          xcms1x: { document: 'blog/a', path: ['neg', -1], kind: 'string' },
          xcms2x: {
            document: 'blog/a',
            path: ['neg', 0.5],
            kind: 'string',
          },
          xcms3x: { document: 'blog/a', path: ['edge', 1], kind: 'string' },
        },
      ),
    );
    document.body.innerHTML =
      '<main><p>Hello</p><p>Hello</p><p>Hello</p></main>';
    for (const paragraph of Array.from(document.querySelectorAll('p'))) {
      click(paragraph);
    }
    expect(clicksOf(h)).toHaveLength(3);
    for (const message of clicksOf(h)) {
      expect(message).not.toHaveProperty('document');
      expect(message).not.toHaveProperty('path');
    }
  });

  it('keeps locators when a top-level markdown key changes', async () => {
    const answer = answerFor('<h1>xcms1x Hello</h1>', {
      xcms1x: {
        document: 'blog/a',
        path: ['extra', 'nested'],
        kind: 'string',
      },
    });
    const h = await armed(
      {
        'blog/a': {
          data: {},
          body: 'Body',
          extra: { nested: 'A' },
        },
      },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: {
        'blog/a': {
          data: {},
          body: 'Body',
          extra: { nested: 'B' },
        },
      },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps locators when markdown data changes to a non-record', async () => {
    const answer = answerFor('<h1>xcms1x Hello</h1>', {
      xcms1x: { document: 'blog/a', path: ['data'], kind: 'string' },
    });
    const h = await armed(
      {
        'blog/a': { data: { title: 'Hello' }, body: 'Body' },
      },
      answer,
    );
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { data: 'Changed', body: 'Body' } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(2000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('invalidates a change of a field without a token, even with string values', async () => {
    const answer = answerFor('<span>xcms1x Item</span>', {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const h = await armed({ 'blog/a': { title: 'Item', price: 'A' } }, answer);
    h.fetch.mockImplementation(() => Promise.resolve(answer()));
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Item', price: 'B' } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('clears structuralPending after the structural timer fires while probing', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Edited', tags: ['a', 'b'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
    h.probe.reset();
    release(new Response('nope', { status: 503 }));
    await flush();
  });

  it('cancels a pending structural timer when the page changes during a probe', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    let release: (response: Response) => void = () => undefined;
    h.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': { title: 'Hello' } },
      media: {},
    });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    h.probe.rendered('/blog/b', ['blog/b'], {
      documents: { 'blog/b': { title: 'Hello', tags: ['a'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(2);
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/b': { title: 'Hello', tags: ['a'] } },
      media: {},
    });
    expect(vi.getTimerCount()).toBe(1);
    h.probe.reset();
    release(new Response('nope', { status: 503 }));
    await flush();
  });

  it('discards a held probe after an invalidating render and reset restore its sequence', async () => {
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
    h.probe.reset();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });

    release(probeAnswer());
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([]);
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.body.innerHTML = '<h1>Hello</h1>';
    click(document.querySelector('h1')!);
    // The page's own probe is still due: the click is answered when it fails.
    h.fetch.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    h.idle();
    await flush();
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
  });

  it('answers no to scroll-to before probing and after reset', () => {
    const h = setup();
    expect(() =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 72,
        document: 'blog/a',
        path: ['title'],
      }),
    ).not.toThrow();
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 72,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 72, found: 'no' });
    h.probe.reset();
    expect(() =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 73,
        document: 'blog/a',
        path: ['title'],
      }),
    ).not.toThrow();
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 73,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 73, found: 'no' });
  });

  it('answers no to scroll-to after a probe answer drops tokens', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: '<html><head></head><body></body></html>',
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: { capped: false },
        }),
      ),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(() =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 74,
        document: 'blog/a',
        path: ['title'],
      }),
    ).not.toThrow();
    // The request starts one more probe and waits for it; none runs here.
    await vi.advanceTimersByTimeAsync(5000);
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 74,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 74, found: 'no' });
  });

  it('answers no to scroll-to after a probe answer has null tokens', async () => {
    const h = setup();
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: '<html><head></head><body></body></html>',
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: { tokens: null, capped: false },
        }),
      ),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(() =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 75,
        document: 'blog/a',
        path: ['title'],
      }),
    ).not.toThrow();
    // The request starts one more probe and waits for it; none runs here.
    await vi.advanceTimersByTimeAsync(5000);
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 75,
      ),
    ).toEqual({ type: 'preview:scroll-result', requestId: 75, found: 'no' });
  });

  it('does not throw or map when a malformed probe is followed by an invalidating render', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: '<html><head></head><body></body></html>',
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: { capped: false },
        }),
      ),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);

    expect(() =>
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { title: 'Hello', tags: ['a'] } },
        media: {},
      }),
    ).not.toThrow();
    document.body.innerHTML = '<h1>Hello</h1>';
    await clickUnanswered(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    await failDueProbe(h);
    expect(() =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 76,
        document: 'blog/a',
        path: ['title'],
      }),
    ).not.toThrow();
    // 'hidden' is a jsdom layout artifact; the point is that the text fallback finds the element.
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 76,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 76,
      found: 'hidden',
      size: true,
    });
  });

  it('keeps the previous tokens and locators when a later probe answer throws while parsing html', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello' } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: { toString: 1 },
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: { tokens: {}, capped: false },
        }),
      ),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.page('<h1>Hello</h1>');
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

  it('keeps invalidation and schedules the retry when an invalidating probe answer throws while parsing html', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } }, () =>
      Response.json({
        html: '<html><head></head><body><p>xcms1x Hello world</p></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 2,
        probe: {
          tokens: {
            xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
          },
          capped: false,
        },
      }),
    );
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: { toString: 1 },
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: { tokens: {}, capped: false },
        }),
      ),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);

    document.body.innerHTML =
      '<p id="old">Hello</p><p id="new">Hello world</p>';
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 77,
      document: 'blog/a',
      path: ['title'],
    });
    expect(scrolled).toEqual([document.getElementById('new')]);
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 77,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 77,
      found: 'yes',
    });
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.idleCallbacks).toHaveLength(1);
  });

  it('rejects a probe answer when any token entry is malformed', async () => {
    const h = setup();
    h.fetch.mockResolvedValueOnce(
      Response.json({
        html: '<html><head></head><body><main><p>xcms1x Hello</p><p>xcms2x World</p></main></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 1,
        probe: {
          tokens: {
            xcms1x: null,
            xcms2x: {
              document: 'blog/a',
              path: ['subtitle'],
              kind: 'string',
            },
          },
          capped: false,
        },
      }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { subtitle: 'World' } },
      media: {},
    });
    h.idle();
    await flush();
    expect(h.sent.filter((m) => m.type === 'preview:shown')).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {},
        complete: false,
      },
    ]);
    document.body.innerHTML = '<main><p>Hello</p><p>World</p></main>';
    await clickUnanswered(document.querySelectorAll('p')[1]!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'World', tag: 'P' },
    ]);
  });

  it('rejects a null token entry and keeps the previous pair, invalidation, fallback and retry', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    const malformed = () =>
      Response.json({
        html: '<html><head></head><body><h1>xcms1x Hello</h1></body></html>',
        head: { meta: [] },
        documents: ['blog/a'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 1,
        probe: { tokens: { xcms1x: null }, capped: false },
      });
    h.fetch.mockImplementation(() => Promise.resolve(malformed()));
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);

    expect(() =>
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { title: 'Hello', tags: ['a', 'b'] } },
        media: {},
      }),
    ).not.toThrow();
    document.body.innerHTML = '<h1>Hello</h1>';
    // The probe that is due gets a malformed answer: none is due then, and its retry waits.
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.idleCallbacks).toHaveLength(1);
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(1);
    visibleLayout();
    const scrolled = scrollSpy();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 78,
      document: 'blog/a',
      path: ['title'],
    });
    expect(scrolled).toEqual([document.querySelector('h1')]);
    expect(
      h.sent.find(
        (m) => m.type === 'preview:scroll-result' && m.requestId === 78,
      ),
    ).toEqual({
      type: 'preview:scroll-result',
      requestId: 78,
      found: 'yes',
    });
    await clickUnanswered(document.querySelector('h1')!);
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'H1' },
    ]);
    // The click waited 5 s, the pause of the retry.
    expect(h.idleCallbacks).toHaveLength(1);
  });

  it('rejects a token entry missing document and keeps the previous pair intact', async () => {
    const h = await armed({ 'blog/a': { title: 'Hello', tags: ['a'] } });
    h.fetch.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          html: '<html><head></head><body><h1>xcms1x Hello</h1></body></html>',
          head: { meta: [] },
          documents: ['blog/a'],
          collections: [],
          limits: [],
          placeholders: [],
          renderMs: 1,
          probe: {
            tokens: { xcms1x: { path: ['title'], kind: 'string' } },
            capped: false,
          },
        }),
      ),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.idle();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.page('<h1>Hello</h1>');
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

  it('does not rebuild a locator for a null token document after invalidation', async () => {
    const h = setup();
    h.fetch.mockResolvedValueOnce(
      Response.json({
        html: '<html><head></head><body><main><p>xcms1x Hello</p><p>xcms2x Hello</p></main></body></html>',
        head: { meta: [] },
        documents: ['', 'null'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 1,
        probe: {
          tokens: {
            xcms1x: { document: '', path: ['title'], kind: 'string' },
            xcms2x: { document: null, path: ['title'], kind: 'string' },
          },
          capped: false,
        },
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { '': { title: 'Hello' } },
      media: {},
    });
    h.idle();
    await flush();
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { '': { title: 'Hello', tags: ['a'] } },
      media: {},
    });
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.body.innerHTML =
      '<main><p id="one">Hello</p><p id="two">Hello</p></main>';
    click(document.getElementById('two')!);
    // Edit-clicks started a new probe, which the click waits for.
    h.fetch.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    h.idle();
    await flush();
    expect(clicksOf(h)).toEqual([
      { type: 'preview:click', text: 'Hello', tag: 'P' },
    ]);
  });
});

describe('startProbe: JSON data files', () => {
  const MENU = 'data:src/config/menu.json';
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const failed = (status: number) => new Response('nope', { status });
  const land = (h: Harness, path = '/blog/a') =>
    h.probe.rendered(path, ['blog/a'], { documents: {}, media: {} });
  const asked = (h: Harness) =>
    h.fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).probe);
  const shownOf = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:shown');
  const menuAnswer = (html: string, skipped?: Record<string, unknown[]>) =>
    Response.json({
      ...probePayload(),
      html: `<html><head></head><body>${html}</body></html>`,
      probe: {
        tokens: {
          xcms1x: { document: MENU, path: ['name'], kind: 'string' },
          xcms2x: { document: MENU, path: ['url'], kind: 'link' },
        },
        capped: false,
        ...(skipped === undefined ? {} : { skipped }),
      },
    });

  it.each([500, 404])(
    'asks once more without their tokens when the page fails with %i, and keeps that',
    async (status) => {
      const h = setup();
      h.fetch
        .mockResolvedValueOnce(failed(status))
        .mockImplementation(async () => probeAnswer());
      const options = { exclude: { 'blog/a': [['tags']] } };
      h.probe.handle({ type: 'preview:probe-options', options });
      land(h);
      h.idle();
      await tick();
      expect(asked(h)).toEqual([options, { ...options, json: false }]);
      expect(shownOf(h)).toEqual([
        expect.objectContaining({
          complete: true,
          options: { ...options, json: false },
        }),
      ]);
      // The next probe of the page starts there.
      h.probe.rendered('/blog/a', ['blog/a', 'blog/b'], {
        documents: {},
        media: {},
      });
      h.idle();
      await tick();
      expect(asked(h).at(-1)).toEqual({ ...options, json: false });
      expect(h.fetch).toHaveBeenCalledTimes(3);
    },
  );

  it('asks once more only: a second failure is the answer, and changes no option', async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => failed(500));
    land(h);
    h.idle();
    await tick();
    expect(asked(h)).toEqual([true, { json: false }]);
    expect(shownOf(h)).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {},
        complete: false,
      },
    ]);
  });

  it('does not ask again when their tokens were left out already', async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => failed(500));
    h.probe.handle({ type: 'preview:probe-options', options: { json: false } });
    land(h);
    h.idle();
    await tick();
    expect(h.fetch).toHaveBeenCalledOnce();
  });

  it.each([409, 422, 503, 504])(
    'does not ask again for a %i, which says nothing about the values',
    async (status) => {
      const h = setup();
      h.fetch.mockImplementation(async () => failed(status));
      land(h);
      h.idle();
      await tick();
      expect(h.fetch).toHaveBeenCalledOnce();
      expect(shownOf(h)).toHaveLength(1);
    },
  );

  it('does not ask again after its own time limit, nor for a page that moved on', async () => {
    vi.useFakeTimers();
    try {
      const h = setup();
      let answer: (response: Response) => void = () => {};
      h.fetch.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      land(h);
      h.idle();
      await vi.advanceTimersByTimeAsync(5000);
      expect(shownOf(h)).toHaveLength(1);
      answer(failed(500));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.fetch).toHaveBeenCalledOnce();

      land(h, '/blog/b');
      h.idle();
      land(h, '/blog/c');
      answer(failed(500));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the options of another path', async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => probeAnswer());
    h.probe.handle({ type: 'preview:probe-options', options: { json: false } });
    land(h, '/blog/b');
    h.idle();
    await tick();
    expect(asked(h)).toEqual([true]);
    expect(shownOf(h)[0]).not.toHaveProperty('options');
  });

  it('a click on a link opens its text, not its address', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(
      menuAnswer('<a href="/blog#xcms2x">Blog xcms1x</a>'),
    );
    land(h);
    h.page('<a href="/blog">Blog</a>');
    h.idle();
    await tick();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.querySelector('a')!.click();
    expect(h.sent.at(-1)).toMatchObject({ document: MENU, path: ['name'] });
  });

  it("a click on a collection's button opens its label, not its link", async () => {
    const h = setup();
    h.fetch.mockResolvedValue(
      Response.json({
        ...probePayload(),
        html: '<html><head></head><body><a href="/pricing#xcms1x">Check it out xcms2x</a></body></html>',
        probe: {
          tokens: {
            xcms1x: {
              document: 'blog/a',
              path: ['button', 'link'],
              kind: 'link',
            },
            xcms2x: {
              document: 'blog/a',
              path: ['button', 'label'],
              kind: 'string',
            },
          },
          capped: false,
        },
      }),
    );
    land(h);
    h.page('<a href="/pricing">Check it out</a>');
    h.idle();
    await tick();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.querySelector('a')!.click();
    expect(h.sent.at(-1)).toMatchObject({
      document: 'blog/a',
      path: ['button', 'label'],
    });
  });

  describe.each([
    ['image', '<img src="xcms1x">', '<img src="/a.png">', 'img'],
    ['markdown', '<p>xcms1x</p>', '<p>Body</p>', 'p'],
  ])('a click on the %s', (kind, marked, live, tag) => {
    it.each([
      ['has its position on a page of the same shape', '', true],
      ['has no position after an element the probe does not draw', live, false],
    ])('%s', async (_name, before, placed) => {
      const h = setup();
      h.fetch.mockResolvedValue(
        Response.json({
          ...probePayload(),
          html: `<html><head></head><body>${marked}</body></html>`,
          probe: {
            tokens: { xcms1x: { document: 'blog/a', path: ['field'], kind } },
            capped: false,
          },
        }),
      );
      h.probe.handle({ type: 'preview:edit-clicks', on: true });
      land(h);
      h.page(`${before}${live}`);
      h.idle();
      await tick();
      document.querySelector<HTMLElement>(tag)!.click();
      const click = h.sent.at(-1);
      expect(click).toMatchObject({ type: 'preview:click' });
      if (placed) expect(click).toMatchObject({ path: ['field'] });
      else expect(click).not.toHaveProperty('path');
    });
  });

  it('a skipped field that was not located is unknown, and one that was is shown', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(
      menuAnswer('<p>Blog xcms1x</p>', {
        [MENU]: [['name'], ['url'], ['logo']],
        'data:src/theme.json': [['color']],
      }),
    );
    land(h);
    h.idle();
    await tick();
    expect(shownOf(h)[0]).toMatchObject({
      documents: {
        [MENU]: {
          body: [['name']],
          head: [],
          allocated: [['name']],
          skipped: [['url'], ['logo']],
        },
        'data:src/theme.json': {
          body: [],
          head: [],
          allocated: [],
          skipped: [['color']],
        },
      },
    });
  });

  it.each([
    null,
    { [MENU]: 'name' },
    { [MENU]: ['name'] },
    { [MENU]: [['name'], 'url'] },
    { [MENU]: [['name']], 'data:src/theme.json': 'color' },
  ])('refuses an answer whose skipped is %j', async (skipped) => {
    const h = setup();
    h.fetch.mockResolvedValue(menuAnswer('', skipped as never));
    land(h);
    h.idle();
    await tick();
    expect(shownOf(h)[0]).toMatchObject({ complete: false });
  });
});

describe('startProbe: an answer with one bad token among good ones', () => {
  it('is refused whole', async () => {
    const h = setup();
    const answer = probePayload();
    h.fetch.mockResolvedValue(
      Response.json({
        ...answer,
        probe: {
          ...answer.probe,
          tokens: { ...answer.probe.tokens, xcms9x: { document: 'blog/a' } },
        },
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.sent).toEqual([
      expect.objectContaining({ type: 'preview:shown', complete: false }),
    ]);
  });
});

describe('startProbe: a failed answer of a page that was reset', () => {
  it('is not asked again, also when the same page is rendered anew', async () => {
    const h = setup();
    const answers: ((response: Response) => void)[] = [];
    h.fetch.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const land = () =>
      h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    land();
    h.idle();
    h.probe.reset();
    land();
    answers[0]!(new Response('nope', { status: 500 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.fetch).toHaveBeenCalledOnce();
    // The page still gets its own probe, with the tokens of data files.
    h.idle();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(h.fetch.mock.calls[1]?.[1]?.body)).probe).toBe(
      true,
    );
  });
});

describe('startProbe: a click while the probe runs', () => {
  const tick = () => vi.advanceTimersByTimeAsync(0);
  let answer: (response: Response) => void;
  const located = () =>
    Response.json({
      ...probePayload(),
      html: '<html><head></head><body><h1>xcms1x Hello</h1><p>Other</p></body></html>',
    });
  const start = (options?: Parameters<typeof setup>[0]) => {
    const h = setup(options);
    h.fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page('<h1>Hello</h1><p>Other</p>');
    return h;
  };
  const press = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!.click();
  const clicks = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:click');

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is held from the render on and answered by position, after the shown', async () => {
    const h = start();
    press('h1');
    expect(clicks(h)).toEqual([]);
    h.idle();
    await tick();
    expect(clicks(h)).toEqual([]);
    answer(located());
    await tick();
    expect(h.sent.map((message) => message.type)).toEqual([
      'preview:shown',
      'preview:click',
    ]);
    expect(clicks(h)).toEqual([
      expect.objectContaining({
        document: 'blog/a',
        path: ['title'],
        text: 'Hello',
        tag: 'H1',
      }),
    ]);
    // The timer of an answered click is gone.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(clicks(h)).toHaveLength(1);
  });

  it('only the last one is answered', async () => {
    const h = start();
    h.idle();
    press('h1');
    press('p');
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([
      expect.objectContaining({ text: 'Other', tag: 'P' }),
    ]);
    expect(clicks(h)[0]).not.toHaveProperty('document');
  });

  it('the last one has the whole time limit, whenever the one before it came', async () => {
    const h = start();
    press('h1');
    await vi.advanceTimersByTimeAsync(3000);
    press('p');
    await vi.advanceTimersByTimeAsync(4999);
    expect(clicks(h)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(clicks(h)).toEqual([expect.objectContaining({ text: 'Other' })]);
  });

  it('waits on for the probe that a change of the structure still owes', async () => {
    const h = start();
    h.idle();
    press('h1');
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'Hello', tags: ['a'] } },
      media: {},
    });
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([
      expect.objectContaining({ document: 'blog/a', path: ['title'] }),
    ]);
  });

  it('is answered by its text when the probe fails', async () => {
    const h = start();
    h.idle();
    press('h1');
    answer(new Response('nope', { status: 503 }));
    await tick();
    expect(clicks(h)).toEqual([expect.objectContaining({ text: 'Hello' })]);
    expect(clicks(h)[0]).not.toHaveProperty('document');
  });

  it('waits no longer than the time limit of a probe', async () => {
    const h = start();
    press('h1');
    await vi.advanceTimersByTimeAsync(4999);
    expect(clicks(h)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(clicks(h)).toHaveLength(1);
  });

  it('is dropped by a page load', async () => {
    const h = start();
    h.idle();
    press('h1');
    h.probe.reset();
    answer(located());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(clicks(h)).toEqual([]);
  });

  it('is dropped when the site changes its path without a page load', async () => {
    let path = '/blog/a';
    const h = start({ currentPath: () => path });
    h.idle();
    press('h1');
    path = '/blog/b';
    await vi.advanceTimersByTimeAsync(10_000);
    expect(clicks(h)).toEqual([]);
  });

  it('is dropped when edit-clicks is turned off', async () => {
    const h = start();
    h.idle();
    press('h1');
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    answer(located());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(clicks(h)).toEqual([]);
  });

  it('waits on for the probe of a newer render', async () => {
    const h = start();
    h.idle();
    press('h1');
    h.probe.rendered(
      '/blog/a',
      ['blog/a', 'blog/b'],
      { documents: {}, media: {} },
      '<h1>Hello</h1><p>Other</p>',
    );
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([]);
    h.idle();
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([
      expect.objectContaining({ document: 'blog/a', path: ['title'] }),
    ]);
  });

  it('is not held in a browser that never probes, nor before the first render', () => {
    const never = start({ noIdle: true });
    press('h1');
    expect(clicks(never)).toHaveLength(1);
    never.probe.reset();

    const early = setup();
    early.probe.handle({ type: 'preview:edit-clicks', on: true });
    press('h1');
    expect(clicks(early)).toHaveLength(1);
  });
});

/** An answer of a probe whose page is `body`. */
/** `named` has the path of each field of `document` that names a document, by the one it names. */
const answerWith = (
  body: string,
  tokens: Record<string, ProbeToken>,
  document?: string,
  named: Record<string, (string | number)[]> = {},
  own?: string,
) =>
  Response.json({
    ...probePayload(),
    html: `<html><head></head><body>${body}</body></html>`,
    ...(own && { own: { document: own } }),
    probe: {
      tokens,
      capped: false,
      references: Object.entries(named).map(([target, path]) => ({
        document,
        path,
        target,
      })),
    },
  });

const tick = () => vi.advanceTimersByTimeAsync(0);

const titleToken = (path: (string | number)[]): ProbeToken => ({
  document: 'blog/a',
  path,
  kind: 'string',
});

describe('startProbe: a value that does not show as it is written', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const probed = async (value: string, kind: 'string' | 'link') => {
    const h = setup();
    const [probeBody, pageBody] =
      kind === 'string'
        ? ['<p>x &lt;y and z&gt; w xcms1x</p>', '<p>x &lt;y and z&gt; w</p>']
        : ['<a href="/blog/#xcms1x">Go</a>', '<a href="/blog/">Go</a>'];
    h.fetch.mockResolvedValue(
      answerWith(probeBody, {
        xcms1x: { document: 'blog/a', path: ['title'], kind },
      }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: value } },
      media: {},
    });
    h.page(pageBody);
    h.idle();
    await tick();
    return h;
  };
  const clickFirst = (h: Harness) => {
    (document.body.firstElementChild as HTMLElement).click();
    return h.sent.at(-1);
  };

  it.each([
    ['string', 'x <y and z> w'],
    ['link', '/blog'],
  ] as const)(
    'keeps the position of a %s that is as the probe had it',
    async (kind, value) => {
      const h = await probed(value, kind);
      expect(clickFirst(h)).toMatchObject({ path: ['title'] });
    },
  );

  it('does not trust it for a value edited since the probe', async () => {
    const h = await probed('x <y and z> w', 'string');
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': { title: 'x <y and q> w' } },
      media: {},
    });
    expect(clickFirst(h)).toMatchObject({ type: 'preview:click' });
    expect(h.sent.at(-1)).not.toHaveProperty('path');
  });

  it('does not trust it when the element shows something else than in the probe', async () => {
    const h = await probed('x <y and z> w', 'string');
    h.page('<p>Another card</p>');
    expect(clickFirst(h)).not.toHaveProperty('path');
  });
});

describe('startProbe: a group named data', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // An element of happy-dom has no layout box, which the probe reads as hidden.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const shownOf = async (document: string, frontmatter?: true) => {
    const h = setup();
    const token = (path: string[]): ProbeToken => ({
      document,
      path,
      kind: 'string',
      ...(frontmatter && { frontmatter }),
    });
    h.fetch.mockResolvedValue(
      Response.json({
        ...probePayload(),
        html: '<html><head></head><body><p>xcms1x Hi</p></body></html>',
        probe: {
          tokens: { xcms1x: token(['data', 'title']) },
          capped: false,
          skipped: { [document]: [['data', 'icon']] },
        },
      }),
    );
    h.probe.handle({ type: 'preview:fields', document });
    h.probe.rendered('/blog/a', [document], { documents: {}, media: {} });
    h.page('<p>Hi</p>');
    h.idle();
    await tick();
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document,
      path: ['data', 'icon'],
    });
    const [shown, scrolled] = h.sent;
    return { shown, scrolled };
  };

  it.each(['data:src/config/menu.json', 'pages/home'])(
    'relates the fields of the group in %s',
    async (document) => {
      const { shown, scrolled } = await shownOf(document);
      expect(shown).toMatchObject({
        documents: {
          [document]: {
            skipped: [['data', 'icon']],
            own: [[], ['data'], ['data', 'title']],
            parts: expect.arrayContaining([['data']]),
          },
        },
      });
      expect(scrolled).toMatchObject({ found: 'yes' });
    },
  );

  it('does not relate the fields of a Markdown frontmatter', async () => {
    const { shown, scrolled } = await shownOf('blog/a', true);
    expect(shown).toMatchObject({
      documents: {
        'blog/a': { skipped: [['data', 'icon']], parts: [['data', 'title']] },
      },
    });
    expect(scrolled).toEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'no',
    });
  });
});

describe('startProbe: what waits for a probe', () => {
  const PROBE_BODY =
    '<h1>xcms1x Hello</h1><ul><li><a href="/x#xcms2x">Go</a></li></ul><p>Other</p>';
  const PAGE =
    '<h1>Hello</h1><ul><li><a href="/x">Go</a></li></ul><p>Other</p>';
  const tokens: Record<string, ProbeToken> = {
    xcms1x: titleToken(['title']),
    xcms2x: { document: 'blog/a', path: ['cards', 0, 'link'], kind: 'link' },
  };
  const located = () => answerWith(PROBE_BODY, tokens);
  let answer: (response: Response) => void;
  const draft = (more: Record<string, unknown> = {}) => ({
    documents: {
      'blog/a': { title: 'Hello', cards: [{ link: '/x' }], ...more },
    },
    media: {},
  });
  /** A page with its first probe asked and not yet answered. */
  const start = (options?: Parameters<typeof setup>[0]) => {
    const h = setup(options);
    h.fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], draft());
    h.page(PAGE);
    return h;
  };
  /** The same page, probed, and then changed in structure: the next probe waits for the pause. */
  const changed = async (options?: Parameters<typeof setup>[0]) => {
    const h = start(options);
    h.idle();
    answer(located());
    await tick();
    h.probe.rendered('/blog/a', ['blog/a'], draft({ tags: ['a'] }));
    h.sent.length = 0;
    return h;
  };
  const scroll = (
    h: Harness,
    requestId: number,
    path: (string | number)[] = ['title'],
  ) =>
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId,
      document: 'blog/a',
      path,
    });
  const press = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!.click();
  const results = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:scroll-result');
  const clicks = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:click');
  const no = (requestId: number) => ({
    type: 'preview:scroll-result',
    requestId,
    found: 'no',
  });
  /** Answers the probe that a held click or scroll started, without waiting for the pause. */
  const probeAtOnce = async (h: Harness) => {
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.idle();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    answer(located());
    await tick();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.getClientRects = () =>
      [{ width: 10, height: 10 }] as unknown as DOMRectList;
    Element.prototype.getBoundingClientRect = () =>
      ({ width: 10, height: 10 }) as DOMRect;
  });
  const rects = Element.prototype.getClientRects;
  const box = Element.prototype.getBoundingClientRect;
  afterEach(() => {
    vi.useRealTimers();
    Element.prototype.getClientRects = rects;
    Element.prototype.getBoundingClientRect = box;
  });

  it('holds a click with no answer in the pause, and probes at once', async () => {
    const h = await changed();
    press('h1');
    expect(clicks(h)).toEqual([]);
    await probeAtOnce(h);
    expect(clicks(h)).toEqual([expect.objectContaining({ path: ['title'] })]);
    // The pause is over: it starts no other probe.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not wait out the pause of a change that comes while a click is held', async () => {
    const h = start();
    h.idle();
    press('h1');
    h.probe.rendered('/blog/a', ['blog/a'], draft({ tags: ['a'] }));
    answer(located());
    await tick();
    h.idle();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    answer(located());
    await tick();
    expect(clicks(h)).toEqual([expect.objectContaining({ path: ['title'] })]);
  });

  it('holds a scroll request that would be answered no in the pause, and probes at once', async () => {
    const h = await changed();
    // The link says something else now, so neither its position nor its text finds it.
    h.page(PAGE.replace('>Go<', '>Went<'));
    scroll(h, 1, ['cards', 0, 'link']);
    expect(results(h)).toEqual([]);
    await probeAtOnce(h);
    expect(results(h)).toEqual([
      expect.objectContaining({ requestId: 1, found: 'yes' }),
    ]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(results(h)).toHaveLength(1);
  });

  it('holds a scroll request that only the part around the field can answer', async () => {
    const h = await changed();
    scroll(h, 1, ['cards', 0, 'icon']);
    expect(results(h)).toEqual([]);
    await probeAtOnce(h);
    expect(results(h)).toEqual([expect.objectContaining({ found: 'yes' })]);
  });

  it('answers a scroll request at once when the page shows the field, or none is due', async () => {
    const h = await changed();
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    answer(new Response('busy', { status: 503 }));
    await tick();
    // No probe is due, so the text of the last one finds the title.
    scroll(h, 1);
    expect(results(h)).toEqual([
      expect.objectContaining({ requestId: 1, found: 'yes' }),
    ]);
    scroll(h, 2, ['nothing']);
    expect(results(h).at(-1)).toEqual(no(2));
  });

  it('holds a scroll request while the first probe is due, and while it runs', async () => {
    const due = start();
    scroll(due, 1);
    due.probe.rendered('/blog/a', ['blog/a'], draft());
    expect(results(due)).toEqual([]);
    due.idle();
    scroll(due, 2);
    expect(results(due)).toEqual([no(1)]);
    answer(located());
    await tick();
    expect(results(due)).toEqual([
      no(1),
      expect.objectContaining({ requestId: 2, found: 'yes' }),
    ]);
    expect(due.sent.at(-2)?.type).toBe('preview:shown');
  });

  it('holds one click and one scroll request together', async () => {
    const h = start();
    h.idle();
    press('h1');
    scroll(h, 1);
    expect(h.sent).toEqual([]);
    answer(located());
    await tick();
    expect(h.sent.map((message) => message.type)).toEqual([
      'preview:shown',
      'preview:click',
      'preview:scroll-result',
    ]);
  });

  it('answers no to a held scroll request that a click in the page overtakes', async () => {
    const h = start();
    h.idle();
    scroll(h, 1);
    press('h1');
    expect(results(h)).toEqual([no(1)]);
    answer(located());
    await tick();
    expect(results(h)).toHaveLength(1);
  });

  it('keeps a held scroll request when edit-clicks is turned off', async () => {
    const h = start();
    h.idle();
    scroll(h, 1);
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    expect(results(h)).toEqual([]);
    answer(located());
    await tick();
    expect(results(h)).toEqual([
      expect.objectContaining({ requestId: 1, found: 'yes' }),
    ]);
  });

  it('answers no to a held scroll request of a page that is loaded again', async () => {
    const h = start();
    h.idle();
    scroll(h, 1);
    h.probe.reset();
    expect(results(h)).toEqual([no(1)]);
    answer(located());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(results(h)).toHaveLength(1);
  });

  it('answers no to a held scroll request when the site changes its path', async () => {
    let path = '/blog/a';
    const h = start({ currentPath: () => path });
    h.idle();
    scroll(h, 1);
    path = '/blog/b';
    answer(located());
    await tick();
    expect(results(h)).toEqual([no(1)]);
  });

  it('holds a scroll request for 5 s at most, and answers it with what is known then', async () => {
    const h = start();
    scroll(h, 1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(results(h)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(results(h)).toEqual([no(1)]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(results(h)).toHaveLength(1);
  });

  it('answers a held scroll request when the probe fails', async () => {
    const h = start();
    h.idle();
    scroll(h, 1);
    answer(new Response('nope', { status: 503 }));
    await tick();
    expect(results(h)).toEqual([no(1)]);
  });
});

describe('startProbe: a page that changes shape', () => {
  // With its token the icon is not found, and the site prints words where the icon stood.
  const RENDER = '<h1>Hello</h1><ul><li><svg></svg></li></ul>';
  const PROBE_BODY =
    '<h1>xcms1x Hello</h1><ul><li><p>Icon not found</p></li></ul>';
  const tokens: Record<string, ProbeToken> = {
    xcms1x: titleToken(['title']),
    xcms2x: titleToken(['cards', 0, 'icon']),
  };
  const narrowed = { exclude: { 'blog/a': [['cards', 0, 'icon']] } };
  const first = () => answerWith(PROBE_BODY, tokens);
  const second = () =>
    Response.json({
      ...probePayload(),
      html: `<html><body><h1>xcms1x Hello</h1><ul><li><svg></svg></li></ul></body></html>`,
      probe: {
        tokens: { xcms1x: tokens.xcms1x },
        capped: false,
        skipped: { 'blog/a': [['cards', 0, 'icon']] },
      },
    });
  const draft = (more: Record<string, unknown> = {}) => ({
    documents: {
      'blog/a': { title: 'Hello', cards: [{ icon: 'Fa' }], ...more },
    },
    media: {},
  });
  const probesAsked = (h: Harness) =>
    h.fetch.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).probe);
  const shownOf = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:shown');
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const run = async (
    answers: Array<() => Response | Promise<Response>>,
    h: Harness = setup(),
    page: string = RENDER,
    start = draft(),
  ) => {
    for (const answer of answers)
      h.fetch.mockImplementationOnce(async () => answer());
    h.probe.rendered('/blog/a', ['blog/a'], start);
    h.page(page);
    h.idle();
    await tick();
    return h;
  };
  /** What the probe after a change of the draft asks for, once the pause is over. */
  const askedAfter = async (h: Harness, next: ReturnType<typeof draft>) => {
    const before = h.fetch.mock.calls.length;
    h.fetch.mockImplementation(async () => second());
    h.probe.rendered('/blog/a', ['blog/a'], next);
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await tick();
    return probesAsked(h)[before];
  };

  it('probes once more without the fields it found nowhere, and says what it shows once', async () => {
    const h = await run([first, second]);
    expect(probesAsked(h)).toEqual([true, narrowed]);
    expect(shownOf(h)).toEqual([
      {
        type: 'preview:shown',
        path: '/blog/a',
        documents: {
          'blog/a': {
            body: [['title']],
            head: [],
            allocated: [['title']],
            skipped: [['cards', 0, 'icon']],
          },
        },
        options: narrowed,
        complete: true,
      },
    ]);
  });

  it('probes once when the two pages have the same elements', async () => {
    const h = await run(
      [first],
      setup(),
      '<h1>Hello</h1><ul><li><p>Words</p></li></ul>',
    );
    expect(probesAsked(h)).toEqual([true]);
    expect(shownOf(h)).toHaveLength(1);
    expect(shownOf(h)[0]).not.toHaveProperty('options');
  });

  it('probes once when the editor already sent the list, and the pages agree', async () => {
    const h = setup();
    h.probe.handle({ type: 'preview:probe-options', options: narrowed });
    await run([second], h);
    expect(probesAsked(h)).toEqual([narrowed]);
    expect(shownOf(h)).toHaveLength(1);
  });

  it.each([
    ['is refused', () => new Response('busy', { status: 503 })],
    ['fails on the page', () => new Response('broken', { status: 500 })],
    ['is not JSON', () => new Response('<html>')],
    ['never leaves', () => Promise.reject(new TypeError('offline'))],
  ])('sends the first answer when the second probe %s', async (_, failure) => {
    const h = await run([first, failure]);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    expect(shownOf(h)).toEqual([
      expect.objectContaining({
        complete: true,
        documents: {
          'blog/a': {
            body: [['title']],
            head: [],
            allocated: [['title'], ['cards', 0, 'icon']],
          },
        },
      }),
    ]);
    expect(shownOf(h)[0]).not.toHaveProperty('options');
  });

  it('sends the first answer when the second probe takes too long, and no other after it', async () => {
    let late: (response: Response) => void = () => {};
    const h = await run([
      first,
      () =>
        new Promise<Response>((resolve) => {
          late = resolve;
        }),
    ]);
    expect(shownOf(h)).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(shownOf(h)).toHaveLength(1);
    late(second());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shownOf(h)).toHaveLength(1);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('asks no third probe after one that was repeated without data files', async () => {
    const h = await run([() => new Response('x', { status: 500 }), first]);
    expect(probesAsked(h)).toEqual([true, { json: false }]);
    expect(shownOf(h)).toHaveLength(1);
    expect(shownOf(h)[0]).toMatchObject({ options: { json: false } });
  });

  it('drops the list when the structure of a document changes', async () => {
    const h = await run([first, second]);
    expect(await askedAfter(h, draft({ cards: [] }))).toBe(true);
  });

  it('drops the list when a section is turned on', async () => {
    const h = await run(
      [first, second],
      setup(),
      RENDER,
      draft({ featured: false }),
    );
    expect(await askedAfter(h, draft({ featured: true }))).toBe(true);
  });

  it('drops the list when a section is turned on in another document', async () => {
    const withSettings = (on: boolean) => ({
      documents: { ...draft().documents, 'blog/b': { on } },
      media: {},
    });
    const h = await run([first, second], setup(), RENDER, withSettings(false));
    expect(await askedAfter(h, withSettings(true))).toBe(true);
  });

  it('keeps data files left alone when it drops the list', async () => {
    const h = setup();
    const options = { json: false as const, ...narrowed };
    h.probe.handle({ type: 'preview:probe-options', options });
    await run([second], h, RENDER, draft({ featured: false }));
    expect(probesAsked(h)).toEqual([options]);
    expect(await askedAfter(h, draft({ featured: true }))).toEqual({
      json: false,
    });
  });

  it('drops what the editor sent when a change comes before the first probe answers', async () => {
    const h = setup();
    h.probe.handle({ type: 'preview:probe-options', options: narrowed });
    h.fetch.mockImplementation(async () => second());
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page(RENDER);
    h.probe.rendered('/blog/a', ['blog/a'], draft({ featured: true }));
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await tick();
    expect(probesAsked(h)).toEqual([true]);
  });

  it('keeps them while only a text changes', async () => {
    const h = await run([first, second]);
    h.fetch.mockImplementation(async () => second());
    h.probe.rendered('/blog/a', ['blog/a', 'blog/b'], draft({ title: 'Hi' }));
    h.idle();
    await tick();
    expect(probesAsked(h)[2]).toEqual(narrowed);
  });

  it('keeps what the editor sent through the first render of a page with unsaved changes', async () => {
    const h = setup();
    h.probe.handle({ type: 'preview:probe-options', options: narrowed });
    await run([second], h);
    expect(probesAsked(h)).toEqual([narrowed]);
  });
});

describe('startProbe: a scroll request after items changed places', () => {
  const rects = Element.prototype.getClientRects;
  const box = Element.prototype.getBoundingClientRect;
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.getClientRects = () =>
      [{ width: 10, height: 10 }] as unknown as DOMRectList;
    Element.prototype.getBoundingClientRect = () =>
      ({ width: 10, height: 10 }) as DOMRect;
  });
  afterEach(() => {
    vi.useRealTimers();
    Element.prototype.getClientRects = rects;
    Element.prototype.getBoundingClientRect = box;
  });

  const list = (...names: string[]) =>
    `<ul>${names.map((name) => `<li>${name}</li>`).join('')}</ul>`;
  const tokens: Record<string, ProbeToken> = {
    xcms1x: titleToken(['items', 0]),
    xcms2x: titleToken(['items', 1]),
  };
  const answer = (...names: string[]) =>
    answerWith(list(`xcms1x ${names[0]}`, `xcms2x ${names[1]}`), tokens);
  const draft = (...items: string[]) => ({
    documents: { 'blog/a': { items } },
    media: {},
  });

  it('goes to the item that is there now, and not to where its text was', async () => {
    const h = setup();
    const found: Element[] = [];
    revealed.sink = found;
    h.fetch.mockResolvedValueOnce(answer('First', 'Second'));
    h.probe.rendered('/blog/a', ['blog/a'], draft('First', 'Second'));
    h.page(list('First', 'Second'));
    h.idle();
    await tick();
    h.probe.rendered('/blog/a', ['blog/a'], draft('Second', 'First'));
    h.page(list('Second', 'First'));
    h.sent.length = 0;
    h.fetch.mockResolvedValueOnce(answer('Second', 'First'));
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['items', 1],
    });
    expect(h.sent).toEqual([]);
    h.idle();
    await tick();
    expect(found.map((element) => element.textContent)).toEqual(['First']);
    expect(h.sent.at(-1)).toEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'yes',
    });
  });
});

describe('startProbe: the highlight', () => {
  const tokens: Record<string, ProbeToken> = {
    xcms1x: titleToken(['title']),
    xcms2x: titleToken(['links', 0, 'name']),
    xcms3x: titleToken(['links', 0, 'note']),
  };
  const BODY =
    '<h1>Hello</h1><ul><li><b>One</b><i>First</i></li></ul><p>Other</p>';
  const PROBED =
    '<h1>xcms1x Hello</h1><ul><li><b>xcms2x One</b><i>xcms3x First</i></li></ul><p>Other</p>';

  const select = (selector: string): Element => {
    const element = document.querySelector(selector);
    if (element === null) throw new Error(`no element ${selector}`);
    return element;
  };

  // An element of happy-dom has no layout box, which the probe reads as hidden.
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A page whose probe has answered, with the answer `answer` gives (the page's own by default) for `page`. */
  async function probed(
    answer: () => Response = () => answerWith(PROBED, tokens),
    page = BODY,
  ): Promise<Harness> {
    outlined.made = 0;
    outlined.calls.length = 0;
    outlined.corners.length = 0;
    outlined.cornerShown = undefined;
    const h = setup();
    h.fetch.mockResolvedValue(answer());
    document.body.innerHTML = page;
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    return h;
  }

  /** Asks for a highlight and returns what the box was asked to show for it. */
  async function highlight(h: Harness, message: object) {
    const before = outlined.calls.length;
    h.probe.handle({ type: 'preview:highlight', ...message });
    await vi.waitFor(() =>
      expect(outlined.calls.length).toBeGreaterThan(before),
    );
    return outlined.calls.at(-1);
  }

  const editing = (path: (string | number)[]) => ({
    kind: 'editing',
    document: 'blog/a',
    path,
  });

  describe('the body', () => {
    const PAGE = '<h1>Hello</h1><p>Low water</p><h3>Rope</h3><p>Wind</p>';
    const PROBE =
      '<h1>xcms1x Hello</h1><p>xcms2x Low water</p><h3>Rope</h3><p>Wind</p>';
    const body = {
      ...tokens,
      xcms2x: { document: 'blog/a', path: ['body'], kind: 'markdown' as const },
    };
    const blocks = () => [...document.body.children].slice(1);

    async function shown(
      editClicks: boolean,
      loadClick?: Parameters<typeof startProbe>[0]['loadClick'],
    ): Promise<Harness> {
      outlined.calls.length = 0;
      outlined.blocks.length = 0;
      const h = setup(loadClick ? { loadClick } : {});
      h.fetch.mockResolvedValue(answerWith(PROBE, body));
      document.body.innerHTML = PAGE;
      if (editClicks) h.probe.handle({ type: 'preview:edit-clicks', on: true });
      h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
      h.idle();
      await vi.waitFor(() =>
        expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
      );
      return h;
    }

    it.each([true, false])(
      'gives the outline every block of it, with edit clicks %s',
      async (editClicks) => {
        const h = await shown(editClicks);
        h.probe.handle({ type: 'preview:highlight', ...editing(['body']) });
        await vi.waitFor(() =>
          expect(outlined.blocks.at(-1)).toStrictEqual(blocks()),
        );
      },
    );

    it('takes a block that was just typed in, while the new positions are not back', async () => {
      const h = await shown(true);
      await highlight(h, editing(['body']));
      document.body.insertAdjacentHTML('beforeend', '<p>Tide</p>');
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { data: {}, body: 'Low water\n\nTide' } },
        media: {},
      });
      expect(outlined.blocks.at(-1)).toStrictEqual(blocks());
      expect(blocks()).toHaveLength(4);
    });

    /** Asks to come back to the body, and answers where the page went and what was answered. */
    async function comeBack(h: Harness, requestId: number) {
      const scrolled: Element[] = [];
      revealed.sink = scrolled;
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId,
        document: 'blog/a',
        path: ['body'],
        ifAway: true,
      });
      const answers = () =>
        h.sent.filter((m) => m.type === 'preview:scroll-result');
      await vi.waitFor(() => expect(answers()).not.toHaveLength(0));
      return { scrolled, answers: answers() };
    }

    it('stays where it is for a later block in view also before edit clicks were ever on', async () => {
      const h = await shown(false);
      // Only the last block is in view.
      revealed.inView = (element: Element) => element === blocks().at(-1);
      const { scrolled, answers } = await comeBack(h, 8);
      revealed.inView = false;
      expect(scrolled).toEqual([]);
      expect(answers).toEqual([
        { type: 'preview:scroll-result', requestId: 8, found: 'yes' },
      ]);
    });

    it('goes to the first block when the click module does not load', async () => {
      const h = await shown(false, () =>
        Promise.reject(new Error('no module')),
      );
      const { scrolled, answers } = await comeBack(h, 9);
      expect(scrolled).toEqual([blocks()[0]]);
      expect(answers).toEqual([
        { type: 'preview:scroll-result', requestId: 9, found: 'yes' },
      ]);
    });

    it('does not answer a newer request, waiting for its probe, when the click module arrives', async () => {
      let load = () => {};
      const h = await shown(
        false,
        () =>
          new Promise((resolve) => {
            load = () => resolve(clickModule);
          }),
      );
      // A render makes a probe due, which a request without a position waits for.
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { data: {}, body: 'Tide' } },
        media: {},
      });
      const ask = (requestId: number, path: string[]) =>
        h.probe.handle({
          type: 'preview:scroll-to',
          requestId,
          document: 'blog/a',
          path,
          ifAway: true,
        });
      const answered = () =>
        h.sent.flatMap((m) =>
          m.type === 'preview:scroll-result' ? [m.requestId] : [],
        );
      ask(1, ['body']);
      ask(2, ['mooring']);
      load();
      await new Promise((resolve) => setTimeout(resolve));
      expect(answered()).toStrictEqual([1]);
      h.fetch.mockResolvedValue(answerWith(PROBE, body));
      h.idle();
      await vi.waitFor(() => expect(answered()).toStrictEqual([1, 2]));
    });

    it('keeps the blocks and the clicks of a body that ends in a lone picture which a plugin makes a figure', async () => {
      // A plugin of a common kind: a picture alone in its paragraph becomes a figure.
      const figures: RemarkPlugin = () => (tree) => {
        for (const node of tree.children)
          if (
            node.type === 'paragraph' &&
            node.children.every(
              (child: { type: string }) => child.type === 'image',
            )
          )
            node.data = { hName: 'figure' };
      };
      const processor = await createMarkdownProcessor({
        syntaxHighlight: false,
        remarkPlugins: [figures],
      });
      const page = async (markdown: string) =>
        `<h1>Hello</h1>${(await processor.render(markdown, { frontmatter: {} })).code}`;
      const source = 'Low water.\n\nRope.\n\n![A boat](/boat.png)';
      const probe = createProbe();
      const { body: probed = '' } = replaceEntry(probe, {
        data: {},
        body: source,
        entry: { schema: { type: 'object', properties: {} } },
        format: 'md',
        document: 'blog/a',
      });
      outlined.blocks.length = 0;
      const h = setup();
      h.fetch.mockResolvedValue(
        answerWith(await page(probed), probeResult(probe).tokens),
      );
      document.body.innerHTML = await page(source);
      h.probe.handle({ type: 'preview:edit-clicks', on: true });
      h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
      h.idle();
      await vi.waitFor(() =>
        expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
      );
      h.probe.handle({ type: 'preview:highlight', ...editing(['body']) });
      await vi.waitFor(() =>
        expect(outlined.blocks.at(-1)).toStrictEqual(blocks()),
      );
      expect(blocks().map((block) => block.tagName)).toStrictEqual([
        'P',
        'P',
        'FIGURE',
      ]);
      document
        .querySelector('img')
        ?.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true }),
        );
      expect(h.sent.filter((m) => m.type === 'preview:click')).toMatchObject([
        { document: 'blog/a', path: ['body'] },
      ]);
    });

    it('gives no blocks for a field that is no body', async () => {
      const h = await shown(true);
      await highlight(h, editing(['title']));
      expect(outlined.blocks.at(-1)).toBeUndefined();
    });

    it.each([
      ['stays where it is when a later block of it is in view', true, 0],
      ['goes to its first block when no block of it is in view', false, 1],
    ])('%s', async (_name, inView, scrolls) => {
      const h = await shown(true);
      await highlight(h, editing(['body']));
      const scrolled: Element[] = [];
      revealed.sink = scrolled;
      revealed.checked.length = 0;
      revealed.inView = inView;
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 7,
        document: 'blog/a',
        path: ['body'],
        ifAway: true,
      });
      revealed.inView = false;
      expect(scrolled).toHaveLength(scrolls);
      if (scrolls) expect(scrolled[0]).toBe(blocks()[0]);
      expect(revealed.checked).toStrictEqual(inView ? [blocks()[0]] : blocks());
    });
  });

  it('loads the outline on the first highlight only, and shows the element of the field', async () => {
    const h = await probed();
    expect(outlined.made).toBe(0);
    expect(await highlight(h, editing(['title']))).toStrictEqual([
      select('h1'),
      'field',
    ]);
    expect(await highlight(h, editing(['links', 0, 'name']))).toStrictEqual([
      select('b'),
      'field',
    ]);
    expect(outlined.made).toBe(1);
  });

  describe('for a place that the marker render does not have where the page has it', () => {
    // The template draws the line under the heading only for some values, and a marker changes what it decides.
    const MARKED =
      '<nav><b>xcms1x Heron</b></nav><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div></main>';
    const page = (crumb: string, heading: string) =>
      `<nav><b>${crumb}</b></nav><main><h1>${heading}</h1></main>`;
    const answer = () =>
      answerWith(
        MARKED,
        { xcms1x: titleToken(['title']), xcms2x: titleToken(['mooring']) },
        undefined,
        {},
        'blog/a',
      );

    /** The element shown for the title, after a probe with one draft and then a render of another. */
    async function shownFor(
      before: Record<string, unknown>,
      after: Record<string, unknown>,
      body: string,
    ): Promise<Element | undefined> {
      outlined.calls.length = 0;
      const h = setup();
      h.fetch.mockResolvedValue(answer());
      document.body.innerHTML = body.replaceAll('Osprey', 'Heron');
      h.probe.rendered('/blog/a', ['blog/a'], { documents: before, media: {} });
      h.idle();
      await vi.waitFor(() =>
        expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
      );
      document.body.innerHTML = body;
      h.probe.rendered('/blog/a', ['blog/a'], { documents: after, media: {} });
      return (await highlight(h, editing(['title'])))?.[0] as Element;
    }

    it('looks for it by what the field says now, once that was edited', async () => {
      const element = await shownFor(
        { 'blog/a': { title: 'Heron', mooring: 'Main' } },
        { 'blog/a': { title: 'Osprey', mooring: 'Main' } },
        page('Osprey', 'Osprey'),
      );
      expect(element).toBe(select('h1'));
    });

    it('looks for a field that was not edited by the text of the probe', async () => {
      // The page writes the value its own way, and no position holds.
      const drafts = { 'blog/a': { title: 'heron-1', mooring: 'Main' } };
      const element = await shownFor(
        drafts,
        drafts,
        '<main><div><h1>Heron</h1></div></main>',
      );
      expect(element).toBe(select('h1'));
    });
  });

  it('shows the text of a value that an attribute before it repeats', async () => {
    outlined.calls.length = 0;
    const h = setup();
    h.fetch.mockResolvedValue(
      answerWith('<img alt="xcms1x Hello"><h1>xcms1x Hello</h1>', tokens),
    );
    document.body.innerHTML = '<img alt="Hello"><h1>Hello</h1>';
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    const [element] = (await highlight(h, editing(['title']))) ?? [];
    expect(element).toBe(select('h1'));
  });

  it('goes round the whole list item for each of its fields that has no position, and not round the first text', async () => {
    const h = await probed();
    for (const name of ['anchor', 'variant']) {
      const [element] = (await highlight(h, editing(['links', 0, name]))) ?? [];
      expect(element).toBe(select('li'));
    }
    expect(select('li')).not.toBe(select('b'));
  });

  it('gives the outline of the part around a field its tag, and of a field with its own element none', async () => {
    const h = await probed();
    const tag = 'Ancla: por-que';
    await highlight(h, { ...editing(['links', 0, 'anchor']), tag });
    expect(outlined.texts.at(-1)).toBe(tag);
    await highlight(h, { ...editing(['title']), tag: 'Title: Hello' });
    expect(outlined.texts.at(-1)).toBeUndefined();
  });

  it('gives no tag to the outline of a list item, which is no field', async () => {
    const h = await probed();
    await highlight(h, { ...editing(['links', 0]), tag: 'Links' });
    expect(outlined.texts.at(-1)).toBeUndefined();
  });

  it('keeps the outline of a field as it is while its tag follows typing, and starts it over for another field', async () => {
    const h = await probed();
    const field = editing(['links', 0, 'anchor']);
    expect(await highlight(h, { ...field, tag: 'Ancla: por' })).toStrictEqual([
      select('li'),
      'field',
    ]);
    expect(
      await highlight(h, { ...field, tag: 'Ancla: por-que' }),
    ).toStrictEqual([select('li'), undefined]);
    expect(outlined.texts.at(-1)).toBe('Ancla: por-que');
    expect(await highlight(h, editing(['title']))).toStrictEqual([
      select('h1'),
      'field',
    ]);
  });

  it('shows the tag of a field with no place alone on the corner, and none on a box', async () => {
    const h = await probed(() =>
      answerWith(PROBED, { ...tokens, xcms4x: titleToken(['meta']) }),
    );
    expect(
      await highlight(h, { ...editing(['meta']), tag: 'Meta título: Guía' }),
    ).toStrictEqual([undefined, 'field']);
    expect(outlined.corners.at(-1)).toBe('Meta título: Guía');
    // A field of the page with a place of its own: no corner.
    await highlight(h, { ...editing(['title']), tag: 'Title: Hello' });
    expect(outlined.corners.at(-1)).toBeUndefined();
  });

  it('shows the tag of a field in the head only alone on the corner', async () => {
    const h = await probed(() =>
      Response.json({
        ...probePayload(),
        html: `<html><head><title>xcms4x Guía</title></head><body>${PROBED}</body></html>`,
        probe: {
          tokens: { ...tokens, xcms4x: titleToken(['meta']) },
          capped: false,
        },
      }),
    );
    await highlight(h, { ...editing(['meta']), tag: 'Meta título: Guía' });
    expect(outlined.corners.at(-1)).toBe('Meta título: Guía');
  });

  it('shows the tag of a switch the page does not show, which no token stands for, alone on the corner', async () => {
    const h = await probed();
    await highlight(h, { ...editing(['published']), tag: 'Publicada: no' });
    expect(outlined.corners.at(-1)).toBe('Publicada: no');
  });

  it('keeps the tag of a field in a section on its section, and gives the corner none', async () => {
    const h = await probed();
    await highlight(h, {
      ...editing(['links', 0, 'anchor']),
      tag: 'Ancla: por-que',
    });
    expect(outlined.texts.at(-1)).toBe('Ancla: por-que');
    expect(outlined.corners.at(-1)).toBeUndefined();
  });

  describe.each([
    ['first', 0],
    ['between', 1],
    ['last', 2],
  ])('a list item that its switch hides, %s in its list', (_, index) => {
    const item = (n: number, marker: string) =>
      `<li><b>${marker}Bird ${n}</b></li>`;
    const list = (marked: boolean) =>
      `<h1>${marked ? 'xcms1x ' : ''}Hello</h1><section><ul>${[0, 1, 2]
        .filter((n) => n !== index)
        .map((n) => item(n, marked ? `xcms${n + 2}x ` : ''))
        .join('')}</ul></section>`;

    it.each(['hidden', 'name', 'anchor'])(
      'gives its field %s no box, only the tag on the corner, and nothing to scroll to',
      async (name) => {
        const h = await probed(
          () =>
            answerWith(list(true), {
              xcms1x: titleToken(['title']),
              ...Object.fromEntries(
                [0, 1, 2].map((n) => [
                  `xcms${n + 2}x`,
                  titleToken(['birds', n, 'name']),
                ]),
              ),
            }),
          list(false),
        );
        const path = ['birds', index, name];
        expect(
          await highlight(h, { ...editing(path), tag: 'Tag' }),
        ).toStrictEqual([undefined, 'field']);
        expect(outlined.corners.at(-1)).toBe('Tag');
        h.probe.handle({
          type: 'preview:scroll-to',
          requestId: 7,
          document: 'blog/a',
          path,
        });
        await vi.waitFor(() => {
          h.idle();
          expect(h.sent).toContainEqual(
            expect.objectContaining({
              type: 'preview:scroll-result',
              requestId: 7,
              found: 'no',
            }),
          );
        });
      },
    );
  });

  it('follows the typing of a field with no place on the corner, and goes when the focus leaves it or the page resets', async () => {
    const h = await probed(() =>
      answerWith(PROBED, { ...tokens, xcms4x: titleToken(['meta']) }),
    );
    const field = editing(['meta']);
    await highlight(h, { ...field, tag: 'Meta título: Gu' });
    expect(outlined.corners.at(-1)).toBe('Meta título: Gu');
    await highlight(h, { ...field, tag: 'Meta título: Guía' });
    expect(outlined.corners.at(-1)).toBe('Meta título: Guía');
    await highlight(h, { kind: 'none' });
    expect(outlined.corners.at(-1)).toBeUndefined();
    await highlight(h, { ...field, tag: 'Meta título: Guía' });
    h.probe.reset();
    expect(outlined.corners.at(-1)).toBeUndefined();
  });

  it('gives no corner tag for a document the page does not read', async () => {
    const h = await probed(() =>
      answerWith(PROBED, { ...tokens, xcms4x: titleToken(['meta']) }),
    );
    await highlight(h, {
      kind: 'editing',
      document: 'blog/other',
      path: ['meta'],
      tag: 'Meta título: Guía',
    });
    expect(outlined.corners.at(-1)).toBeUndefined();
  });

  it('gives no corner tag before the probe has answered, and shows it once the answer shows the field has no place', async () => {
    outlined.corners.length = 0;
    const h = setup();
    h.fetch.mockResolvedValue(
      answerWith(PROBED, { ...tokens, xcms4x: titleToken(['meta']) }),
    );
    document.body.innerHTML = BODY;
    h.probe.rendered('/blog/c', ['blog/a'], { documents: {}, media: {} });
    await highlight(h, { ...editing(['meta']), tag: 'Meta título: Guía' });
    expect(outlined.corners.at(-1)).toBeUndefined();
    h.idle();
    await vi.waitFor(() =>
      expect(outlined.corners.at(-1)).toBe('Meta título: Guía'),
    );
  });

  it('keeps the tag of a switch through a change of its value while a probe is due, and shows the new text at once', async () => {
    const h = await probed();
    await highlight(h, { ...editing(['published']), tag: 'Publicada: no' });
    expect(outlined.corners.at(-1)).toBe('Publicada: no');
    // The value changed: the page renders again, and its probe is due until it answers.
    h.probe.rendered('/blog/c', ['blog/a'], { documents: {}, media: {} });
    expect(outlined.corners.at(-1)).toBe('Publicada: no');
    await highlight(h, { ...editing(['published']), tag: 'Publicada: Sí' });
    expect(outlined.corners.at(-1)).toBe('Publicada: Sí');
    expect(outlined.corners.every((text) => text !== undefined)).toBe(true);
  });

  it('gives a new field no corner tag while a probe is due, though the field before it had one, and shows it once the probe answers', async () => {
    const h = await probed();
    await highlight(h, { ...editing(['published']), tag: 'Publicada: no' });
    expect(outlined.corners.at(-1)).toBe('Publicada: no');
    // Each probe reads its own response: the body of one answer can be read once.
    h.fetch.mockImplementation(async () => answerWith(PROBED, tokens));
    h.probe.rendered('/blog/c', ['blog/a'], { documents: {}, media: {} });
    await highlight(h, { ...editing(['meta']), tag: 'Meta título: Guía' });
    expect(outlined.corners.at(-1)).toBeUndefined();
    h.idle();
    await vi.waitFor(() =>
      expect(outlined.corners.at(-1)).toBe('Meta título: Guía'),
    );
  });

  it('starts the outline over for the same path in another document', async () => {
    const h = await probed();
    const field = editing(['links', 0, 'anchor']);
    await highlight(h, { ...field, tag: 'Ancla' });
    expect(
      await highlight(h, { ...field, document: 'blog/b', tag: 'Ancla' }),
    ).toStrictEqual([undefined, 'field']);
  });

  /** A page whose probe answered for these fields. `markup` has the text of each token's field where `{token}` is. */
  async function pageWith(
    markup: string,
    paths: Record<string, (string | number)[]>,
  ): Promise<Harness> {
    outlined.calls.length = 0;
    const h = setup();
    const answered = Object.fromEntries(
      Object.entries(paths).map(([token, path]) => [token, titleToken(path)]),
    );
    h.fetch.mockResolvedValue(
      answerWith(markup.replace(/\{(\w+)\}/g, '$1 $1'), answered),
    );
    document.body.innerHTML = markup.replace(/\{(\w+)\}/g, '$1');
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    return h;
  }

  const shownFor = async (h: Harness, path: (string | number)[]) =>
    (await highlight(h, editing(path)))?.[0];

  it.each([
    [
      'the one located field of a group',
      '<div><h2>{xcms1x}</h2></div><p>Other</p>',
      { xcms1x: ['seo', 'title'] },
      'h2',
    ],
    [
      'what holds a group that is shown in two far parts of the page',
      '<main><article><header><h1>{xcms1x}</h1></header><footer><p>{xcms2x}</p></footer></article></main>',
      { xcms1x: ['seo', 'title'], xcms2x: ['seo', 'note'] },
      'article',
    ],
    [
      'what is visible around a hidden section',
      '<main><section hidden><b>{xcms1x}</b><i>{xcms2x}</i></section></main>',
      { xcms1x: ['seo', 'title'], xcms2x: ['seo', 'note'] },
      'main',
    ],
  ])('goes round %s', async (_name, markup, paths, selector) => {
    const h = await pageWith(markup, paths);
    expect(await shownFor(h, ['seo', 'anchor'])).toBe(select(selector));
  });

  it.each([
    '<header><h1>{xcms1x}</h1></header><footer><p>{xcms2x}</p></footer>',
    '<main><header><h1>{xcms1x}</h1></header><footer><p>{xcms2x}</p></footer></main>',
  ])(
    'draws no box when only the page holds a group shown in two far parts: %s',
    async (markup) => {
      const h = await pageWith(markup, {
        xcms1x: ['seo', 'title'],
        xcms2x: ['seo', 'note'],
      });
      expect(await shownFor(h, ['seo', 'anchor'])).toBeUndefined();
      // A field with a position of its own keeps its box.
      expect(await shownFor(h, ['seo', 'note'])).toBe(select('p'));
    },
  );

  it.each([
    [
      'only the page holds a group shown in two far parts',
      '<header><h1>{xcms1x}</h1></header><footer><p>{xcms2x}</p></footer>',
      'no',
    ],
    [
      'only the page is visible around a hidden group',
      '<section hidden><b>{xcms1x}</b><i>{xcms2x}</i></section>',
      'hidden',
    ],
  ])('moves nothing for a group when %s', async (_name, markup, answer) => {
    const h = await pageWith(markup, {
      xcms1x: ['seo', 'title'],
      xcms2x: ['seo', 'note'],
    });
    const found: Element[] = [];
    revealed.sink = found;
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['seo'],
    });
    expect(found).toStrictEqual([]);
    expect(h.sent.at(-1)).toMatchObject({ found: answer });
  });

  describe('a scroll request', () => {
    const SECTIONS =
      '<section><h2>{xcms1x}</h2><div><a>{xcms2x}</a><a>{xcms3x}</a></div></section>';
    const paths = {
      xcms1x: ['links', 0, 'name'],
      xcms2x: ['links', 0, 'cta', 'label'],
      xcms3x: ['links', 0, 'cta', 'href'],
    };

    async function asked(request: object) {
      const h = await pageWith(SECTIONS, paths);
      const found: Element[] = [];
      revealed.sink = found;
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 1,
        document: 'blog/a',
        ...request,
      });
      return { found, answer: h.sent.at(-1) };
    }

    it('moves to what holds a list item or group asked for as itself, landing it whole', async () => {
      const { found, answer } = await asked({
        path: ['links', 0, 'cta'],
      });
      expect(found).toStrictEqual([select('div')]);
      expect(revealed.whole).toStrictEqual([true]);
      expect(answer).toStrictEqual({
        type: 'preview:scroll-result',
        requestId: 1,
        found: 'yes',
      });
    });

    it('moves nothing for a list item the page does not show', async () => {
      const { found, answer } = await asked({
        path: ['links', 4],
      });
      expect(found).toStrictEqual([]);
      expect(answer).toStrictEqual({
        type: 'preview:scroll-result',
        requestId: 1,
        found: 'no',
      });
    });

    it('lands a field by its own element, not as a whole', async () => {
      const { found } = await asked({ path: ['links', 0, 'name'] });
      expect(found).toStrictEqual([select('h2')]);
      expect(revealed.whole).toStrictEqual([false]);
      expect(revealed.checked).toStrictEqual([]);
    });

    it('with `ifAway`, stays while part of what the mark goes round is in view', async () => {
      revealed.inView = true;
      const { found, answer } = await asked({
        path: ['links', 0, 'anchor'],
        ifAway: true,
      });
      expect(found).toStrictEqual([]);
      expect(revealed.checked).toStrictEqual([select('section')]);
      expect(answer).toMatchObject({ found: 'yes' });
    });

    it('with `ifAway`, moves as a scroll does once nothing of it is in view', async () => {
      const { found } = await asked({
        path: ['links', 0, 'name'],
        ifAway: true,
      });
      expect(revealed.checked).toStrictEqual([select('h2')]);
      expect(found).toStrictEqual([select('h2')]);
    });
  });

  it('shows the smallest element that holds every field of a list item', async () => {
    const h = await probed();
    const [element] = (await highlight(h, editing(['links', 0]))) ?? [];
    expect(element).toBe(select('li'));
  });

  it('shows the closest visible element for a hidden one', async () => {
    const h = await probed();
    select('b').setAttribute('hidden', '');
    const [element] = (await highlight(h, editing(['links', 0, 'name']))) ?? [];
    expect(element).toBe(select('li'));
  });

  it('breaks the line of a field that nobody sees, and ends its tag with the word for it', async () => {
    const h = await probed();
    const field = {
      ...editing(['links', 0, 'name']),
      tag: 'Name: One',
      hidden: 'oculto',
    };
    await highlight(h, field);
    expect(outlined.broken.at(-1)).toBeFalsy();
    expect(outlined.texts.at(-1)).toBeUndefined();
    select('b').setAttribute('hidden', '');
    await highlight(h, field);
    expect(outlined.broken.at(-1)).toBe(true);
    expect(outlined.texts.at(-1)).toBe('Name: One · oculto');
    // An editor that sends no word gets the tag alone.
    const { hidden: _, ...plain } = field;
    await highlight(h, plain);
    expect(outlined.texts.at(-1)).toBe('Name: One');
  });

  it('follows a field that a script of the page hides and shows again, with no render', async () => {
    const h = await probed();
    await highlight(h, {
      ...editing(['links', 0, 'name']),
      tag: 'Name: One',
      hidden: 'hidden',
    });
    const calls = outlined.calls.length;
    select('b').setAttribute('hidden', '');
    await vi.waitFor(() => expect(outlined.calls.length).toBe(calls + 1));
    expect(outlined.calls.at(-1)).toStrictEqual([select('li'), 'positions']);
    expect(outlined.broken.at(-1)).toBe(true);
    select('b').removeAttribute('hidden');
    await vi.waitFor(() => expect(outlined.calls.length).toBe(calls + 2));
    expect(outlined.calls.at(-1)).toStrictEqual([select('b'), 'positions']);
    // A change that moves nothing of the field draws nothing.
    select('h1').setAttribute('class', 'x');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(outlined.calls.length).toBe(calls + 2);
  });

  it('follows a field that another width of the page hides', async () => {
    const h = await probed();
    await highlight(h, editing(['links', 0, 'name']));
    const calls = outlined.calls.length;
    const name = select('b');
    name.getClientRects = () => [] as unknown as DOMRectList;
    name.getBoundingClientRect = () => ({ width: 0, height: 0 }) as DOMRect;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() =>
      expect(outlined.calls.slice(calls)).toStrictEqual([
        [select('li'), 'positions'],
      ]),
    );
    expect(outlined.broken.at(-1)).toBe(true);
  });

  it.each([
    [
      'the hidden attribute',
      (element: Element) => element.setAttribute('hidden', ''),
    ],
    [
      'a closed panel',
      (element: Element) => {
        element.outerHTML = `<details>${element.outerHTML}</details>`;
      },
    ],
    [
      'a panel that a script has folded',
      (element: Element) => {
        const panel = document.createElement('div');
        panel.style.overflow = 'hidden';
        panel.getBoundingClientRect = () =>
          ({ width: 10, height: 0 }) as DOMRect;
        element.replaceWith(panel);
        panel.append(element);
      },
    ],
  ])('offers no other width for what %s hides', async (_name, close) => {
    const h = await probed();
    close(select('b'));
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['links', 0, 'name'],
    });
    expect(h.sent.at(-1)).toEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'hidden',
    });
  });

  it('answers for the fields of the document the editor asks about, now and after each probe', async () => {
    const h = await probed();
    const answers = () =>
      h.sent.flatMap((message) =>
        message.type === 'preview:shown' ? [message.documents] : [],
      );
    expect(answers()).toHaveLength(1);
    expect(answers()[0]?.['blog/a']).not.toHaveProperty('own');
    h.probe.handle({ type: 'preview:fields', document: 'blog/a' });
    expect(answers()).toHaveLength(2);
    expect(answers()[1]?.['blog/a']).toMatchObject({
      own: expect.arrayContaining([['title'], ['links', 0, 'name']]),
      parts: expect.arrayContaining([['links', 0]]),
      unsure: [],
    });
    // A document the page does not read has no answers.
    h.probe.handle({ type: 'preview:fields', document: 'blog/b' });
    expect(answers()[2]).not.toHaveProperty('blog/b');
    expect(answers()[2]?.['blog/a']).not.toHaveProperty('own');
  });

  it('asks nothing of the page before its first probe, whose answer says it', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(answerWith(PROBED, tokens));
    h.probe.handle({ type: 'preview:fields', document: 'blog/a' });
    expect(h.sent).toEqual([]);
    document.body.innerHTML = BODY;
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    expect(h.sent).toMatchObject([
      {
        type: 'preview:shown',
        documents: { 'blog/a': { own: expect.any(Array) } },
      },
    ]);
  });

  it('finds the list item that a mark names by its id, wherever it stands in the list', async () => {
    const h = await probed(() =>
      Response.json({
        ...probePayload(),
        html: `<html><head></head><body>${PROBED}</body></html>`,
        probe: {
          tokens,
          capped: false,
          items: [
            { document: 'blog/a', path: ['links', 0], id: 'one' },
            { document: 'blog/a', path: ['links', 1], id: 'two' },
            { document: 'blog/b', path: ['links', 2], id: 'three' },
          ],
        },
      }),
    );
    const mark = (id: string) =>
      select('p').setAttribute('data-cms', `blog/a#links[id=${id}].price`);
    mark('two');
    const [element] =
      (await highlight(h, editing(['links', 1, 'price']))) ?? [];
    expect(element).toBe(select('p'));
    // An id that no item of the document has names nothing.
    mark('three');
    const [other] = (await highlight(h, editing(['links', 2, 'price']))) ?? [];
    expect(other).toBeUndefined();
  });

  it.each([
    ['none', { kind: 'none' }],
    ['a field of another document', { ...editing(['title']), document: 'x' }],
    ['a field nothing stands for', editing(['nothing'])],
  ])('shows nothing for %s', async (_name, message) => {
    const h = await probed();
    await highlight(h, editing(['title']));
    expect(await highlight(h, message)).toStrictEqual([undefined, 'field']);
  });

  it('shows the field again after a render, as the same field', async () => {
    const h = await probed();
    await highlight(h, editing(['title']));
    h.page(BODY);
    expect(outlined.calls.at(-1)).toStrictEqual([select('h1'), undefined]);
  });

  it('shows a field that was asked for before the probe answered, once it does', async () => {
    outlined.calls.length = 0;
    const h = setup();
    h.fetch.mockResolvedValue(answerWith(PROBED, tokens));
    document.body.innerHTML = BODY;
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    expect(await highlight(h, editing(['title']))).toStrictEqual([
      undefined,
      'field',
    ]);
    h.idle();
    // The probe's look is told from a render's: its positions can move the box, with nothing changed on the page.
    await vi.waitFor(() =>
      expect(outlined.calls.at(-1)).toStrictEqual([select('h1'), 'positions']),
    );
  });

  it('shows nothing when only the whole page holds the fields of a list item', async () => {
    outlined.calls.length = 0;
    const h = setup();
    h.fetch.mockResolvedValue(
      answerWith('<b>xcms2x One</b><i>xcms3x First</i>', tokens),
    );
    document.body.innerHTML = '<b>One</b><i>First</i>';
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    expect(await highlight(h, editing(['links', 0]))).toStrictEqual([
      undefined,
      'field',
    ]);
    expect(await highlight(h, editing(['links', 0, 'name']))).toStrictEqual([
      select('b'),
      'field',
    ]);
  });

  it('keeps the position of a marked field through a render that differs there for a moment', async () => {
    outlined.calls.length = 0;
    const h = setup();
    // The text stands twice, so only the position says which element shows the field.
    const live = '<h1>Hello</h1><p>Hello</p>';
    const html = `<!DOCTYPE html><html><head></head><body>${live}</body></html>`;
    h.fetch.mockResolvedValue(
      answerWith('<h1>xcms1x Hello</h1><p>Hello</p>', tokens),
    );
    document.body.innerHTML = live;
    const render = (): void =>
      h.probe.rendered(
        '/blog/a',
        ['blog/a'],
        { documents: {}, media: {} },
        html,
      );
    render();
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    await highlight(h, editing(['title']));
    select('h1').textContent = 'Not yet';
    render();
    // For that moment the text is found at its other place.
    expect(outlined.calls.at(-1)).toStrictEqual([select('p'), undefined]);
    select('h1').textContent = 'Hello';
    render();
    expect(outlined.calls.at(-1)).toStrictEqual([select('h1'), undefined]);
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 7,
      document: 'blog/a',
      path: ['title'],
    });
    expect(h.sent.at(-1)).toStrictEqual({
      type: 'preview:scroll-result',
      requestId: 7,
      found: 'yes',
    });
  });

  it('keeps the box where it is while a typed text has left its position, until the next positions', async () => {
    outlined.calls.length = 0;
    const h = setup();
    h.fetch.mockResolvedValue(answerWith(PROBED, tokens));
    document.body.innerHTML = BODY;
    const render = (name: string): void =>
      h.probe.rendered('/blog/a', ['blog/a'], {
        documents: { 'blog/a': { links: [{ name, note: 'First' }] } },
        media: {},
      });
    render('One');
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    expect(await highlight(h, editing(['links', 0, 'name']))).toStrictEqual([
      select('b'),
      'field',
    ]);
    // The site shows the typed text in its own form: the position no longer shows it, and the item stands for it.
    select('b').textContent = 'No. 2';
    render('Two');
    expect(outlined.calls.at(-1)).toStrictEqual([select('b'), undefined]);
    // Asked for anew, the field has no box to keep: what is left of its item stands for it.
    await highlight(h, editing(['links', 0, 'note']));
    expect(await highlight(h, editing(['links', 0, 'name']))).toStrictEqual([
      select('i'),
      'field',
    ]);
  });

  it('loads nothing to clear a mark that was never drawn', async () => {
    const loadOutline = vi.fn(() => import('./outline.ts'));
    const h = setup({ loadOutline });
    h.probe.handle({ type: 'preview:highlight', kind: 'none' });
    expect(loadOutline).not.toHaveBeenCalled();
  });

  it('asks for the outline again after a load that failed', async () => {
    outlined.calls.length = 0;
    const loadOutline = vi
      .fn(() => import('./outline.ts'))
      .mockRejectedValueOnce(new Error('the chunk did not load'));
    const h = setup({ loadOutline });
    h.probe.handle({ type: 'preview:highlight', ...editing(['title']) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(outlined.calls).toStrictEqual([]);
    await highlight(h, editing(['title']));
    expect(loadOutline).toHaveBeenCalledTimes(2);
  });

  describe('a moved item', () => {
    const items: Record<string, ProbeToken> = {
      xcms1x: titleToken(['links', 0, 'name']),
      xcms2x: titleToken(['links', 1, 'name']),
    };
    const list = (first: string, second: string): string =>
      `<ul><li><b>${first}</b></li><li><b>${second}</b></li></ul>`;
    const moved = (draftId: number) => ({
      type: 'preview:highlight' as const,
      kind: 'moved' as const,
      document: 'blog/a',
      path: ['links', 1],
      from: ['links', 0],
      draftId,
    });
    const draft = (draftId: number) => ({
      documents: {},
      media: {},
      draftId,
    });

    /** A page whose probe has answered, before the move. */
    async function listed(
      loadOutline?: Parameters<typeof startProbe>[0]['loadOutline'],
    ): Promise<Harness> {
      outlined.tints.length = 0;
      const h = setup(loadOutline ? { loadOutline } : {});
      h.fetch.mockImplementation(async () =>
        answerWith(list('xcms1x One', 'xcms2x Two'), items),
      );
      document.body.innerHTML = list('One', 'Two');
      h.probe.rendered('/blog/a', ['blog/a'], draft(1));
      h.idle();
      await vi.waitFor(() =>
        expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
      );
      return h;
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('tints the place the item took, once a render with its draft is applied', async () => {
      const h = await listed();
      h.probe.handle(moved(3));
      h.probe.rendered('/blog/a', ['blog/a'], draft(2));
      await settle();
      expect(outlined.tints).toStrictEqual([]);
      h.page(list('One', 'Two'));
      h.probe.rendered('/blog/a', ['blog/a'], draft(3));
      await vi.waitFor(() =>
        expect(outlined.tints).toStrictEqual([['0,1', false]]),
      );
    });

    it('tints once the outline has loaded, when the probe answered before it', async () => {
      let release = (): void => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const h = await listed(() => held.then(() => import('./outline.ts')));
      h.probe.handle(moved(3));
      h.probe.rendered('/blog/a', ['blog/a'], {
        ...draft(3),
        documents: { 'blog/a': { data: { links: [] } } },
      });
      // The probe after a change of a list waits a moment first.
      await vi.waitFor(
        () => {
          h.idle();
          expect(h.sent.filter((m) => m.type === 'preview:shown')).toHaveLength(
            2,
          );
        },
        { timeout: 3000 },
      );
      expect(outlined.tints).toStrictEqual([]);
      release();
      await vi.waitFor(() =>
        expect(outlined.tints).toStrictEqual([['0,1', false]]),
      );
    });

    it('ends a running tint when the page is replaced', async () => {
      const h = await listed();
      h.probe.handle(moved(3));
      h.probe.rendered('/blog/a', ['blog/a'], draft(3));
      await vi.waitFor(() => expect(outlined.tints).toHaveLength(1));
      const ended = outlined.ended;
      h.probe.reset();
      expect(outlined.ended).toBe(ended + 1);
    });

    it('drops the move when its render fails, and not for an older draft', async () => {
      const h = await listed();
      h.probe.handle(moved(3));
      h.probe.drop(2);
      h.probe.drop(undefined);
      h.probe.rendered('/blog/a', ['blog/a'], draft(3));
      await vi.waitFor(() => expect(outlined.tints).toHaveLength(1));
      outlined.tints.length = 0;
      h.probe.handle(moved(5));
      h.probe.drop(5);
      h.probe.rendered('/blog/a', ['blog/a'], draft(6));
      await settle();
      expect(outlined.tints).toStrictEqual([]);
    });

    it('forgets the move when the page is replaced', async () => {
      const h = await listed();
      h.probe.handle(moved(3));
      h.probe.reset();
      h.probe.rendered('/blog/a', ['blog/a'], draft(3));
      await settle();
      expect(outlined.tints).toStrictEqual([]);
    });
  });

  describe('an item of a list moved with its arrow', () => {
    const START = ['Ana', 'Marco', 'Lena', 'Noor'];
    type Kind = 'references' | 'texts' | 'images';

    /** The page's list as each kind of item draws it, with the probe's tokens in place of its values when asked. */
    const drawn = (kind: Kind, names: string[], marked = false): string =>
      `<ul>${names
        .map((name) => {
          const token = `xcms${START.indexOf(name) + 1}x`;
          return kind === 'images'
            ? `<li><img src="${marked ? token : `/${name}.png`}"></li>`
            : `<li><b>${marked ? `${token} ` : ''}${name}</b></li>`;
        })
        .join('')}</ul>`;

    /** The draft value of an item: the document a reference names, a picture's address, or the text itself. */
    const draftValue = (kind: Kind, name: string): string =>
      ({
        references: `people/${name}`,
        texts: name,
        images: `/${name}.png`,
      })[kind];

    /** What the probe answers for the list in this order. A reference has no token of its own: the documents it names
     *  have. */
    const answered = (kind: Kind, names: string[]): Response =>
      Response.json({
        ...probePayload(),
        html: `<html><head></head><body>${drawn(kind, names, true)}</body></html>`,
        own: { document: 'blog/a' },
        probe: {
          tokens: Object.fromEntries(
            names.map((name, index) => [
              `xcms${START.indexOf(name) + 1}x`,
              kind === 'references'
                ? {
                    document: `people/${name}`,
                    path: ['name'],
                    kind: 'string',
                  }
                : {
                    document: 'blog/a',
                    path: ['list', index],
                    kind: kind === 'images' ? 'image' : 'string',
                  },
            ]),
          ),
          capped: false,
          references:
            kind === 'references'
              ? names.map((name, index) => ({
                  document: 'blog/a',
                  path: ['list', index],
                  target: `people/${name}`,
                }))
              : [],
        },
      });

    const draft = (kind: Kind, names: string[], draftId: number) => ({
      documents: {
        'blog/a': { list: names.map((name) => draftValue(kind, name)) },
      },
      media: {},
      draftId,
    });
    const move = (from: number, to: number, draftId: number) => ({
      type: 'preview:highlight' as const,
      kind: 'moved' as const,
      document: 'blog/a',
      path: ['list', to],
      from: ['list', from],
      draftId,
    });
    const shownCount = (h: Harness): number =>
      h.sent.filter((message) => message.type === 'preview:shown').length;
    /** Lets the probe that is due answer: after a change of a list it waits a moment first. */
    const answers = (h: Harness, count: number) =>
      vi.waitFor(
        () => {
          h.idle();
          expect(shownCount(h)).toBe(count);
        },
        { timeout: 3000 },
      );

    async function opened(kind: Kind): Promise<Harness> {
      outlined.tints.length = 0;
      outlined.added.length = 0;
      const h = setup();
      h.fetch.mockImplementation(async () => answered(kind, START));
      document.body.innerHTML = drawn(kind, START);
      h.probe.rendered('/blog/a', ['blog/a'], draft(kind, START, 1));
      await answers(h, 1);
      return h;
    }

    /** A render with the items in this order lands. */
    const render = (
      h: Harness,
      kind: Kind,
      names: string[],
      draftId: number,
    ): void => {
      document.body.innerHTML = drawn(kind, names);
      h.probe.rendered('/blog/a', ['blog/a'], draft(kind, names, draftId));
    };
    const moved = (names: string[], from: number, to: number): string[] => {
      const next = [...names];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    };

    it.each(
      (['references', 'texts', 'images'] as const).flatMap((kind) =>
        [1, 3].flatMap((presses) => [
          { kind, presses, way: 'down', start: 0, step: 1 },
          { kind, presses, way: 'up', start: 3, step: -1 },
        ]),
      ),
    )(
      'tints the item that moved: $kind, $presses press(es) $way',
      async ({ kind, presses, start, step }) => {
        const h = await opened(kind);
        let names = START;
        for (let press = 0; press < presses; press++) {
          const from = start + press * step;
          const to = from + step;
          names = moved(names, from, to);
          h.probe.handle(move(from, to, press + 2));
          render(h, kind, names, press + 2);
          // No probe answers between the presses.
          await vi.waitFor(() =>
            expect(outlined.tints).toHaveLength(press + 1),
          );
          expect(outlined.tints.at(-1)).toStrictEqual([`0,${to}`, step < 0]);
        }
      },
    );

    it('waits for the probe for a reference moved while the positions are lost, and never tints another', async () => {
      const h = await opened('references');
      const first = moved(START, 0, 1);
      // A change of the list that no move made, such as a removal undone.
      render(h, 'references', first, 2);
      const second = moved(first, 1, 2);
      h.probe.handle(move(1, 2, 3));
      h.fetch.mockImplementation(async () => answered('references', second));
      render(h, 'references', second, 3);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(outlined.tints).toStrictEqual([]);
      await answers(h, 2);
      expect(outlined.tints).toStrictEqual([['0,2', false]]);
    });

    it('keeps the tint on the moved reference once the probe answers', async () => {
      const h = await opened('references');
      const names = moved(START, 0, 1);
      h.probe.handle(move(0, 1, 2));
      h.fetch.mockImplementation(async () => answered('references', names));
      render(h, 'references', names, 2);
      await answers(h, 2);
      expect(outlined.tints).toStrictEqual([['0,1', false]]);
    });

    it('gives the outline the place of an added reference', async () => {
      const h = await opened('references');
      const item = { document: 'blog/a', path: ['list', 1], tag: 'New', go: 1 };
      h.probe.rendered('/blog/a', ['blog/a'], {
        ...draft('references', START, 2),
        added: [item],
      });
      await vi.waitFor(() =>
        expect(outlined.added.at(-1)).toStrictEqual([
          { ...item, own: [[0, 1]], other: [[0, 0]], under: false },
        ]),
      );
    });

    it('tints in the second list when two lists of the page name the same documents', async () => {
      outlined.tints.length = 0;
      const h = setup();
      const groups = [
        ['Ana', 'Marco'],
        ['Ana', 'Marco'],
      ];
      const page = (rows: string[][], marked = false): string =>
        rows
          .map(
            (names, row) =>
              `<section><h2>${marked ? `xcms${row + 8}x ` : ''}Row ${row}</h2>${drawn('references', names, marked)}</section>`,
          )
          .join('');
      const rowsDraft = (rows: string[][], draftId: number) => ({
        documents: {
          'blog/a': {
            rows: rows.map((names, row) => ({
              title: `Row ${row}`,
              people: names.map((name) => draftValue('references', name)),
            })),
          },
        },
        media: {},
        draftId,
      });
      h.fetch.mockResolvedValue(
        Response.json({
          ...probePayload(),
          html: `<html><head></head><body>${page(groups, true)}</body></html>`,
          own: { document: 'blog/a' },
          probe: {
            tokens: {
              xcms1x: {
                document: 'people/Ana',
                path: ['name'],
                kind: 'string',
              },
              xcms2x: {
                document: 'people/Marco',
                path: ['name'],
                kind: 'string',
              },
              xcms8x: titleToken(['rows', 0, 'title']),
              xcms9x: titleToken(['rows', 1, 'title']),
            },
            capped: false,
            references: groups.flatMap((names, row) =>
              names.map((name, index) => ({
                document: 'blog/a',
                path: ['rows', row, 'people', index],
                target: `people/${name}`,
              })),
            ),
          },
        }),
      );
      document.body.innerHTML = page(groups);
      h.probe.rendered('/blog/a', ['blog/a'], rowsDraft(groups, 1));
      await answers(h, 1);
      const next = [groups[0]!, ['Marco', 'Ana']];
      h.probe.handle({
        ...move(0, 1, 2),
        path: ['rows', 1, 'people', 1],
        from: ['rows', 1, 'people', 0],
      });
      document.body.innerHTML = page(next);
      h.probe.rendered('/blog/a', ['blog/a'], rowsDraft(next, 2));
      await vi.waitFor(() =>
        expect(outlined.tints).toStrictEqual([['1,1,1', false]]),
      );
    });
  });

  describe('a move in a list where an item shows nothing', () => {
    const NAMES = ['Heron', 'Plover', 'Curlew'];
    type Kind = 'texts' | 'references';

    /** The list as the page draws it: the item named `off` renders nothing. */
    const drawn = (names: string[], off: string, marked = false): string =>
      `<main><h1>${marked ? 'xcms9x ' : ''}Birds</h1><ul>${names
        .filter((name) => name !== off)
        .map((name) => {
          const n = NAMES.indexOf(name) + 1;
          const [one, two] = marked ? [`xcms${n}x `, `xcms1${n}x `] : ['', ''];
          return `<li><b>${one}${name}</b><i>${two}Seen by ${name}</i></li>`;
        })
        .join('')}</ul></main>`;

    /** What the probe answers: an item that renders nothing has no token on the page. For references the texts are those
     *  of the documents that the items name. */
    const answered = (kind: Kind, names: string[], off: string): Response => {
      const isText = kind === 'texts';
      const shown = names.filter((name) => name !== off);
      return Response.json({
        ...probePayload(),
        html: `<html><head></head><body>${drawn(names, off, true)}</body></html>`,
        own: { document: 'blog/a' },
        probe: {
          tokens: Object.fromEntries([
            ['xcms9x', titleToken(['title'])],
            ...shown.flatMap((name) => {
              const n = NAMES.indexOf(name) + 1;
              const field = (key: string) => ({
                document: isText ? 'blog/a' : `birds/${name}`,
                path: isText ? ['list', names.indexOf(name), key] : [key],
                kind: 'string',
              });
              return [
                [`xcms${n}x`, field('name')],
                [`xcms1${n}x`, field('note')],
              ];
            }),
          ]),
          capped: false,
          references: isText
            ? []
            : names.map((name, index) => ({
                document: 'blog/a',
                path: ['list', index],
                target: `birds/${name}`,
              })),
        },
      });
    };

    const draft = (kind: Kind, names: string[], off: string, id: number) => ({
      documents: {
        'blog/a': {
          title: 'Birds',
          list: names.map((name) =>
            kind === 'texts'
              ? { name, note: `Seen by ${name}`, off: name === off }
              : `birds/${name}`,
          ),
        },
      },
      media: {},
      draftId: id,
    });
    const answers = (h: Harness, count: number) =>
      vi.waitFor(
        () => {
          h.idle();
          expect(
            h.sent.filter(({ type }) => type === 'preview:shown'),
          ).toHaveLength(count);
        },
        { timeout: 3000 },
      );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** A page whose positions are known, with a way to move items and to land a render of the list as it is then. */
    async function opened(kind: Kind, off: string) {
      outlined.tints.length = 0;
      revealed.sink = [];
      const h = setup();
      let names = NAMES;
      let id = 1;
      const land = () => {
        h.fetch.mockImplementation(async () => answered(kind, names, off));
        document.body.innerHTML = drawn(names, off);
        h.probe.rendered('/blog/a', ['blog/a'], draft(kind, names, off, id));
      };
      land();
      await answers(h, 1);
      return {
        h,
        /** Tells the page of a move that the next render has. */
        move(from: number, to: number) {
          const next = [...names];
          next.splice(to, 0, ...next.splice(from, 1));
          names = next;
          h.probe.handle({
            type: 'preview:highlight',
            kind: 'moved',
            document: 'blog/a',
            path: ['list', to],
            from: ['list', from],
            draftId: id + 1,
          });
        },
        /** Lands the render that has the moves told so far. */
        next() {
          id += 1;
          land();
        },
      };
    }
    /** The items that were tinted, with the way of the arrow: undefined for a tint that only follows its item. */
    const tinted = () =>
      outlined.tints.map(([place, up]) => {
        const item = place
          .split(',')
          .reduce<Element | undefined>(
            (node, index) => node?.children[Number(index)],
            document.body,
          );
        return [item?.localName, item?.querySelector('b')?.textContent, up];
      });

    const MOVES = [
      [0, 1],
      [1, 2],
      [2, 1],
      [1, 0],
    ] as const;
    it.each(
      (['texts', 'references'] as const).flatMap((kind) =>
        NAMES.flatMap((off) =>
          MOVES.map(([from, to]) => ({ kind, off, from, to })),
        ),
      ),
    )(
      'marks the moved item alone, and nothing for one that shows nothing: $kind, $off shows nothing, $from to $to',
      async ({ kind, off, from, to }) => {
        const { h, move, next } = await opened(kind, off);
        move(from, to);
        next();
        await settle();
        const name = NAMES[from];
        const expected = name === off ? [] : [['li', name, to < from]];
        expect(tinted()).toStrictEqual(expected);
        expect(revealed.sink).toHaveLength(expected.length);
        // The new positions say the same.
        await answers(h, 2);
        await settle();
        expect(tinted()).toStrictEqual(expected);
        expect(revealed.sink).toHaveLength(expected.length);
      },
    );

    it.each([
      ['each with its render', true],
      ['both in one render', false],
    ])(
      'follows an item over two quick moves, past one that shows nothing: %s',
      async (_, apart) => {
        const { h, move, next } = await opened('texts', 'Plover');
        move(0, 1);
        if (apart) next();
        await settle();
        move(1, 2);
        next();
        await settle();
        expect(tinted().at(-1)).toStrictEqual(['li', 'Heron', false]);
        const count = outlined.tints.length;
        await answers(h, 2);
        await settle();
        expect(outlined.tints).toHaveLength(count);
      },
    );

    it('marks nothing for an item that shows nothing, over two quick moves', async () => {
      const { h, move, next } = await opened('texts', 'Heron');
      move(0, 1);
      next();
      move(1, 2);
      next();
      await answers(h, 2);
      await settle();
      expect(outlined.tints).toStrictEqual([]);
    });

    it('counts a second item from where the first move left the list', async () => {
      const { move, next } = await opened('texts', 'Heron');
      // The one that shows nothing goes last, and then the last of the others goes up.
      move(0, 2);
      next();
      move(1, 0);
      next();
      await settle();
      expect(tinted()).toStrictEqual([['li', 'Curlew', true]]);
    });

    it('waits for the new positions for a move after another change of the list', async () => {
      const { h, move, next } = await opened('texts', 'Plover');
      move(0, 1);
      next();
      await settle();
      outlined.tints.length = 0;
      // A switch of an item: which ones show is not known until the next probe.
      const now = ['Plover', 'Heron', 'Curlew'];
      h.probe.rendered('/blog/a', ['blog/a'], draft('texts', now, 'Curlew', 2));
      move(1, 2);
      next();
      await settle();
      expect(outlined.tints).toStrictEqual([]);
      await answers(h, 2);
      await settle();
      expect(tinted()).toStrictEqual([['li', 'Heron', false]]);
    });
  });

  describe('the items added since the last save', () => {
    const items: Record<string, ProbeToken> = {
      xcms1x: titleToken(['links', 0, 'name']),
      xcms2x: titleToken(['links', 1, 'name']),
    };
    const list = (first: string, second: string): string =>
      `<ul><li><b>${first}</b></li><li><b>${second}</b></li></ul>`;
    const item = (index: number, more: Partial<AddedItem> = {}): AddedItem => ({
      document: 'blog/a',
      path: ['links', index],
      tag: 'New · Save to keep',
      ...more,
    });
    const draft = (draftId: number, added?: readonly AddedItem[]) => ({
      documents: {},
      media: {},
      draftId,
      ...(added && { added }),
    });
    const FIRST = [[0, 0, 0]];
    const SECOND = [[0, 1, 0]];

    async function probedWith(
      added?: readonly AddedItem[],
      marked = list('xcms1x One', 'xcms2x Two'),
    ): Promise<Harness> {
      outlined.added.length = 0;
      const h = setup();
      h.fetch.mockImplementation(async () => answerWith(marked, items));
      document.body.innerHTML = list('One', 'Two');
      h.probe.rendered('/blog/a', ['blog/a'], draft(1, added));
      h.idle();
      await vi.waitFor(() =>
        expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
      );
      return h;
    }

    it('gives the outline the places of the item and of the one beside it, once the positions are known', async () => {
      await probedWith([item(1, { mark: 'open', go: 4 }), item(0)]);
      await vi.waitFor(() =>
        expect(outlined.added.at(-1)).toStrictEqual([
          {
            ...item(1),
            own: SECOND,
            other: FIRST,
            under: false,
            mark: 'open',
            go: 4,
          },
          { ...item(0), own: FIRST, other: SECOND, under: false },
        ]),
      );
    });

    it.each([
      ['under the item above', 1, FIRST, SECOND, true],
      ['under the last item', 2, SECOND, FIRST, true],
      [
        'over the item that has its place, at the top of the list',
        0,
        FIRST,
        SECOND,
        false,
      ],
    ])(
      'puts the line of a left-out item %s',
      async (_, index, own, other, under) => {
        await probedWith([item(index, { mark: 'line' })]);
        await vi.waitFor(() =>
          expect(outlined.added.at(-1)).toStrictEqual([
            { ...item(index, { mark: 'line' }), own, other, under },
          ]),
        );
      },
    );

    it('takes no place from a script that holds the value, before the element that shows it or alone', async () => {
      const [one, two] = ['xcms1x', 'xcms2x'].map(
        (token) => `<script>const name = "${token}";</script>`,
      );
      await probedWith(
        [item(1)],
        `<ul>${one}<li><b>One</b></li>${two}<li><b>xcms2x Two</b></li></ul>`,
      );
      await vi.waitFor(() =>
        expect(outlined.added.at(-1)).toStrictEqual([
          { ...item(1), own: SECOND, other: [], under: false },
        ]),
      );
    });

    it('leaves out an item of a document the page does not read', async () => {
      await probedWith([item(1, { document: 'blog/other' })]);
      expect(outlined.added.at(-1)).toStrictEqual([]);
    });

    it.each([
      ['draws no box, tag or scroll for a field of a left-out item', 2, false],
      ['draws the box of the item that stands at that place', 1, true],
    ])('%s', async (_, index, drawn) => {
      const h = await probedWith([item(index, { mark: 'line' })]);
      const path = ['links', index, 'name'];
      const before = outlined.calls.length;
      h.probe.handle({
        type: 'preview:highlight',
        kind: 'editing',
        document: 'blog/a',
        path,
        tag: 'Name',
      });
      await vi.waitFor(() =>
        expect(outlined.calls.length).toBeGreaterThan(before),
      );
      expect(outlined.calls.at(-1)?.[0] !== undefined).toBe(drawn);
      expect(outlined.corners.at(-1)).toBeUndefined();
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 7,
        document: 'blog/a',
        path,
      });
      expect(h.sent.at(-1)).toMatchObject({
        type: 'preview:scroll-result',
        requestId: 7,
        found: drawn ? 'yes' : 'no',
      });
    });

    it('takes the marks off with a draft that names none', async () => {
      const h = await probedWith([item(1)]);
      await vi.waitFor(() => expect(outlined.added.at(-1)).toHaveLength(1));
      h.probe.rendered('/blog/a', ['blog/a'], draft(2));
      expect(outlined.added.at(-1)).toStrictEqual([]);
    });

    it('takes the marks off while the positions are not known', async () => {
      const h = await probedWith([item(1)]);
      await vi.waitFor(() => expect(outlined.added.at(-1)).toHaveLength(1));
      // A list that changes length can put another item at each old place.
      h.probe.rendered('/blog/a', ['blog/a'], {
        ...draft(2, [item(1)]),
        documents: { 'blog/a': { data: { links: [] } } },
      });
      expect(outlined.added.at(-1)).toStrictEqual([]);
    });

    it('loads no outline for a page with nothing added', async () => {
      const made = outlined.made;
      await probedWith();
      expect(outlined.made).toBe(made);
    });
  });

  it('clears the box when the page is replaced', async () => {
    const h = await probed();
    await highlight(h, editing(['title']));
    h.probe.reset();
    expect(outlined.calls.at(-1)).toStrictEqual([undefined, 'field']);
  });
});

describe('a click while the click module loads', () => {
  const EDIT = { type: 'preview:edit-clicks', on: true };
  const OFF = { type: 'preview:edit-clicks', on: false };

  /** A loader whose module arrives, or fails, when the test says so. */
  const gate = () => {
    let open = (): void => {};
    let fail = (): void => {};
    const loader = vi.fn(
      () =>
        new Promise<typeof clickModule>((done, failed) => {
          open = () => done(clickModule);
          fail = () => failed(new Error('not loaded'));
        }),
    );
    return { loader, open: () => open(), fail: () => fail() };
  };
  const settle = () => new Promise((done) => setTimeout(done));

  const click = (id: string): void => {
    document.getElementById(id)?.click();
  };
  const clicks = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:click');
  const tags = (h: Harness) => clicks(h).map((message) => message.tag);

  const start = (
    loader: ReturnType<typeof gate>['loader'],
    currentPath?: () => string,
  ) => {
    const h = setup({
      loadClick: loader,
      ...(currentPath && { currentPath }),
    });
    document.body.innerHTML = '<h1 id="h">Hello</h1><p id="p">Text</p>';
    h.probe.handle(EDIT);
    return h;
  };

  it('loads the module when edit-clicks turns on, not before', () => {
    const { loader } = gate();
    const h = setup({ loadClick: loader });
    expect(loader).not.toHaveBeenCalled();
    h.probe.handle(EDIT);
    expect(loader).toHaveBeenCalledOnce();
  });

  it('answers each click once, in order, when the module arrives', async () => {
    const module = gate();
    const h = start(module.loader);
    click('h');
    click('p');
    expect(clicks(h)).toEqual([]);
    module.open();
    await settle();
    expect(tags(h)).toEqual(['H1', 'P']);
    click('h');
    expect(tags(h)).toEqual(['H1', 'P', 'H1']);
    expect(module.loader).toHaveBeenCalledOnce();
  });

  it('answers with the field once the module is there', async () => {
    const module = gate();
    const h = start(module.loader);
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page('<h1 id="h">Hello</h1>');
    h.idle();
    await settle();
    click('h');
    module.open();
    await settle();
    expect(clicks(h)).toMatchObject([{ document: 'blog/a', path: ['title'] }]);
  });

  it('holds a click for the running probe and keeps only the last one', async () => {
    const module = gate();
    const h = start(module.loader);
    let respond = (_: Response): void => {};
    h.fetch.mockReturnValue(
      new Promise((done) => {
        respond = done;
      }),
    );
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page('<h1 id="h"><span id="p">Hello</span></h1>');
    h.idle();
    click('p');
    click('h');
    module.open();
    await settle();
    expect(clicks(h)).toEqual([]);
    respond(probeAnswer());
    await settle();
    expect(clicks(h)).toMatchObject([{ tag: 'H1', path: ['title'] }]);
  });

  it('does not drop a scroll request that comes after the click', async () => {
    const module = gate();
    const h = start(module.loader);
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    click('h');
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'blog/a',
      path: ['title'],
    });
    module.open();
    await settle();
    // Both wait for the probe: the click did not overtake the later request.
    expect(h.sent.map(({ type }) => type)).toEqual([]);
  });

  it('drops a waiting click when edit-clicks turns off, also if it turns on again', async () => {
    const module = gate();
    const h = start(module.loader);
    click('h');
    h.probe.handle(OFF);
    h.probe.handle(EDIT);
    click('p');
    module.open();
    await settle();
    expect(tags(h)).toEqual(['P']);
  });

  it('drops a waiting click whose page is gone', async () => {
    const module = gate();
    let path = '/blog/a';
    const h = start(module.loader, () => path);
    click('h');
    path = '/blog/b';
    module.open();
    await settle();
    expect(clicks(h)).toEqual([]);
  });

  it('answers as not found when the module fails to load, and asks again', async () => {
    const module = gate();
    const h = start(module.loader);
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    click('h');
    click('p');
    module.fail();
    await settle();
    // A probe is due, and the clicks do not wait for it: without the module it cannot make their answers better.
    expect(clicks(h)).toEqual([
      expect.not.objectContaining({ document: expect.anything() }),
      expect.not.objectContaining({ document: expect.anything() }),
    ]);
    expect(tags(h)).toEqual(['H1', 'P']);
    expect(module.loader).toHaveBeenCalledOnce();
    click('h');
    expect(module.loader).toHaveBeenCalledTimes(2);
    module.open();
    await settle();
    // Loaded this time: the click waits for the probe.
    expect(tags(h)).toEqual(['H1', 'P']);
  });
});

describe('a click is looked up once', () => {
  const CAPTION = '<a href="/a.png"><span>Caption</span></a>';
  const answer = () =>
    Response.json({
      ...probePayload(),
      html: '<html><head></head><body><a href="/a.png#xcms1x"><span>Caption xcms2x</span></a></body></html>',
      probe: {
        tokens: {
          xcms1x: { document: 'blog/a', path: ['photo'], kind: 'image' },
          xcms2x: { document: 'blog/a', path: ['caption'], kind: 'string' },
        },
        capped: false,
      },
    });
  const probed = async () => {
    const h = setup();
    h.fetch.mockImplementation(async () => answer());
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page(CAPTION);
    h.idle();
    await new Promise((done) => setTimeout(done));
    return h;
  };
  const click = () => document.querySelector('span')!.click();
  const last = (h: Harness) =>
    h.sent.filter((message) => message.type === 'preview:click').at(-1);

  it('opens no field around the element whose position no longer holds', async () => {
    const h = await probed();
    h.page(CAPTION.replace('Caption', 'Other'));
    click();
    expect(last(h)).toMatchObject({ text: 'Other' });
    expect(last(h)).not.toHaveProperty('document');
  });

  it('says nothing for a held click whose probe brings no new positions', async () => {
    const h = await probed();
    h.fetch.mockImplementation(
      async () => new Response('busy', { status: 503 }),
    );
    // Another page key: a probe is due, and the positions still stand.
    h.probe.rendered('/blog/a', ['blog/a', 'blog/b'], {
      documents: {},
      media: {},
    });
    h.page(CAPTION.replace('Caption', 'Other'));
    click();
    expect(last(h)).toBeUndefined();
    h.idle();
    await new Promise((done) => setTimeout(done));
    expect(last(h)).toMatchObject({ text: 'Other' });
    expect(last(h)).not.toHaveProperty('document');
  });
});

describe('what a click message says besides the field', () => {
  const click = (selector: string) => {
    const h = setup();
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    document.body.innerHTML =
      '<a href="/about#team"><b>About</b></a><p>Plain</p>';
    document.querySelector<HTMLElement>(selector)!.click();
    return h.sent.at(-1);
  };

  it('carries the address of the nearest link as the page wrote it', () => {
    expect(click('b')).toMatchObject({ href: '/about#team' });
  });

  it('carries no address outside a link', () => {
    expect(click('p')).not.toHaveProperty('href');
  });
});

describe('a placeholder', () => {
  it.each([
    ['input', '<input placeholder="Your name">'],
    ['textarea', '<textarea placeholder="Your name"></textarea>'],
  ])('of an %s is found', async (tag, html) => {
    const h = setup();
    h.fetch.mockImplementation(async () =>
      Response.json({
        ...probePayload(),
        html: `<html><head></head><body>${html.replace('name', 'name xcms1x')}</body></html>`,
      }),
    );
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.page(html);
    h.idle();
    await new Promise((done) => setTimeout(done));
    document.querySelector<HTMLElement>(tag)!.click();
    expect(h.sent.at(-1)).toMatchObject({
      document: 'blog/a',
      path: ['title'],
    });
  });
});

describe('startProbe: a field that names a document', () => {
  // An element of happy-dom has no layout box, which the probe reads as hidden.
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const of = (
    document: string,
    path: (string | number)[],
    kind: ProbeToken['kind'] = 'string',
  ): ProbeToken => ({ document, path, kind });

  // Two sections that show product a, a header menu with category c, and a section whose list the page cuts: its third
  // product stands nowhere. The last section has no text of its own.
  const TOKENS: Record<string, ProbeToken> = {
    xcms1x: of('page/home', ['sections', 0, 'title']),
    xcms2x: of('page/home', ['sections', 1, 'title']),
    xcms3x: of('products/a', ['name']),
    xcms4x: of('products/a', ['price']),
    xcms5x: of('products/b', ['name']),
    xcms6x: of('categories/c', ['name']),
    xcms7x: of('products/a', ['photo'], 'image'),
    xcms8x: of('categories/menu', ['name']),
  };
  const page = (mark: (token: string) => string): string => {
    const card = (name: string, label: string, price: string) =>
      `<li><img alt="${mark(name)}${label}" src="/a.png"><h3>${mark(name)}${label}</h3>${price}</li>`;
    const a = card('xcms3x ', 'A', `<b>${mark('xcms4x ')}9</b>`);
    return [
      `<nav><a>${mark('xcms6x ')}Cat</a><a>${mark('xcms8x ')}Menu</a></nav>`,
      `<main><section id="one"><h2>${mark('xcms1x ')}One</h2><ul>${a}${card('xcms5x ', 'B', '')}${a}</ul></section>`,
      `<section id="two"><h2>${mark('xcms2x ')}Two</h2><p>${mark('xcms6x ')}Cat</p><ul>${a}</ul></section>`,
      '<section id="three"></section></main>',
    ].join('');
  };
  const LIVE = page(() => '');
  const PROBED = page((token) => token);

  const select = (selector: string): Element => {
    const element = document.querySelector(selector);
    if (element === null) throw new Error(`no element ${selector}`);
    return element;
  };

  /** `named` is the document that the field at a path names, as the last probe says it. */
  async function probed(
    named: Record<string, (string | number)[]>,
  ): Promise<Harness> {
    outlined.calls.length = 0;
    outlined.texts.length = 0;
    revealed.sink = [];
    const h = setup();
    h.fetch.mockImplementation(async () =>
      answerWith(PROBED, TOKENS, 'page/home', named, 'page/home'),
    );
    document.body.innerHTML = LIVE;
    h.probe.rendered('/', ['page/home'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    return h;
  }

  const editing = (path: (string | number)[], chosen?: string) => ({
    type: 'preview:highlight',
    kind: 'editing',
    document: 'page/home',
    path,
    tag: 'Product: x',
    ...(chosen && { chosen }),
  });

  async function markOf(
    path: (string | number)[],
    chosen: string,
  ): Promise<[Element | undefined, string | undefined]> {
    const h = await probed({ [chosen]: path });
    h.probe.handle(editing(path, chosen));
    await vi.waitFor(() => expect(outlined.calls.length).toBeGreaterThan(0));
    return [outlined.calls.at(-1)?.[0], outlined.texts.at(-1)];
  }

  it.each([
    [
      'the first showing in the section of a list of references',
      ['sections', 0, 'products', 0],
      'products/a',
      '#one li:nth-child(1)',
    ],
    [
      'the showing in its own section, not the first of the page',
      ['sections', 1, 'products', 0],
      'products/a',
      // The list holds nothing but this item.
      '#two ul',
    ],
    [
      'the category in its section, not the one in the header menu',
      ['sections', 1, 'category'],
      'categories/c',
      '#two p',
    ],
  ])('marks %s, with no tag', async (_name, path, chosen, selector) => {
    const [element, tag] = await markOf(path, chosen);
    expect(element).toBe(select(selector));
    expect(tag).toBeUndefined();
  });

  it('does not climb to another section for a document its own section does not show', async () => {
    const [element, tag] = await markOf(
      ['sections', 0, 'category'],
      'categories/c',
    );
    expect(element).toBe(select('#one'));
    expect(tag).toBe('Product: x');
  });

  it('does not climb to a header menu for a document only the menu shows', async () => {
    const [element, tag] = await markOf(
      ['sections', 1, 'category'],
      'categories/menu',
    );
    expect(element).toBe(select('#two'));
    expect(tag).toBe('Product: x');
  });

  it('marks the section, with its tag, for an item the page does not show', async () => {
    const [element, tag] = await markOf(
      ['sections', 1, 'products', 3],
      'products/z',
    );
    expect(element).toBe(select('#two'));
    expect(tag).toBe('Product: x');
  });

  it('takes the only place of the document for a section with no text', async () => {
    const [element] = await markOf(['sections', 2, 'product'], 'products/b');
    expect(element).toBe(select('#one li:nth-child(2)'));
  });

  it('guesses nothing for a section with no text when the page shows the document twice', async () => {
    const [element] = await markOf(['sections', 2, 'product'], 'products/a');
    expect(element).toBeUndefined();
  });

  it.each([
    ['the showing', 'products/a', '#two ul'],
    ['the section, for an item it does not show', 'products/z', '#two'],
  ])('scrolls to %s', async (_name, chosen, selector) => {
    const path = ['sections', 1, 'products', 0];
    const h = await probed({ [chosen]: path });
    h.probe.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'page/home',
      path,
    });
    expect(h.sent.at(-1)).toStrictEqual({
      type: 'preview:scroll-result',
      requestId: 1,
      found: 'yes',
    });
    expect(revealed.sink).toStrictEqual([select(selector)]);
  });

  it.each([
    ['moves the page to a new place out of view', false, 1],
    ['leaves the page for a new place in view', true, 0],
  ])(
    'on a change, keeps the box until the new positions, then %s',
    async (_name, inView, moves) => {
      const path = ['sections', 0, 'product'];
      const h = await probed({ 'products/a': path });
      h.fetch.mockImplementation(async () =>
        answerWith(
          PROBED,
          TOKENS,
          'page/home',
          { 'products/b': path },
          'page/home',
        ),
      );
      h.probe.handle(editing(['sections', 0, 'product'], 'products/a'));
      await vi.waitFor(() => expect(outlined.calls.length).toBe(1));
      revealed.inView = inView;
      outlined.calls.length = 0;
      vi.useFakeTimers();
      // A change by keyboard: the highlight and the request to come back reach the page before the render.
      h.probe.handle(editing(['sections', 0, 'product'], 'products/b'));
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId: 5,
        document: 'page/home',
        path: ['sections', 0, 'product'],
        ifAway: true,
      });
      expect(h.sent.at(-1)).toStrictEqual({
        type: 'preview:scroll-result',
        requestId: 5,
        found: 'yes',
      });
      h.probe.rendered('/', ['page/home'], {
        documents: { 'page/home': { changed: true } },
        media: {},
      });
      await tick();
      expect(outlined.calls).toStrictEqual([]);
      expect(revealed.sink).toStrictEqual([]);
      await vi.advanceTimersByTimeAsync(1100);
      h.idle();
      await tick();
      await vi.waitFor(() => expect(outlined.calls.length).toBeGreaterThan(0));
      const item = select('#one li:nth-child(2)');
      expect(outlined.calls.at(-1)).toStrictEqual([item, 'positions']);
      expect(revealed.sink).toStrictEqual(Array(moves).fill(item));
    },
  );
});

describe('startProbe: a field in no list that names a document', () => {
  // An element of happy-dom has no layout box, which the probe reads as hidden.
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      { width: 10, height: 10 },
    ] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 10,
      height: 10,
    } as DOMRect);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const of = (document: string, path: string[]): ProbeToken => ({
    document,
    path,
    kind: 'string',
  });
  const TOKENS: Record<string, ProbeToken> = {
    xcms1x: of('blog/a', ['title']),
    xcms2x: of('blog/b', ['title']),
    xcms3x: of('authors/ann', ['name']),
    xcms4x: of('authors/ann', ['role']),
    xcms5x: of('authors/bob', ['name']),
  };
  /** A list page: two posts by one author, the author's name and role held by `wrap` alone. */
  const page = (mark: (token: string) => string): string => {
    const card = (post: string, name: string) =>
      `<li><h2>${mark(post)}${name}</h2><astro-island style="display:contents"><h3>${mark('xcms3x ')}Ann</h3><p>${mark('xcms4x ')}Chef</p></astro-island></li>`;
    return `<ul>${card('xcms1x ', 'A')}${card('xcms2x ', 'B')}</ul><footer><b>${mark('xcms5x ')}Bob</b></footer>`;
  };

  async function probed(post: string, author: string): Promise<Harness> {
    outlined.calls.length = 0;
    outlined.texts.length = 0;
    revealed.sink = [];
    const h = setup();
    h.fetch.mockImplementation(async () =>
      answerWith(
        page((token) => token),
        TOKENS,
        post,
        { [author]: ['author'] },
      ),
    );
    document.body.innerHTML = page(() => '');
    // The island's wrapper has no box of its own. Defined on the element: a spy would take over the prototype's.
    for (const island of document.querySelectorAll('astro-island'))
      Object.defineProperty(island, 'getClientRects', { value: () => [] });
    h.probe.rendered('/', ['blog/a', 'blog/b'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    return h;
  }

  const editing = (document: string, chosen: string) => ({
    type: 'preview:highlight',
    kind: 'editing',
    document,
    path: ['author'],
    chosen,
  });

  it.each([
    ['blog/a', 1],
    ['blog/b', 2],
  ])('marks the author of %s in its own card', async (post, card) => {
    const h = await probed(post, 'authors/ann');
    h.probe.handle(editing(post, 'authors/ann'));
    await vi.waitFor(() => expect(outlined.calls.length).toBeGreaterThan(0));
    expect(outlined.calls.at(-1)?.[0]).toBe(
      document.querySelector(`li:nth-child(${card}) astro-island`),
    );
  });

  it('follows a change to what stands for a holder with no box', async () => {
    const h = await probed('blog/b', 'authors/bob');
    h.fetch.mockImplementation(async () =>
      answerWith(
        page((token) => token),
        TOKENS,
        'blog/b',
        { 'authors/ann': ['author'] },
      ),
    );
    h.probe.handle(editing('blog/b', 'authors/bob'));
    await vi.waitFor(() => expect(outlined.calls.length).toBe(1));
    vi.useFakeTimers();
    h.probe.handle(editing('blog/b', 'authors/ann'));
    h.probe.rendered('/', ['blog/a', 'blog/b'], {
      documents: { 'blog/b': { changed: true } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1100);
    h.idle();
    await tick();
    await vi.waitFor(() => expect(revealed.sink).toHaveLength(1));
    const box = document.querySelector('li:nth-child(2)');
    expect(revealed.sink).toStrictEqual([box]);
    expect(revealed.checked.at(-1)).toBe(box);
  });
});

describe('startProbe: a click that the page map answers', () => {
  const ROWS = (token: (name: string) => string) =>
    [
      `<main><h1>${token('xcms1x')}Hello</h1><ul>`,
      `<li id="one"><b>${token('xcms2x')}First</b><i>${token('xcms3x')}Small</i><u>New</u></li>`,
      `<li id="two" data-cms="blog/a#rows[1]"><b>${token('xcms4x')}Second</b><i>${token('xcms5x')}Large</i></li>`,
      '</ul><p id="none" data-cms="none"><b>5</b></p>',
      '<p id="made-up" data-cms="blog/zz"><b>Words</b></p>',
      `<h2 data-cms="blog/a#rows[9].title">${token('xcms6x')}More</h2></main>`,
    ].join('');
  const TOKENS = {
    xcms1x: titleToken(['title']),
    xcms2x: titleToken(['rows', 0, 'title']),
    xcms3x: titleToken(['rows', 0, 'text']),
    xcms4x: titleToken(['rows', 1, 'title']),
    xcms5x: titleToken(['rows', 1, 'text']),
    xcms6x: titleToken(['more']),
  };

  async function mapped(): Promise<Harness> {
    outlined.ask = undefined;
    const h = setup();
    h.fetch.mockResolvedValue(
      answerWith(
        ROWS((token) => `${token} `),
        TOKENS,
        'blog/a',
      ),
    );
    document.body.innerHTML = ROWS(() => '');
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    h.sent.length = 0;
    return h;
  }
  const said = (message: object) => {
    const { document, path, target, mark } = message as Record<string, unknown>;
    return { document, path, target, mark };
  };

  it.each([
    ['the space of a row', '#one', ['rows', 0], 'other', undefined],
    [
      'a text of a row that no field is',
      '#one u',
      ['rows', 0],
      'text',
      undefined,
    ],
    [
      'a field in a marked row',
      '#two b',
      ['rows', 1, 'title'],
      'text',
      undefined,
    ],
    [
      'the space of a marked row',
      '#two',
      ['rows', 1],
      'other',
      'blog/a#rows[1]',
    ],
  ])('is for %s', async (_, where, path, target, mark) => {
    const h = await mapped();
    document.querySelector<HTMLElement>(where)?.click();
    expect(h.sent.map(said)).toEqual([
      { document: 'blog/a', path, target, mark },
    ]);
  });

  it('names nothing in what the site works out, and gives the mark', async () => {
    const h = await mapped();
    document.querySelector<HTMLElement>('#none b')?.click();
    expect(h.sent.map(said)).toEqual([{ target: 'text', mark: 'none' }]);
  });

  it('gives a mark that names no document, for the editor to look for the text', async () => {
    const h = await mapped();
    document.querySelector<HTMLElement>('#made-up b')?.click();
    expect(h.sent.map(said)).toEqual([
      { document: 'blog/zz', path: [], target: 'text', mark: 'blog/zz' },
    ]);
  });

  it('gives the field that a mark hides beside the mark, which can name nothing real', async () => {
    const h = await mapped();
    document.querySelector<HTMLElement>('h2')?.click();
    expect(h.sent.map(said)).toEqual([
      {
        document: 'blog/a',
        path: ['more'],
        target: 'text',
        mark: 'blog/a#rows[9].title',
      },
    ]);
  });

  it('reads a mark that a script changed since the last click', async () => {
    const h = await mapped();
    const mark = 'blog/a#rows[1]';
    const row = document.querySelector<HTMLElement>('#one b')!;
    const label = document.querySelector<HTMLElement>('#one u')!;
    row.click();
    label.click();
    row.setAttribute('data-cms', mark);
    label.setAttribute('data-cms', mark);
    // The observer hears of it before the click.
    await Promise.resolve();
    row.click();
    // Nothing else is on this element: only the mark can say that it is not of the row around it.
    label.click();
    const title = ['rows', 0, 'title'];
    expect(h.sent.map(said)).toEqual([
      { document: 'blog/a', path: title, target: 'text' },
      { document: 'blog/a', path: ['rows', 0], target: 'text' },
      { document: 'blog/a', path: title, target: 'text', mark },
      { document: 'blog/a', path: ['rows', 1], target: 'text', mark },
    ]);
  });

  it('asks for the name of a part, and for none in what the site works out', async () => {
    const h = await mapped();
    const row = document.querySelector('#one')!;
    row.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }),
    );
    await vi.waitFor(() => expect(outlined.ask).toBeDefined());
    expect(outlined.ask?.(row, 1, 1)).toEqual({
      at: row,
      document: 'blog/a',
      path: ['rows', 0],
    });
    expect(h.sent.map(said)).toEqual([
      { document: 'blog/a', path: ['rows', 0], target: 'other' },
    ]);
    expect(
      outlined.ask?.(document.querySelector('#none')!, 1, 1),
    ).toBeUndefined();
  });
});

describe('startProbe: the hover', () => {
  const mouse = (
    target: Element | string = 'h1',
    pointerType = 'mouse',
    point = { clientX: 5, clientY: 6 },
  ): void => {
    (typeof target === 'string'
      ? document.querySelector(target)!
      : target
    ).dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerType,
        ...point,
      }),
    );
  };

  /** A page with Edit on whose probe has found the title in its h1 and nothing in its aside. */
  async function hovering(
    loadOutline?: Parameters<typeof startProbe>[0]['loadOutline'],
  ): Promise<Harness> {
    outlined.points.length = 0;
    outlined.heard.length = 0;
    outlined.ask = undefined;
    const h = setup(loadOutline ? { loadOutline } : {});
    h.fetch.mockResolvedValue(
      answerWith('<h1>xcms1x Hello</h1><aside>More</aside>', {
        xcms1x: titleToken(['title']),
      }),
    );
    document.body.innerHTML = '<h1>Hello</h1><aside>More</aside>';
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.probe.rendered('/blog/a', ['blog/a'], { documents: {}, media: {} });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    h.sent.length = 0;
    return h;
  }

  it('loads the module that draws at the first mouse movement in Edit, not when Edit turns on', async () => {
    const loadOutline = vi.fn(() => import('./outline.ts'));
    await hovering(loadOutline);
    expect(loadOutline).not.toHaveBeenCalled();
    mouse();
    await vi.waitFor(() => expect(outlined.points).toHaveLength(1));
    expect(loadOutline).toHaveBeenCalledTimes(1);
    mouse();
    expect(outlined.points).toHaveLength(2);
    expect(loadOutline).toHaveBeenCalledTimes(1);
  });

  it.each(['touch', 'pen', ''])(
    'loads nothing for a pointer of type "%s"',
    async (type) => {
      const loadOutline = vi.fn(() => import('./outline.ts'));
      await hovering(loadOutline);
      mouse('h1', type);
      expect(loadOutline).not.toHaveBeenCalled();
    },
  );

  it('takes no movement in Browse', async () => {
    const loadOutline = vi.fn(() => import('./outline.ts'));
    const h = await hovering(loadOutline);
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    mouse();
    expect(loadOutline).not.toHaveBeenCalled();
    expect(outlined.points).toEqual([]);
  });

  it('asks the editor for the field whose position is known, and says where it is', async () => {
    const h = await hovering();
    mouse();
    await vi.waitFor(() => expect(outlined.ask).toBeDefined());
    const title = document.querySelector('h1')!;
    expect(outlined.ask?.(title, 5, 6)).toEqual({
      at: title,
      document: 'blog/a',
      path: ['title'],
    });
    expect(h.sent).toEqual([
      {
        type: 'preview:hover',
        text: 'Hello',
        tag: 'H1',
        x: 5,
        y: 6,
        target: 'text',
        document: 'blog/a',
        path: ['title'],
      },
    ]);
  });

  it('asks nothing where no position is known, so a click there would search its text', async () => {
    const h = await hovering();
    mouse('aside');
    await vi.waitFor(() => expect(outlined.ask).toBeDefined());
    expect(
      outlined.ask?.(document.querySelector('aside')!, 5, 6),
    ).toBeUndefined();
    expect(h.sent).toEqual([]);
  });

  it('asks nothing once Edit is off', async () => {
    const h = await hovering();
    mouse();
    await vi.waitFor(() => expect(outlined.ask).toBeDefined());
    h.probe.handle({ type: 'preview:edit-clicks', on: false });
    expect(outlined.ask?.(document.querySelector('h1')!, 5, 6)).toBeUndefined();
    expect(h.sent).toEqual([]);
  });

  it('gives the module that draws each message of the editor', async () => {
    const h = await hovering();
    mouse();
    await vi.waitFor(() => expect(outlined.points).toHaveLength(1));
    const answer = {
      type: 'preview:hover-name',
      document: 'blog/a',
      path: ['title'],
      name: 'Title',
    };
    h.probe.handle(answer);
    expect(outlined.heard).toEqual([answer]);
  });
});

describe('startProbe: pictures of data files', () => {
  const DATA = 'data:src/data/place.json';
  const fields = [{ document: DATA, path: ['emblem'], value: '/a.svg' }];

  const answer = (pictures: unknown) => () =>
    Response.json({
      ...probePayload(),
      probe: { tokens: {}, capped: false, pictures },
    });

  /** A page with the picture, probed once with edit-clicks on. */
  const probed = async (pictures: unknown): Promise<Harness> => {
    const h = setup();
    h.fetch.mockResolvedValue(answer(pictures)());
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    h.page('<img id="a" src="/docs/a.svg">');
    h.probe.rendered('/blog/a', [DATA], {
      documents: { [DATA]: { emblem: '/a.svg' } },
      media: {},
    });
    h.idle();
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
    return h;
  };

  const clickPicture = (h: Harness): PageMessage | undefined => {
    document
      .getElementById('a')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return h.sent.findLast((message) => message.type === 'preview:click');
  };

  it('answers a click on a picture with the field whose path it has', async () => {
    const h = await probed({ base: '/docs', fields });
    expect(clickPicture(h)).toMatchObject({
      document: DATA,
      path: ['emblem'],
    });
  });

  it('asks nothing of the paths once a change of structure lost the positions', async () => {
    vi.useFakeTimers();
    const h = await probed({ base: '/docs', fields });
    h.fetch.mockResolvedValue(new Response('busy', { status: 503 }));
    h.probe.rendered('/blog/a', [DATA], {
      documents: { [DATA]: { emblem: '/b.svg' } },
      media: {},
    });
    await vi.advanceTimersByTimeAsync(1000);
    h.idle();
    await vi.advanceTimersByTimeAsync(0);
    expect(clickPicture(h)).not.toHaveProperty('path');
    vi.useRealTimers();
  });

  it('refuses an answer whose paths are malformed', async () => {
    const h = await probed({ fields: [{ document: DATA }] });
    expect(h.sent).toContainEqual(
      expect.objectContaining({ type: 'preview:shown', complete: false }),
    );
  });
});

describe('startProbe: embedded frames', () => {
  const PAGE =
    '<p id="behind">Hidden words</p><iframe id="frame">No frames here</iframe>' +
    '<object id="object"><b id="fallback">No plugin here</b></object><embed id="plugin">' +
    '<button id="over">Larger</button>';
  const at = (id: string) => document.getElementById(id) as HTMLElement;
  /** Whether the frames were without the pointer at each question of what is on top. */
  let asked: boolean[] = [];

  afterEach(() => {
    document.adoptedStyleSheets = [];
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  const framesGiveUp = (): boolean =>
    document.adoptedStyleSheets[1]?.disabled !== true;

  /** The page in Edit, with every frame in the box from 10,20 to 110,80, and `top` on top of a point. */
  async function framed(top: () => Element | null): Promise<Harness> {
    const h = setup();
    document.body.innerHTML = PAGE;
    for (const frame of document.querySelectorAll('iframe, object, embed'))
      frame.getBoundingClientRect = () => new DOMRect(10, 20, 100, 60);
    asked = [];
    document.elementFromPoint = () => {
      asked.push(framesGiveUp());
      return top();
    };
    h.probe.handle({ type: 'preview:edit-clicks', on: true });
    // The click module is loaded by then.
    await Promise.resolve();
    return h;
  }

  const click = (clientX: number, clientY: number, detail = 1): void => {
    at('behind').dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX, clientY, detail }),
    );
  };

  it.each([
    ['frame', 'IFRAME'],
    ['object', 'OBJECT'],
    ['plugin', 'EMBED'],
    ['fallback', 'OBJECT'],
  ])(
    'aims a click at the frame on top, as a picture with no text: %s',
    async (id, tag) => {
      const h = await framed(() => at(id));
      click(50, 50);
      expect(h.sent).toEqual([
        { type: 'preview:click', text: '', tag, x: 50, y: 50, target: 'image' },
      ]);
      expect(asked).toEqual([false]);
      expect(framesGiveUp()).toBe(true);
    },
  );

  it.each([
    [10, 20],
    [110, 80],
  ])('asks on the edge of a frame box, at %i,%i', async (x, y) => {
    const h = await framed(() => at('frame'));
    click(x, y);
    expect(h.sent).toEqual([expect.objectContaining({ tag: 'IFRAME' })]);
  });

  it.each([
    [9, 50],
    [111, 50],
    [50, 19],
    [50, 81],
  ])('asks nothing outside every frame box, at %i,%i', async (x, y) => {
    const h = await framed(() => at('frame'));
    click(x, y);
    expect(asked).toEqual([]);
    expect(h.sent).toEqual([expect.objectContaining({ tag: 'P' })]);
  });

  it('asks nothing for a click made with the keyboard, which has no point', async () => {
    const h = await framed(() => at('frame'));
    click(50, 50, 0);
    expect(asked).toEqual([]);
    expect(h.sent).toEqual([expect.objectContaining({ tag: 'P' })]);
  });

  it.each([['over'], [undefined]])(
    'keeps the clicked element where no frame is on top: %s',
    async (id) => {
      const h = await framed(() => (id ? at(id) : null));
      click(50, 50);
      expect(h.sent).toEqual([
        expect.objectContaining({ tag: 'P', text: 'Hidden words' }),
      ]);
    },
  );

  it('reads no caret for a click in a frame', async () => {
    const caret = vi.fn(() => null);
    document.caretPositionFromPoint = caret;
    await framed(() => at('frame'));
    click(50, 50);
    expect(caret).not.toHaveBeenCalled();
    click(200, 50);
    expect(caret).toHaveBeenCalledWith(200, 50);
    delete (document as { caretPositionFromPoint?: unknown })
      .caretPositionFromPoint;
  });
});

describe('startProbe: the cms:reveal event', () => {
  interface Said {
    document?: string;
    path: string;
    element?: Element;
  }

  let stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
  });

  /** A probe of a page with the title, its positions answered, and what a listener of the site hears. With `wait` the
   *  listener asks for that promise. */
  async function revealing(wait?: () => Promise<unknown>) {
    const said: Said[] = [];
    const listener = (event: Event) => {
      const { waitUntil, ...detail } = (
        event as CustomEvent<Said & { waitUntil: (p: unknown) => void }>
      ).detail;
      said.push(detail);
      if (wait) waitUntil(wait());
    };
    document.addEventListener('cms:reveal', listener);
    stops.push(() => document.removeEventListener('cms:reveal', listener));
    const h = setup();
    harness = h;
    document.body.innerHTML = '<h1>Hello</h1>';
    h.fetch.mockResolvedValue(probeAnswer());
    h.probe.rendered('/blog/a', ['blog/a'], {
      documents: { 'blog/a': {} },
      media: {},
    });
    h.idle();
    await vi.waitFor(() =>
      expect(h.sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    const results = () =>
      h.sent.filter((m) => m.type === 'preview:scroll-result');
    const edit = (on: boolean) =>
      h.probe.handle({ type: 'preview:edit-clicks', on });
    const mark = (path: string[] = ['title']) =>
      h.probe.handle({
        type: 'preview:highlight',
        kind: 'editing',
        document: 'blog/a',
        path,
      });
    const ask = (requestId: number, ifAway?: true) =>
      h.probe.handle({
        type: 'preview:scroll-to',
        requestId,
        document: 'blog/a',
        path: ['title'],
        ...(ifAway && { ifAway }),
      });
    return { h, said, results, edit, mark, ask };
  }

  const title = () => ({
    document: 'blog/a',
    path: 'title',
    element: document.querySelector('h1'),
  });

  it('says the marked field with the element that shows it, and a field with no element without one', async () => {
    const { said, edit, mark } = await revealing();
    edit(true);
    mark();
    mark(['empty', 'title']);
    expect(said).toEqual([
      title(),
      { document: 'blog/a', path: 'empty.title' },
    ]);
  });

  it('says nothing in Browse, then the marked field in Edit, and no field as Browse comes back', async () => {
    const { said, results, edit, mark, ask } = await revealing();
    mark();
    ask(1);
    expect(said).toEqual([]);
    expect(results()).toHaveLength(1);
    edit(true);
    edit(false);
    expect(said).toEqual([title(), { path: '' }]);
  });

  it('holds the answer for the site, and answers a request that only comes back to the field at once', async () => {
    let done: () => void = () => undefined;
    const { said, results, edit, ask } = await revealing(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    edit(true);
    ask(1, true);
    expect(said).toEqual([]);
    expect(results()).toHaveLength(1);
    ask(2);
    expect(said).toEqual([title()]);
    expect(results()).toHaveLength(1);
    done();
    await vi.waitFor(() =>
      expect(results()[1]).toMatchObject({ requestId: 2 }),
    );
  });

  it('drops the wait at a click in the page', async () => {
    let done: () => void = () => undefined;
    const { results, edit, ask } = await revealing(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    edit(true);
    ask(1);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    done();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(results()).toEqual([]);
  });

  it('says the marked field again after a patch, only in Edit and only with a field marked', async () => {
    const { h, said, edit, mark } = await revealing();
    const patched = () => document.dispatchEvent(new Event('cms:updated'));
    patched();
    mark();
    patched();
    edit(true);
    expect(said).toEqual([title()]);
    patched();
    expect(said).toEqual([title(), title()]);
    // Another page: nothing is marked there, and nothing is said of it.
    h.probe.reset();
    patched();
    expect(said).toEqual([title(), title()]);
  });
});
