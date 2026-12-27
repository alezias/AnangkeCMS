// Real-browser geometry of the outline the bridge draws for the field being edited, on a page with a fixed header and a
// section that cuts off its overflow: the box surrounds its element, follows a scroll and a change of layout, stays
// through a patch, and no element of the page is changed.
import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { type ProbeBridge, startProbe } from '../../src/client/probe.ts';

const STYLE = `
  body { margin: 0; min-height: 300vh; }
  header { position: fixed; inset: 0 0 auto; height: 60px; }
  header b { margin-left: 40px; }
  section { overflow: hidden; margin: 120px 40px; height: 160px; }
  h1, p { margin: 20px; height: 40px; }
  a { margin-left: 40px; }
`;

const TOKENS: Record<string, ProbeToken> = {
  xcms1x: { document: 'x/y', path: ['title'], kind: 'string' },
  xcms2x: { document: 'x/y', path: ['lead'], kind: 'string' },
  xcms3x: { document: 'x/y', path: ['links', 0, 'address'], kind: 'link' },
  xcms4x: { document: 'x/y', path: ['banner'], kind: 'string' },
};

const body = (
  title: string,
  lead: string,
  address: string,
  banner = 'A banner',
) => `
  <header><b>${banner}</b></header>
  <section><h1>${title}</h1><p>${lead}</p></section>
  <a id="social" href="${address}" style="display:inline-block;width:24px;height:24px"></a>
`;

const LIVE = body('A title', 'A lead', 'https://social.example/a');
const PROBE_HTML = `<!DOCTYPE html><html><head><title>p</title></head><body>${body('xcms1x A title', 'xcms2x A lead', 'https://social.example/a#xcms3x', 'xcms4x A banner')}</body></html>`;
const html = (live: string) =>
  `<!DOCTYPE html><html><head><title>p</title></head><body>${live}</body></html>`;

const realFetch = window.fetch;
let style: HTMLStyleElement | undefined;
let probe: ProbeBridge | undefined;
afterEach(async () => {
  probe?.reset();
  probe = undefined;
  window.fetch = realFetch;
  window.scrollTo(0, 0);
  style?.remove();
  document.body.innerHTML = '';
  document.querySelector('avc-outline')?.remove();
});

