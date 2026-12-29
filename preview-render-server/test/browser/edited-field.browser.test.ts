// The outline of a field while its text is typed, on a page whose marker render draws one line more than the page has.
// The heading is not where the marker render has it, and the breadcrumb above it shows the same text.
import type { PageMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from '../../src/client/probe.ts';

const body = (title: string) =>
  `<nav><b style="display:inline-block">${title}</b></nav><main style="margin:40px"><h1>${title}</h1></main>`;
const PROBE_HTML =
  '<!DOCTYPE html><html><head><title>p</title></head><body><nav><b style="display:inline-block">xcms1x A title</b></nav><main style="margin:40px"><p>Another line</p><h1>xcms1x A title</h1></main></body></html>';
const html = (title: string) =>
  `<!DOCTYPE html><html><head><title>p</title></head><body>${body(title)}</body></html>`;

const realFetch = window.fetch;
let probe: ProbeBridge | undefined;
afterEach(() => {
  probe?.reset();
  probe = undefined;
  window.fetch = realFetch;
  document.body.innerHTML = '';
  document.querySelector('avc-outline')?.remove();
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

describe('the outline of a title that is being typed', () => {
  it('stays on the heading with each letter and afterwards', async () => {
    document.body.innerHTML = body('A title');
    const sent: PageMessage[] = [];
    const fetch = vi.fn(async () =>
      Response.json({
        html: PROBE_HTML,
        head: { meta: [] },
        documents: ['x/y'],
        collections: [],
        limits: [],
        placeholders: [],
        renderMs: 1,
        own: { document: 'x/y' },
        probe: {
          tokens: {
            xcms1x: { document: 'x/y', path: ['title'], kind: 'string' },
          },
          capped: false,
        },
      }),
    );
    window.fetch = fetch;
    const started = startProbe({
      win: window,
      send: (message) => sent.push(message),
      currentPath: () => '/p',
      frame: 'f',
      loadOutline: () => import('../../src/client/outline.ts'),
      loadClick: () => import('../../src/client/click.ts'),
    });
    probe = started;
    const rendered = (title: string) =>
      started.rendered(
        '/p',
        ['x/y'],
        { documents: { 'x/y': { title } }, media: {} },
        html(title),
      );
    rendered('A title');
    await vi.waitFor(() =>
      expect(sent.some((m) => m.type === 'preview:shown')).toBe(true),
    );
    started.handle({
      type: 'preview:highlight',
      kind: 'editing',
      document: 'x/y',
      path: ['title'],
    });
    await surrounds('h1');

    for (const title of ['A title ', 'A title n', 'A title no']) {
      select('b').textContent = title;
      select('h1').textContent = title;
      rendered(title);
      // The bridge looks at the field again a while after the page changed.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await surrounds('h1');
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
