// @vitest-environment happy-dom
// What a script of the page changes between two renders, with the outline that is really drawn: it writes in the page too.
import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPageMap } from './page-map.ts';
import { type ProbeBridge, startProbe } from './probe.ts';

vi.mock('./page-map.ts', { spy: true });

const TOKENS: Record<string, ProbeToken> = {
  xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
  xcms2x: { document: 'blog/a', path: ['answer'], kind: 'string' },
};
const body = (title: string, answer: string) =>
  `<h1>${title}</h1><section><button>Open</button><div id="panel" hidden><p>${answer}</p></div></section><i>0</i>`;
const page = (markup: string) => `<html><body>${markup}</body></html>`;

const select = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no element ${selector}`);
  return element;
};
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let probe: ProbeBridge | undefined;
beforeEach(() => {
  window.requestIdleCallback = (call) =>
    window.setTimeout(call) as unknown as number;
  // An element of happy-dom has no layout box, which the probe reads as hidden.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    { width: 10, height: 10 },
  ] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 20,
    top: 40,
    right: 30,
    bottom: 50,
    width: 10,
    height: 10,
  } as DOMRect);
});
afterEach(() => {
  probe?.reset();
  probe = undefined;
  document.querySelector('avc-outline')?.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** A page with an answer in a closed panel, whose field is the one being edited. No scroll is ever asked. */
async function editing(): Promise<ProbeBridge> {
  const sent: PageMessage[] = [];
  window.fetch = async () =>
    Response.json({
      html: page(body('xcms1x Question', 'xcms2x Answer')),
      head: { meta: [] },
      documents: ['blog/a'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      probe: { tokens: TOKENS, capped: false },
    });
  document.body.innerHTML = body('Question', 'Answer');
  const started = startProbe({
    win: window as Window & typeof globalThis,
    send: (message) => sent.push(message),
    currentPath: () => '/blog/a',
    frame: 'f',
    loadOutline: () => import('./outline.ts'),
    loadClick: () => import('./click.ts'),
  });
  probe = started;
  started.rendered(
    '/blog/a',
    ['blog/a'],
    { documents: { 'blog/a': { answer: 'Answer' } }, media: {} },
    page(body('Question', 'Answer')),
  );
  await vi.waitFor(() =>
    expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
  );
  mark(started, 'Answer');
  await vi.waitFor(() => expect(tag()).toBe('Answer: Answer · hidden'));
  return started;
}

const mark = (bridge: ProbeBridge, value: string): void =>
  bridge.handle({
    type: 'preview:highlight',
    kind: 'editing',
    document: 'blog/a',
    path: ['answer'],
    tag: `Answer: ${value}`,
    hidden: 'hidden',
  });

/** The words on the box that shows: undefined for none. */
const tag = (): string | undefined => {
  const element = document.querySelector<HTMLElement>('avc-outline avc-tag');
  return element?.style.display === 'block'
    ? (element.textContent ?? undefined)
    : undefined;
};
const isBroken = (): boolean =>
  select('avc-outline').style.outline.includes('dashed');

/** Waits until the box says that the answer shows, or that it does not. */
const shows = (open: boolean) =>
  vi.waitFor(
    () => {
      expect(isBroken()).toBe(!open);
      expect(tag()?.endsWith('· hidden') ?? false).toBe(!open);
    },
    { timeout: 1000 },
  );
const setOpen = (open: boolean): void => {
  select('#panel').hidden = !open;
};

describe('the outline of a field in a panel that a script opens', () => {
  it('follows the panel each time it opens and closes', async () => {
    await editing();
    for (const open of [true, false, true]) {
      setOpen(open);
      await shows(open);
    }
  });

  it('follows it after typing in the hidden field', async () => {
    const bridge = await editing();
    select('#panel p').textContent = 'Answered';
    bridge.rendered(
      '/blog/a',
      ['blog/a'],
      { documents: { 'blog/a': { answer: 'Answered' } }, media: {} },
      page(body('Question', 'Answered')),
    );
    mark(bridge, 'Answered');
    await vi.waitFor(() => expect(tag()).toBe('Answer: Answered · hidden'));
    await tick(300);
    setOpen(true);
    await shows(true);
  });

  it('follows it when the script changes a text and an element with it', async () => {
    await editing();
    for (const open of [true, false, true]) {
      select('button').innerHTML = open ? '<b>Close</b>' : 'Open';
      setOpen(open);
      await shows(open);
    }
  });

  it('follows one that has moved slowly, once it has stopped', async () => {
    await editing();
    const panel = select('#panel');
    const rects = panel.getClientRects();
    panel.getClientRects = () => [] as unknown as DOMRectList;
    setOpen(true);
    await tick(300);
    // Its styles change nothing in the page as they run, and tell when they end.
    panel.getClientRects = () => rects;
    await tick(300);
    expect(isBroken()).toBe(true);
    panel.dispatchEvent(new Event('transitionend', { bubbles: true }));
    await shows(true);
  });

  it('looks at the page again a few times a second, however often its text changes', async () => {
    await editing();
    await tick(300);
    const builds = vi.mocked(buildPageMap);
    builds.mockClear();
    const text = select('i');
    for (let count = 1; count <= 50; count += 1) {
      text.textContent = String(count);
      await tick(10);
    }
    expect(builds.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(builds.mock.calls.length).toBeLessThanOrEqual(5);
    setOpen(true);
    await shows(true);
  });

  it.each([
    [
      'style',
      (element: HTMLElement, value: string) => {
        element.style.transform = `translateX(${value}px)`;
      },
      (panel: HTMLElement, open: boolean) => {
        panel.style.display = open ? 'block' : 'none';
      },
    ],
    [
      'class',
      (element: HTMLElement, value: string) => {
        element.className = `step-${value}`;
      },
      (panel: HTMLElement, open: boolean) => {
        panel.className = open ? 'open' : 'closed';
      },
    ],
  ])(
    'keeps the map while a script animates a %s, and still follows a panel that one opens and closes',
    async (_, animate, set) => {
      document.head.innerHTML = '<style>.closed { display: none }</style>';
      const bridge = await editing();
      setOpen(true);
      await shows(true);
      await tick(300);
      const builds = vi.mocked(buildPageMap);
      builds.mockClear();
      for (const open of [false, true, false]) {
        set(select('#panel'), open);
        for (let count = 1; count <= 25; count += 1) {
          animate(select('i'), String(count));
          await tick(10);
        }
        await shows(open);
      }
      // Asked before the observer hears of the last change.
      animate(select('i'), '99');
      mark(bridge, 'Other');
      expect(builds).not.toHaveBeenCalled();

      // A text that changes with it is another matter.
      animate(select('i'), '100');
      select('i').textContent = '1';
      animate(select('i'), '101');
      await vi.waitFor(() => expect(builds).toHaveBeenCalledTimes(1));
      document.head.innerHTML = '';
    },
  );

  it('does not build the map again for what the outline writes', async () => {
    const bridge = await editing();
    await tick(300);
    const builds = vi.mocked(buildPageMap);
    builds.mockClear();
    mark(bridge, 'Other');
    await vi.waitFor(() => expect(tag()).toBe('Answer: Other · hidden'));
    await tick(300);
    mark(bridge, 'Another');
    await vi.waitFor(() => expect(tag()).toBe('Answer: Another · hidden'));
    expect(builds).not.toHaveBeenCalled();
  });
});
