// End-to-end: a site that pins its own Astro (7.3.1) builds on its own packages, outside this workspace, renders its
// image field and takes a draft over its saved post. Its posts have an image field, which made the build fail when it ran
// the workspace's Astro. This file builds and starts the fixture in its beforeAll, so the other e2e files do not need it.
// The fixture's packages come from its own lock file: `npm run fixture:deps` installs them.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIDDLEWARE_WARNING } from '../../src/middleware-probe.ts';
import {
  type BuiltSite,
  startWithOwnPackages,
} from '../support/own-packages.ts';
import type { Rendered } from './client.ts';

let preview: BuiltSite | undefined;
let BASE = '';
let BUILD = '';
// The Astro of the site's own packages.
let OWN_ASTRO = '';

beforeAll(async () => {
  preview = await startWithOwnPackages('own-astro-site');
  BASE = preview.baseUrl;
  BUILD = preview.bundle;
  OWN_ASTRO = path.join(preview.root, 'node_modules', 'astro');
});

afterAll(async () => {
  await preview?.stop();
});

// The Astro package of this workspace, the copy the CMS itself loads.
const WORKSPACE_ASTRO = path.dirname(
  createRequire(import.meta.url).resolve('astro/package.json'),
);

/** Every file under `dir`, with its path. */
function filesUnder(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}
const POST = 'posts/hello';
const DRAFT = {
  title: 'Edited in the overlay',
  cover: '../../assets/cover.png',
};

/** Renders the home page with `documents` laid over the saved content. */
async function renderHome(documents: Record<string, unknown>) {
  const response = await fetch(`${BASE}/__preview/render?path=%2F`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ documents }),
  });
  return {
    status: response.status,
    json: (await response.json()) as Rendered,
  };
}

describe('a site with its own Astro 7.3.1', () => {
  it("is built with that Astro, and the bundle links it as the bundle's own", () => {
    const bundle: { astroVersion: string } = JSON.parse(
      fs.readFileSync(path.join(BUILD, 'manifest', 'bundle.json'), 'utf8'),
    );
    expect(bundle.astroVersion).toBe('7.3.1');
    expect(fs.realpathSync(path.join(BUILD, 'node_modules', 'astro'))).toBe(
      fs.realpathSync(OWN_ASTRO),
    );
  });

  it("holds no reference to this workspace's Astro in the built server files", () => {
    // A path appears in the bundle as written with forward slashes, with backslashes, or with the backslashes escaped.
    const forms = new Set<string>();
    for (const root of [WORKSPACE_ASTRO, fs.realpathSync(WORKSPACE_ASTRO)]) {
      forms.add(root.replaceAll('\\', '/'));
      forms.add(root);
      forms.add(root.replaceAll('\\', '\\\\'));
    }
    const offenders = filesUnder(path.join(BUILD, 'server')).filter((file) => {
      const text = fs.readFileSync(file, 'utf8');
      return [...forms].some((form) => text.includes(form));
    });
    expect(offenders).toEqual([]);
  });

  it('logs no middleware notice, as the site has no middleware', () => {
    expect(preview?.log).not.toContain(MIDDLEWARE_WARNING);
  });

  it("runs the render worker on the site's Astro", async () => {
    const response = await fetch(`${BASE}/__dev/astro`);
    expect(response.status).toBe(200);
    const { packageJson } = (await response.json()) as { packageJson: string };
    const loaded = fs.realpathSync(packageJson);
    expect(path.dirname(loaded)).toBe(fs.realpathSync(OWN_ASTRO));
    const manifest: { version: string } = JSON.parse(
      fs.readFileSync(loaded, 'utf8'),
    );
    expect(manifest.version).toBe('7.3.1');
  });

  it('writes schema.json with the posts collection and its image field', () => {
    const schema: { posts: { schema: { properties: unknown } } } = JSON.parse(
      fs.readFileSync(path.join(BUILD, 'manifest', 'schema.json'), 'utf8'),
    );
    expect(schema.posts.schema.properties).toEqual({
      title: { type: 'string' },
      cover: { type: 'string', cms: 'image' },
    });
  });

  it('serves the saved post with its image', async () => {
    const response = await fetch(`${BASE}/`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<h1>Hello from the own-Astro fixture</h1>');
    expect(html).toMatch(/<img src="\/_astro\/cover\.[^"]+\.webp"/);
  });

  it('renders a draft over the saved post, with its image, and reports the document the page reads', async () => {
    const { status, json } = await renderHome({ [POST]: DRAFT });
    expect(status).toBe(200);
    expect(json.html).toContain('<h1>Edited in the overlay</h1>');
    expect(json.html).not.toContain('Hello from the own-Astro fixture');
    expect(json.html).toMatch(/<img src="\/_image\?href=/);
    expect(json.documents).toEqual([POST]);
    expect(json.limits).toEqual([]);
  });

  it('serves the drafted image', async () => {
    const { json } = await renderHome({ [POST]: DRAFT });
    const src = /<img src="([^"]+)"/.exec(json.html)?.[1];
    expect(src?.startsWith('/_image?href=')).toBe(true);
    const response = await fetch(
      `${BASE}${(src ?? '').replaceAll('&amp;', '&')}`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
  });
});

describe('the build log of a site that builds and renders on its own packages', () => {
  it('has no warning about versions, though each of them differs from the one of the workspace', () => {
    expect(preview?.log).toContain('Preview build written to');
    expect(preview?.log).not.toContain('Warning:');
  });
});
