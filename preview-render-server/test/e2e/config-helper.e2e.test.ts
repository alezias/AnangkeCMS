// End-to-end: a site whose content config takes its schema from a helper in src/lib/ that imports `astro:content`. The
// first build passes, and the pages, which read through another module, still show unsaved changes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';
import type { Rendered } from './client.ts';

let preview: PreviewServer | undefined;

beforeAll(async () => {
  preview = await startPreviewServer(
    'test/fixtures/config-helper-site/site.config.ts',
  );
});

afterAll(async () => {
  await preview?.stop();
});

async function render(documents: Record<string, unknown>) {
  const response = await fetch(
    `${preview?.baseUrl}/__preview/render?path=%2F`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents }),
    },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Rendered;
}

describe('a content config that imports a helper which imports astro:content', () => {
  it('shows the saved posts, then the drafts of a post and of the author it names', async () => {
    const saved = await render({});
    expect(saved.html).toContain('<li>First post by Ada</li>');
    // Read by the helper itself, through an `import()` it makes when the page asks.
    expect(saved.html).toContain('<p>Authors: Ada</p>');

    const draft = await render({
      'posts/first': {
        data: { title: 'A new title', author: 'ada' },
        body: '',
      },
      'authors/ada': { data: { name: 'Ada Lovelace' }, body: '' },
    });
    expect(draft.html).toContain('<li>A new title by Ada Lovelace</li>');
    expect(draft.html).toContain('<p>Authors: Ada Lovelace</p>');
    expect(draft.documents).toEqual(['authors/ada', 'posts/first']);
  }, 60_000);
});
