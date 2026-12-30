// Real-browser geometry of the outline of a Markdown body on a long post: one box from its first block to its last, the
// fill only on the block that changed, and no scroll while any part of the body is in view.
import type { PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from '../../src/client/probe.ts';

const BLOCKS = 200;
const STYLE = 'body { margin: 40px; } h1, p, h2 { margin: 0 0 8px; }';
const TOKENS: Record<string, ProbeToken> = {
  xcms1x: { document: 'x/y', path: ['title'], kind: 'string' },
  xcms2x: { document: 'x/y', path: ['body'], kind: 'markdown' },
};

/** A short post that starts with a quote, and the site's own line after it in the same container. */
const note = (mark = '', end = ''): string =>
  `<article><h1>A title</h1><blockquote><p>${mark}Said on the quay.</p></blockquote><p id="one">Note about the tide.</p><p id="two">Note about the wind.${end}</p><p id="card">Written by Ana, in May.</p></article>`;
const NOTE_TOKENS: Record<string, ProbeToken> = {
  ...TOKENS,
  xcms2x: { ...(TOKENS.xcms2x as ProbeToken), quote: true },
  xcms3x: { document: 'x/y', path: ['body'], kind: 'markdown', end: 'last' },
};

/** The page: a title and a post in one container. Every tenth block is a heading, and the last is longer. */
const post = (mark = '', changed = -1): string => {
  const blocks = Array.from({ length: BLOCKS }, (_, index) => {
    const tag = index % 10 === 5 ? 'h2' : 'p';
    const more = index === changed ? ', with a new word' : '';
    const last =
      index === BLOCKS - 1 ? ' '.repeat(1) + 'and more '.repeat(30) : '';
    return `<${tag} id="b${index}">${index === 0 ? mark : ''}Note ${index} about the tide${more}${last}</${tag}>`;
  });
  return `<article><h1>A title</h1>${blocks.join('')}</article>`;
};
const html = (body: string) =>
  `<!DOCTYPE html><html><head><title>p</title></head><body>${body}</body></html>`;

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
});

const select = (selector: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no element ${selector}`);
  return element;
};
const rect = (selector: string) => select(selector).getBoundingClientRect();

async function started(
  live = post(),
  probed = post('xcms2x '),
  tokens = TOKENS,
) {
  style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  document.body.innerHTML = live;
  const sent: PageMessage[] = [];
  window.fetch = async () =>
    Response.json({
      html: html(probed),
      head: { meta: [] },
      documents: ['x/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      probe: { tokens, capped: false },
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
  const draft = { documents: { 'x/y': { data: {}, body: 'b' } }, media: {} };
  bridge.rendered('/p', ['x/y'], draft, html(live));
  await vi.waitFor(() =>
    expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
  );
  bridge.handle({ type: 'preview:edit-clicks', on: true });
  bridge.handle({
    type: 'preview:highlight',
    kind: 'editing',
    document: 'x/y',
    path: ['body'],
  });
  return { bridge, sent, draft };
}

/** Waits until the box goes round the post from its first block to its last, and not round the title. */
async function goesRoundPost(): Promise<void> {
  await vi.waitFor(() => {
    const box = rect('avc-outline');
    expect([
      Math.round(box.top),
      Math.round(box.bottom),
      Math.round(box.left),
    ]).toStrictEqual([
      Math.round(rect('#b0').top - 7),
      Math.round(rect(`#b${BLOCKS - 1}`).bottom + 7),
      Math.round(rect('#b0').left - 7),
    ]);
    expect(box.top).toBeGreaterThan(rect('h1').top);
  });
}

describe('the outline of the body of a long post', () => {
  it('goes from its first block to its last, and fills only the block that changed', async () => {
    const { bridge, draft } = await started();
    await goesRoundPost();
    expect(select('avc-outline avc-tag').textContent).toBe('');

    // The block that will flash is in the view, so that a point on it can be asked about.
    window.scrollTo(0, rect('#b120').top + window.scrollY - 100);
    select('#b120').textContent += ', with a new word';
    bridge.rendered('/p', ['x/y'], draft, html(post('', 120)));
    await vi.waitFor(() => {
      const fills = document.querySelectorAll('avc-flash');
      expect(fills).toHaveLength(1);
      const fill = fills[0]!.getBoundingClientRect();
      const block = rect('#b120');
      expect([Math.round(fill.top), Math.round(fill.height)]).toStrictEqual([
        Math.round(block.top - 3),
        Math.round(block.height + 6),
      ]);
    });
    // The pointer goes through the fill: a click or a hover on the block is the block's.
    const under = rect('#b120');
    expect(
      document.elementFromPoint(under.left + 5, under.top + under.height / 2),
    ).toBe(select('#b120'));
    await goesRoundPost();
  });

  it('goes from the quote a body starts with to the block that ends it, without what the site shows after it', async () => {
    const { bridge } = await started(
      note(),
      note('xcms2x ', ' xcms3x'),
      NOTE_TOKENS,
    );
    await vi.waitFor(() => {
      const box = rect('avc-outline');
      expect([Math.round(box.top), Math.round(box.bottom)]).toStrictEqual([
        Math.round(rect('blockquote').top - 7),
        Math.round(rect('#two').bottom + 7),
      ]);
    });
    // A click on the site's line is for nothing, so the outline does not offer it either.
    expect(rect('#card').top).toBeGreaterThan(rect('avc-outline').bottom);
    bridge.reset();
  });

  it('leaves the page where it is while any part of the body is in view, and else shows its start', async () => {
    const { bridge, sent } = await started();
    await goesRoundPost();
    const come = async (requestId: number) => {
      bridge.handle({
        type: 'preview:scroll-to',
        requestId,
        document: 'x/y',
        path: ['body'],
        ifAway: true,
      });
      await vi.waitFor(() =>
        expect(
          sent.some(
            (m) =>
              m.type === 'preview:scroll-result' && m.requestId === requestId,
          ),
        ).toBe(true),
      );
    };
    window.scrollTo(0, rect('#b150').top + window.scrollY);
    const at = window.scrollY;
    await come(1);
    expect(window.scrollY).toBe(at);

    document.body.insertAdjacentHTML(
      'beforeend',
      '<div style="height:3000px">',
    );
    window.scrollTo(0, document.documentElement.scrollHeight);
    await come(2);
    await vi.waitFor(() => {
      expect(rect('#b0').top).toBeGreaterThanOrEqual(0);
      expect(rect('#b0').bottom).toBeLessThanOrEqual(window.innerHeight);
    });
  });
});