/** Drives one probe over the live page. */
async function started(): Promise<ProbeBridge> {
  style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  document.body.innerHTML = LIVE;
  const sent: PageMessage[] = [];
  window.fetch = async () =>
    Response.json({
      html: PROBE_HTML,
      head: { meta: [] },
      documents: ['x/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      probe: { tokens: TOKENS, capped: false },
    });
  const started = startProbe({
    win: window,
    send: (message) => sent.push(message),
    currentPath: () => '/p',
    frame: 'f',
    loadOutline: () => import('../../src/client/outline.ts'),
    loadClick: () => import('../../src/client/click.ts'),
  });
  probe = started;
  started.rendered(
    '/p',
    ['x/y'],
    { documents: { 'x/y': { title: 'A title' } }, media: {} },
    html(LIVE),
  );
  await vi.waitFor(() =>
    expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
  );
  return started;
}

const edit = (bridge: ProbeBridge, path: (string | number)[]): void =>
  bridge.handle({
    type: 'preview:highlight',
    kind: 'editing',
    document: 'x/y',
    path,
  });

const select = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no element ${selector}`);
  return element;
};

const edges = ({ left, top, right, bottom }: DOMRect) =>
  [left, top, right, bottom].map(Math.round);

/** Waits until the box surrounds an element: 6 px around it on every side. */
async function surrounds(selector: string): Promise<void> {
  await vi.waitFor(() => {
    const [left = 0, top = 0, right = 0, bottom = 0] = edges(
      select(selector).getBoundingClientRect(),
    );
    expect(edges(select('avc-outline').getBoundingClientRect())).toStrictEqual([
      left - 7,
      top - 7,
      right + 7,
      bottom + 7,
    ]);
  });
}

describe('the outline of the field being edited', () => {
  it('surrounds its element and follows a scroll and a change of layout, with no element of the page changed', async () => {
    const bridge = await started();
    const before = document.body.outerHTML;
    const at = edges(select('h1').getBoundingClientRect());
    edit(bridge, ['title']);
    await surrounds('h1');
    const box = select('avc-outline');
    expect(box.parentElement).toBe(document.documentElement);
    expect(getComputedStyle(box).pointerEvents).toBe('none');
    expect(getComputedStyle(box).borderTopColor).toBe('rgb(242, 140, 40)');
    expect(getComputedStyle(box).boxShadow).toContain('rgb(31, 42, 44)');
    expect(edges(select('h1').getBoundingClientRect())).toStrictEqual(at);
    expect(document.body.outerHTML).toBe(before);

    window.scrollTo(0, 80);
    await surrounds('h1');
    // As a resize does: the element gets another size.
    select('section').style.margin = '120px 90px';
    await surrounds('h1');
  });

  it('is cut to the part of the element that a section with hidden overflow shows', async () => {
    const bridge = await started();
    select('section').style.height = '40px';
    edit(bridge, ['title']);
    await vi.waitFor(() => {
      const section = select('section').getBoundingClientRect();
      expect(
        Math.round(select('avc-outline').getBoundingClientRect().bottom),
      ).toBe(Math.round(section.bottom) + 7);
    });
    select('section').style.height = '10px';
    await vi.waitFor(() =>
      expect(getComputedStyle(select('avc-outline')).display).toBe('none'),
    );
  });

  it.each([
    ['a wide view', 1000],
    ['a view of 390 px', 390],
  ])(
    'keeps its tag inside the right side of %s, with every word in sight',
    async (_name, width) => {
      await page.viewport(width, 800);
      const bridge = await started();
      const view = document.documentElement.clientWidth;
      const link = select('#social');
      link.style.cssText += `;position:absolute;margin:0;top:200px;left:${view - 60}px`;
      bridge.handle({
        type: 'preview:highlight',
        kind: 'editing',
        document: 'x/y',
        path: ['links', 0, 'icon'],
        tag: 'Icon: a name of some length',
      });
      await vi.waitFor(() => {
        const tag = select('avc-outline avc-tag').getBoundingClientRect();
        expect(tag.width).toBeGreaterThan(100);
        expect(Math.round(tag.right)).toBe(view);
        expect(tag.left).toBeGreaterThan(0);
      });
    },
  );

  it('surrounds a field in the fixed header, where it stays as the page scrolls', async () => {
    const bridge = await started();
    edit(bridge, ['banner']);
    await surrounds('header b');
    const at = edges(select('header b').getBoundingClientRect());
    window.scrollTo(0, 80);
    await surrounds('header b');
    expect(edges(select('header b').getBoundingClientRect())).toStrictEqual(at);
  });

  it('surrounds the link whose address stands for a field beside it', async () => {
    const bridge = await started();
    edit(bridge, ['links', 0, 'icon']);
    await surrounds('#social');
  });

  it('stays through a patch that replaces its element, flashes on the change, and goes when cleared', async () => {
    const bridge = await started();
    edit(bridge, ['title']);
    await surrounds('h1');
    const box = select('avc-outline');
    expect(box.getAnimations()).toHaveLength(0);

    const next = body('Another title', 'A lead', 'https://social.example/a');
    select('h1').outerHTML = '<h1>Another title</h1>';
    bridge.rendered(
      '/p',
      ['x/y'],
      { documents: { 'x/y': { title: 'Another title' } }, media: {} },
      html(next),
    );
    await surrounds('h1');
    expect(box.getAnimations()).toHaveLength(1);

    bridge.handle({ type: 'preview:highlight', kind: 'none' });
    await vi.waitFor(() => expect(getComputedStyle(box).display).toBe('none'));
  });
});
