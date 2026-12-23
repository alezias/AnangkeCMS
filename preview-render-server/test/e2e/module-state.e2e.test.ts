// End-to-end: a site that keeps its posts in module state (its helper reads the collection once and returns that list on
// later calls) shows an edited post under `fresh`. Each fresh render is a new worker, so an earlier render cannot leave the
// saved post in the helper's state. The site pins its own Astro in its own node_modules: `npm run fixture:deps` installs
// it, and this file says so when it is missing.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';
import type { Rendered } from './client.ts';

const FIXTURE = path.resolve(
  import.meta.dirname,
  '../fixtures/module-state-site',
);
const FIXTURE_ASTRO = path.join(
  FIXTURE,
  'node_modules',
  'astro',
  'package.json',
);
const POST = 'posts/hello';
const SAVED_TITLE = 'Hello from the module-state site';
const DRAFT = { title: 'Edited in the overlay' };

let preview: PreviewServer | undefined;
let BASE = '';

beforeAll(async () => {
  if (!fs.existsSync(FIXTURE_ASTRO)) {
    throw new Error(
      `The module-state fixture has no Astro installed (${FIXTURE_ASTRO} is missing). Install its packages with: npm run fixture:deps`,
    );
  }
  preview = await startPreviewServer(
    'test/fixtures/module-state-site/site.config.ts',
  );
  BASE = preview.baseUrl;
});

afterAll(async () => {
  await preview?.stop();
});

/** Renders the home page with `documents` laid over the saved content, and reports the render mode the node answered with. */
async function renderHome(documents: Record<string, unknown>) {
  const response = await fetch(`${BASE}/__preview/render?path=%2F`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ documents }),
  });
  return {
    status: response.status,
    mode: response.headers.get('x-avc-render-mode'),
    json: (await response.json()) as Rendered,
  };
}

describe('a site that keeps its posts in module state, under fresh', () => {
  it('shows an edited post after an earlier render read the saved one, then the saved post again', async () => {
    const saved = await renderHome({});
    expect(saved.status).toBe(200);
    expect(saved.mode).toBe('fresh');
    expect(saved.json.html).toContain(`<h1>${SAVED_TITLE}</h1>`);

    const edited = await renderHome({ [POST]: DRAFT });
    expect(edited.status).toBe(200);
    expect(edited.mode).toBe('fresh');
    expect(edited.json.html).toContain(`<h1>${DRAFT.title}</h1>`);
    expect(edited.json.html).not.toContain(SAVED_TITLE);
    expect(edited.json.documents).toEqual([POST]);
    expect(edited.json.limits).toEqual([]);

    const restored = await renderHome({});
    expect(restored.status).toBe(200);
    expect(restored.json.html).toContain(`<h1>${SAVED_TITLE}</h1>`);
    expect(restored.json.html).not.toContain(DRAFT.title);
  }, 60_000);
});
