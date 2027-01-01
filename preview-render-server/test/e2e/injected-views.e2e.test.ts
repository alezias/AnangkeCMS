// End-to-end: one view that an integration injects at two addresses. Its getStaticPaths reads routePattern, which Astro
// passes to it; a render of unsaved changes must pass it too, or the view cannot tell its two addresses apart.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

describe('a view injected at two addresses', () => {
  let preview: PreviewServer;

  beforeAll(async () => {
    preview = await startPreviewServer(
      'test/fixtures/injected-views-site/site.config.ts',
    );
  });

  afterAll(async () => {
    await preview?.stop();
  });

  it.each([
    ['/notes/one', 'notes'],
    ['/memos/one', 'memos'],
  ])(
    'opens %s on the first load, with its own section',
    async (path, section) => {
      const response = await fetch(`${preview.baseUrl}${path}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(`<h1>${section}</h1>`);
    },
  );

  it.each([
    ['/notes/one', 'notes'],
    ['/memos/one', 'memos'],
  ])(
    'renders %s of unsaved changes, with its own section',
    async (path, section) => {
      const response = await fetch(
        `${preview.baseUrl}/__preview/render?path=${encodeURIComponent(path)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ documents: {} }),
        },
      );
      expect(response.status).toBe(200);
      const { html } = (await response.json()) as { html: string };
      expect(html).toContain(`<h1>${section}</h1>`);
    },
  );
});
