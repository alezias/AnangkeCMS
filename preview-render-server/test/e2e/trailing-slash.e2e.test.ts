// End-to-end: a site with `trailingSlash: 'always'`, at the root and under a base. The node's own routes keep their exact
// addresses without a slash, and the site's pages and links work as the setting says.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

const draft = {
  'posts/one': { data: { title: 'One, edited' }, body: 'Edited.\n' },
};

describe.each([
  ['at the root', 'trailing-slash-site', ''],
  ['under a base', 'trailing-slash-base-site', '/docs'],
])("a site with trailingSlash 'always', %s", (_name, fixture, base) => {
  let preview: PreviewServer;

  beforeAll(async () => {
    preview = await startPreviewServer(
      `test/fixtures/${fixture}/site.config.ts`,
    );
  });

  afterAll(async () => {
    await preview?.stop();
  });

  const post = (route: string, body: unknown) =>
    fetch(`${preview.baseUrl}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const render = (page: string) =>
    post(`/__preview/render?path=${encodeURIComponent(page)}`, {
      documents: draft,
    });

  it('answers its own routes at their addresses without a slash, and no other writing', async () => {
    const config = await fetch(`${preview.baseUrl}/__preview/config`);
    expect(config.status).toBe(200);
    expect((await post('/__preview/warm', {})).status).toBe(204);
    const slashed = await fetch(`${preview.baseUrl}/__preview/config/`);
    expect(slashed.status).toBe(404);
  });

  it('renders a page asked for with and without the slash', async () => {
    for (const page of [`${base}/posts/one/`, `${base}/posts/one`]) {
      const response = await render(page);
      expect(response.status).toBe(200);
      const { html } = (await response.json()) as { html: string };
      expect(html).toContain('<h1>One, edited</h1>');
    }
  });

  it('settles the render isolation check on shared, on the home page of the site', async () => {
    // Under the default `auto` the warm call carries the mode once the check has decided: a check that misses the page
    // (under a base, the root is not a page) would settle on fresh.
    let mode: string | null = null;
    for (let attempt = 0; attempt < 120 && mode === null; attempt++) {
      mode = (await post('/__preview/warm', {})).headers.get(
        'x-avc-render-mode',
      );
      if (mode === null) await new Promise((r) => setTimeout(r, 500));
    }
    expect(mode).toBe('shared');
  }, 90_000);

  it('validates a save', async () => {
    const response = await post('/__preview/validate', {
      documents: draft,
      media: {},
    });
    expect(response.status).toBe(200);
  });

  it('completes the address book', async () => {
    await post('/__preview/warm', {});
    const end = Date.now() + 90_000;
    let book: { state: string; addresses?: { path: string }[] };
    for (;;) {
      const response = await fetch(`${preview.baseUrl}/__preview/addresses`);
      book = (await response.json()) as typeof book;
      if (book.state !== 'building' || Date.now() > end) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    expect(book.state).toBe('complete');
    expect(book.addresses?.map(({ path }) => path).sort()).toStrictEqual([
      `${base}/`,
      `${base}/posts/one/`,
      `${base}/posts/two/`,
    ]);
  }, 120_000);

  it('opens a page with and without the slash', async () => {
    for (const page of [`${base}/posts/one/`, `${base}/posts/one`]) {
      const response = await fetch(`${preview.baseUrl}${page}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<h1>One</h1>');
    }
  });

  it('follows a link of a page, and renders the page it leads to', async () => {
    const index = await fetch(`${preview.baseUrl}${base}/`);
    expect(index.status).toBe(200);
    const href = /<a href="([^"]+)">Two</.exec(await index.text())?.[1];
    expect(href).toBe(`${base}/posts/two/`);

    const page = await fetch(`${preview.baseUrl}${href}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`<p>${base}/posts/two/</p>`);

    const rendered = await render(href as string);
    expect(rendered.status).toBe(200);
    const { html } = (await rendered.json()) as { html: string };
    expect(html).toContain(`<p>${base}/posts/two/</p>`);
  });
});
