// End-to-end: a site that keeps its posts in module state (its helper reads the collection once and returns that list on
// later calls) shows the right post under `fresh`. Each fresh render is a new worker, so an earlier render cannot leave its
// post, edited or saved, in the helper's state. The site pins its own Astro in its own node_modules: `npm run fixture:deps` installs
// it, and this file says so when it is missing.
import fs from 'node:fs';
import path from 'node:path';
import type { ProbeResult } from 'preview-protocol';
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
  it('shows the edited post, then the saved one, then the edited one again', async () => {
    // The first render fills the list with the draft and the second with the saved post, so a list that outlives its
    // render shows in the next one, whichever of the two it kept.
    const edited = await renderHome({ [POST]: DRAFT });
    expect(edited.status).toBe(200);
    expect(edited.mode).toBe('fresh');
    expect(edited.json.html).toContain(`<h1>${DRAFT.title}</h1>`);
    expect(edited.json.html).not.toContain(SAVED_TITLE);
    expect(edited.json.documents).toEqual([POST]);
    expect(edited.json.limits).toEqual([]);

    const saved = await renderHome({});
    expect(saved.status).toBe(200);
    expect(saved.mode).toBe('fresh');
    expect(saved.json.html).toContain(`<h1>${SAVED_TITLE}</h1>`);
    expect(saved.json.html).not.toContain(DRAFT.title);

    const again = await renderHome({ [POST]: DRAFT });
    expect(again.status).toBe(200);
    expect(again.json.html).toContain(`<h1>${DRAFT.title}</h1>`);
    expect(again.json.html).not.toContain(SAVED_TITLE);
  }, 60_000);
});

describe('a marker render that is run again on a site that keeps its posts in module state', () => {
  it('gives the kept post its own field, rather than another one', async () => {
    const response = await fetch(`${BASE}/__preview/render?path=%2Fshop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents: {}, probe: true }),
    });
    expect(response.status).toBe(200);
    const { html, probe } = (await response.json()) as {
      html: string;
      probe: ProbeResult;
    };
    // The second attempt shows the post the first one kept, with the first one's marker: it still names the post.
    const kept = /<h1>[^<]*(xcms[0-9a-z]+x)<\/h1>/.exec(html)?.[1] ?? '';
    expect(probe.tokens[kept]).toMatchObject({
      document: POST,
      path: ['title'],
    });
    const heading = /<h2>[^<]*(xcms[0-9a-z]+x)<\/h2>/.exec(html)?.[1] ?? '';
    expect(probe.tokens[heading]).toMatchObject({
      path: ['shop', 'heading'],
    });
    expect(probe.skipped?.['data:src/data/shop.json']).toContainEqual([
      'shop',
      'currency',
    ]);
  }, 60_000);
});
