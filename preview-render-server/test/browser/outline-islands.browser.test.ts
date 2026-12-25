// A framework wraps each of its islands in an element with `display: contents`, which has no box: the outline, the tint of
// a moved item and a scroll go to what stands in for it, and the page is never scrolled to the top of the screen for it.
import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from '../../src/client/probe.ts';

const STYLE = `
  body { margin: 0; }
  astro-island { display: contents; }
  .space { height: 200vh; }
  section { margin: 0 40px; }
  li, h2, p { height: 40px; }
`;

const field = (path: (string | number)[]): ProbeToken => ({
  document: 'x/y',
  path,
  kind: 'string',
});
const TOKENS: Record<string, ProbeToken> = {
  xcms1x: field(['items', 0, 'name']),
  xcms2x: field(['items', 1, 'name']),
  xcms3x: field(['pairs', 0, 'title']),
  xcms4x: field(['pairs', 0, 'text']),
  xcms5x: field(['pairs', 1, 'title']),
  xcms6x: field(['pairs', 1, 'text']),
  xcms7x: field(['bare']),
};

/** A list of one island per item, then a list whose islands hold two elements each, then an island of bare text. */
const body = (
  token: (n: number) => string,
): string => `<div class="space"></div>
<section id="list"><ul>
<astro-island><template></template><li id="a">${token(1)}One</li></astro-island>
<astro-island><template></template><li id="b">${token(2)}Two</li></astro-island>
</ul></section>
<section id="pairs"><div>
<astro-island><h2>${token(3)}First</h2><p>${token(4)}About it</p></astro-island>
<astro-island><h2>${token(5)}Second</h2><p>${token(6)}About that</p></astro-island>
</div></section>
<section id="words"><astro-island>${token(7)}Bare words</astro-island></section>
<div class="space"></div>`;

const LIVE = body(() => '');
const html = (inner: string) =>
  `<!DOCTYPE html><html><head><title>p</title></head><body>${inner}</body></html>`;

const realFetch = window.fetch;
let style: HTMLStyleElement | undefined;
let probe: ProbeBridge | undefined;
afterEach(() => {
  probe?.reset();
  probe = undefined;
  window.fetch = realFetch;
  window.scrollTo(0, 0);
  style?.remove();
  document.body.innerHTML = '';
  document.querySelector('avc-outline')?.remove();
  document.querySelector('avc-moved')?.remove();
});

async function started() {
  style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  document.body.innerHTML = LIVE;
  const sent: PageMessage[] = [];
  window.fetch = async () =>
    Response.json({
      html: html(body((n) => `xcms${n}x `)),
      head: { meta: [] },
      documents: ['x/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      probe: { tokens: TOKENS, capped: false },
    });
  const bridge = startProbe({
    win: window,
    send: (message) => sent.push(message),
    currentPath: () => '/p',
    frame: 'f',
    loadOutline: () => import('../../src/client/outline.ts'),
    loadClick: () => import('../../src/client/click.ts'),
  });
  probe = bridge;
  const render = (draftId: number): void =>
    bridge.rendered(
      '/p',
      ['x/y'],
      { documents: { 'x/y': {} }, media: {}, draftId },
      html(LIVE),
    );
  render(1);
  await vi.waitFor(() =>
    expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
  );
  return { bridge, render, sent };
}

const select = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no element ${selector}`);
  return element;
};

const edges = (selector: string, gap = 0) => {
  const { left, top, right, bottom } = select(selector).getBoundingClientRect();
  return [left - gap, top - gap, right + gap, bottom + gap].map(Math.round);
};

const inBand = (selector: string): void => {
  const { top } = select(selector).getBoundingClientRect();
  expect(top).toBeGreaterThanOrEqual(0.1 * window.innerHeight);
  expect(top).toBeLessThanOrEqual(0.75 * window.innerHeight);
};

const moved = (list: string) => ({
  type: 'preview:highlight' as const,
  kind: 'moved' as const,
  document: 'x/y',
  path: [list, 1],
  from: [list, 0],
  draftId: 2,
});

describe('an element with no box of its own', () => {
  it('has the tint of a moved item on the one element inside it, which is brought into view', async () => {
    const { bridge, render } = await started();
    bridge.handle(moved('items'));
    render(2);
    await vi.waitFor(() => {
      inBand('#b');
      expect(edges('avc-moved')).toStrictEqual(edges('#b'));
    });
  });

  it('gives no tint and moves nothing when it holds two elements', async () => {
    const { bridge, render } = await started();
    window.scrollTo(0, 100);
    bridge.handle(moved('pairs'));
    render(2);
    // The outline is loaded by the move: once it draws, the tint has had its turn.
    bridge.handle({
      type: 'preview:highlight',
      kind: 'editing',
      document: 'x/y',
      path: ['pairs', 1],
    });
    await vi.waitFor(() =>
      expect(edges('avc-outline')).toStrictEqual(edges('#pairs', 6)),
    );
    expect(document.querySelector('avc-moved')?.getClientRects()).toHaveLength(
      0,
    );
    expect(window.scrollY).toBe(100);
  });

  it('brings what holds it into view for a scroll to its bare text', async () => {
    const { bridge, sent } = await started();
    window.scrollTo(0, 300);
    bridge.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: 'x/y',
      path: ['bare'],
      relative: false,
    });
    await vi.waitFor(() =>
      expect(sent.some((m) => m.type === 'preview:scroll-result')).toBe(true),
    );
    await vi.waitFor(() => inBand('#words'));
  });
});
