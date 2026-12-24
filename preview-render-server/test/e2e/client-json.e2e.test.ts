// End-to-end: a site whose client script imports a JSON file under src/, directly and through a module that re-exports
// it. The overlay runs on the server only, so the client bundles hold none of it, and the server render still shows the
// draft of that file.
import fs from 'node:fs';
import path from 'node:path';
import type { ProbeResult } from 'preview-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

const SITE = 'test/fixtures/client-json-site/site.config.ts';
const DRAFT_KEY = 'data:src/config/menu.json';

// One build and one server serve both tests: a build takes a while.
let preview: PreviewServer;
beforeAll(async () => {
  preview = await startPreviewServer(SITE);
});
afterAll(async () => {
  await preview?.stop();
});

/** The built client folder of the fixture (its output folder is named after the site folder). */
const clientDir = () =>
  path.join(preview.buildDir, 'client-json-site', 'client');

/** Every file of the client folder, as [path under client/, text]. */
function clientFiles(): Array<[string, string]> {
  const dir = clientDir();
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      return [
        path.relative(dir, file).replaceAll('\\', '/'),
        fs.readFileSync(file, 'utf8'),
      ];
    });
}

/** The client files whose text contains `text`. */
const filesWith = (text: string): string[] =>
  clientFiles()
    .filter(([, body]) => body.includes(text))
    .map(([name]) => name);

async function renderHome(documents: Record<string, unknown>) {
  const response = await fetch(
    `${preview.baseUrl}/__preview/render?path=${encodeURIComponent('/')}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents }),
    },
  );
  return {
    status: response.status,
    html: ((await response.json()) as { html: string }).html,
  };
}

describe('a site whose client script imports a JSON file under src/', () => {
  it('ships no overlay code in its client bundles', () => {
    expect(filesWith('AsyncLocalStorage')).toEqual([]);
    expect(filesWith('preview-data:')).toEqual([]);
  });

  it('inlines a client script that carries the built JSON, so the script reads the built values', () => {
    const page = fs.readFileSync(path.join(clientDir(), 'index.html'), 'utf8');
    const scripts = [
      ...page.matchAll(/<script type="module">([\s\S]*?)<\/script>/g),
    ].map(([, body]) => body);
    expect(
      scripts.filter((body) => body?.includes('Built label')),
    ).toHaveLength(1);
  });

  it('renders the draft of the JSON file on the server, in the page and in the module that re-exports it', async () => {
    const draft = await renderHome({
      [DRAFT_KEY]: { nav: { label: 'Draft label' } },
    });
    expect(draft.status).toBe(200);
    expect(draft.html).toContain('<h1>Draft label</h1>');
    expect(draft.html).toContain('<p>Draft label</p>');
    expect(draft.html).not.toContain('Built label');
  });

  it('names the fields of that file as unknown in a probe, since a script can show them too', async () => {
    const response = await fetch(`${preview.baseUrl}/__preview/render?path=/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documents: {}, probe: true }),
    });
    expect(response.status).toBe(200);
    const { html, probe } = (await response.json()) as {
      html: string;
      probe: ProbeResult;
    };
    const [token] = Object.keys(probe.tokens);
    expect(probe.tokens[String(token)]).toMatchObject({
      document: DRAFT_KEY,
      path: ['nav', 'label'],
    });
    expect(html).toContain(`<h1>Built label ${token}</h1>`);
    expect(probe.skipped).toEqual({ [DRAFT_KEY]: [['nav', 'label']] });
  });

  it('renders the built value when the file has no draft (near miss)', async () => {
    const built = await renderHome({});
    expect(built.html).toContain('<h1>Built label</h1>');
    expect(built.html).toContain('<p>Built label</p>');
  });
});
