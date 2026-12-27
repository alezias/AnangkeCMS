// Real-browser hidden-element cases for scroll-to: a stylesheet display:none, a
// media query hiding the element, the hidden attribute, a closed details
// element's content, and a visible control. Each drives the probe bridge's
// scroll-to and asserts the found answer and the element the page really landed.
import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from '../../src/client/probe.ts';

const STYLE = `
  .hidden-by-class { display: none; }
  @media (max-width: 100000px) { .hidden-by-media { display: none; } }
  /* More than a view between the targets, so only one can be in the view. */
  body > * { display: block; margin: 150vh 0; }
  #p-details { min-height: 200px; }
`;

const TOKENS: Record<string, ProbeToken> = {
  xcms1x: { document: 'x/y', path: ['byClass'], kind: 'string' },
  xcms2x: { document: 'x/y', path: ['byMedia'], kind: 'string' },
  xcms3x: { document: 'x/y', path: ['byAttr'], kind: 'string' },
  xcms4x: { document: 'x/y', path: ['inDetails'], kind: 'string' },
  xcms5x: { document: 'x/y', path: ['visible'], kind: 'string' },
};

const LIVE_BODY = `
  <div id="p-class" style="min-height:20px"><div id="by-class" class="hidden-by-class">class text</div></div>
  <div id="p-media" style="min-height:20px"><div id="by-media" class="hidden-by-media">media text</div></div>
  <div id="p-attr" style="min-height:20px"><div id="by-attr" hidden>attr text</div></div>
  <div id="p-details"><details><summary>summary</summary><span id="in-details">details text</span></details></div>
  <button id="visible">visible control</button>
`;

const PROBE_BODY = `
  <div id="p-class"><div id="by-class" class="hidden-by-class">xcms1x class text</div></div>
  <div id="p-media"><div id="by-media" class="hidden-by-media">xcms2x media text</div></div>
  <div id="p-attr"><div id="by-attr" hidden>xcms3x attr text</div></div>
  <div id="p-details"><details><summary>summary</summary><span id="in-details">xcms4x details text</span></details></div>
  <button id="visible">xcms5x visible control</button>
`;

const PROBE_HTML = `<!DOCTYPE html><html><head><title>p</title></head><body>${PROBE_BODY}</body></html>`;

let style: HTMLStyleElement | undefined;
afterEach(() => {
  style?.remove();
  style = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** Drives one probe over the live DOM and returns the bridge and the messages it sent. */
async function started() {
  style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  document.body.innerHTML = LIVE_BODY;

  const sent: PageMessage[] = [];
  const idle: Array<() => void> = [];
  const fetchMock = vi.fn(async () =>
    Response.json({
      html: PROBE_HTML,
      head: { meta: [] },
      documents: ['x/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      probe: { tokens: TOKENS, capped: false },
    }),
  );
  const win = {
    document,
    DOMParser: window.DOMParser,
    fetch: fetchMock,
    MutationObserver: window.MutationObserver,
    addEventListener: window.addEventListener.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: window.matchMedia.bind(window),
    innerHeight: window.innerHeight,
    innerWidth: window.innerWidth,
    requestIdleCallback: (cb: () => void) => {
      idle.push(cb);
      return idle.length;
    },
  } as unknown as Window & typeof globalThis;
  const probe = startProbe({
    win,
    send: (message) => sent.push(message),
    currentPath: () => '/p',
    frame: 'f',
    loadOutline: () => import('../../src/client/outline.ts'),
    loadClick: () => import('../../src/client/click.ts'),
  });
  probe.rendered('/p', ['x/y'], { documents: { 'x/y': {} }, media: {} });
  idle.shift()?.();
  await vi.waitFor(() =>
    expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
  );
  return { probe, sent };
}

/** Sends one scroll-to and returns its answer. */
function scrollTo(probe: ProbeBridge, sent: PageMessage[], path: string[]) {
  const requestId =
    sent.filter((m) => m.type === 'preview:scroll-result').length + 1;
  probe.handle({
    type: 'preview:scroll-to',
    requestId,
    document: 'x/y',
    path,
  });
  return sent.find(
    (m) => m.type === 'preview:scroll-result' && m.requestId === requestId,
  );
}

/** How far the centre of an element is from the centre of the landing band, 45 % of the view. */
function offBandCentre(selector: string): number {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  if (!box) throw new Error(`no element ${selector}`);
  return Math.abs(box.top + box.height / 2 - window.innerHeight * 0.45);
}

describe('scroll-to of hidden elements in a real browser', () => {
  it.each([
    // Another width of the page may show what a style hides, and never what is closed.
    [
      'a stylesheet class display:none',
      ['byClass'],
      { found: 'hidden', size: true },
      '#p-class',
    ],
    [
      'a media query hiding the element',
      ['byMedia'],
      { found: 'hidden', size: true },
      '#p-media',
    ],
    ['the hidden attribute', ['byAttr'], { found: 'hidden' }, '#p-attr'],
    [
      'a closed details element content',
      ['inDetails'],
      { found: 'hidden' },
      'details',
    ],
    ['a visible control', ['visible'], { found: 'yes' }, '#visible'],
  ] as const)(
    '%s answers found and scrolls the right element',
    async (_label, path, answer, target) => {
      const { probe, sent } = await started();
      expect(offBandCentre(target)).toBeGreaterThan(window.innerHeight);
      expect(scrollTo(probe, sent, [...path])).toEqual({
        type: 'preview:scroll-result',
        requestId: 1,
        ...answer,
      });
      expect(offBandCentre(target)).toBeLessThanOrEqual(1);
    },
  );
});
