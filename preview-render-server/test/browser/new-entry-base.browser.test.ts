// The page of an entry that the build has not seen, on a site under a base (`/docs`): the frame gets an empty page, the
// draft's render loads it once, and a later draft is patched. The site is the fixture trailing-slash-base-site.
import { type PageMessage, PROTOCOL_VERSION } from 'preview-protocol';
import { describe, expect, inject, it, vi } from 'vitest';
import { commands } from 'vitest/browser';

const PATH = '/docs/posts/three/';
const WAIT = { timeout: 15_000, interval: 50 };

/** An editor on `path` that answers each `ready` with its documents, as the real one does. */
function edit(path: string) {
  const base = inject('baseSiteUrl');
  const { origin } = new URL(base);
  const iframe = document.createElement('iframe');
  iframe.name = 'preview';
  iframe.src = `${base}${path}`;
  const messages: PageMessage[] = [];
  let loads = 0;
  let documents: Record<string, unknown> = {};
  const post = () =>
    iframe.contentWindow?.postMessage(
      {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents,
        media: {},
      },
      origin,
    );
  const onMessage = ({ source, data }: MessageEvent) => {
    if (source !== iframe.contentWindow) return;
    messages.push(data as PageMessage);
    if ((data as PageMessage).type === 'preview:ready') post();
  };
  window.addEventListener('message', onMessage);
  iframe.addEventListener('load', () => {
    loads += 1;
  });
  return {
    messages,
    loads: () => loads,
    draft(next: Record<string, unknown>) {
      documents = next;
      if (iframe.isConnected) post();
      else document.body.append(iframe);
    },
    close() {
      window.removeEventListener('message', onMessage);
      iframe.remove();
    },
  };
}

const three = (title: string) => ({
  'posts/three': { data: { title }, body: 'The third post.\n' },
});
/** The heading and the path of the page in the frame, or undefined while it loads. */
const shown = () =>
  commands
    .previewEval(
      "({ heading: document.querySelector('h1')?.textContent, path: location.pathname + location.search })",
    )
    .catch(() => undefined);

describe('the page of a new entry on a site under a base', () => {
  it('is loaded once with its render, then patched', async () => {
    const editor = edit(PATH);
    try {
      editor.draft(three('Three'));
      await vi.waitFor(async () => {
        expect(await shown()).toEqual({ heading: 'Three', path: PATH });
        expect(editor.loads()).toBe(2);
      }, WAIT);
      editor.draft(three('Three, edited'));
      await vi.waitFor(async () => {
        expect(await shown()).toEqual({ heading: 'Three, edited', path: PATH });
      }, WAIT);
      // Longer than the wait before a reload.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(editor.loads()).toBe(2);
    } finally {
      editor.close();
    }
  });

  it('is shown from a link of a page that uses the ClientRouter', async () => {
    const editor = edit('/docs/');
    try {
      editor.draft(three('Three'));
      const link = `document.querySelector('a[href="${PATH}"]')`;
      await vi.waitFor(async () => {
        expect(await commands.previewEval(`${link} !== null`)).toBe(true);
      }, WAIT);
      await commands.previewEval(`${link}.click()`);
      await vi.waitFor(async () => {
        expect(await shown()).toEqual({ heading: 'Three', path: PATH });
      }, WAIT);
    } finally {
      editor.close();
    }
  });

  it('is the missing page when no draft makes it', async () => {
    const editor = edit(PATH);
    try {
      editor.draft({});
      await vi.waitFor(() => {
        expect(editor.messages.at(-1)).toEqual({
          type: 'preview:missing',
          path: PATH,
        });
      }, WAIT);
      expect(editor.messages.map(({ type }) => type)).not.toContain(
        'preview:error',
      );
    } finally {
      editor.close();
    }
  });
});
