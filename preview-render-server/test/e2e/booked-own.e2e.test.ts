// End-to-end: a shared worker of a site that keeps its posts in module state does not see them read after its first render,
// so the render takes the page's own document from the address book, which the node builds once the session is quiet.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

let preview: PreviewServer;

beforeAll(async () => {
  preview = await startPreviewServer(
    'test/fixtures/booked-own-site/site.config.ts',
  );
});

afterAll(async () => {
  await preview?.stop();
});

async function render(page: string) {
  const response = await fetch(
    `${preview.baseUrl}/__preview/render?path=${encodeURIComponent(page)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents: {} }),
    },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as { collections: string[]; own?: unknown };
}

async function bookState(): Promise<string> {
  // A call starts the editing session the book is built in.
  await fetch(`${preview.baseUrl}/__preview/warm`, { method: 'POST' });
  const end = Date.now() + 90_000;
  for (;;) {
    const response = await fetch(`${preview.baseUrl}/__preview/addresses`);
    const { state } = (await response.json()) as { state: string };
    if (state !== 'building' || Date.now() > end) return state;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

describe('a render that finds no own document, with a complete address book', () => {
  it('answers the one the book holds for the address', async () => {
    expect(await bookState()).toBe('complete');
    const first = await render('/posts/one');
    expect(first.collections).toStrictEqual(['posts']);
    expect(first.own).toStrictEqual({ document: 'posts/one', rule: 'param' });

    const second = await render('/posts/two');
    // The worker keeps the posts, so this render saw nothing read.
    expect(second.collections).toStrictEqual([]);
    expect(second.own).toStrictEqual({ document: 'posts/two', rule: 'param' });
  }, 120_000);
});
