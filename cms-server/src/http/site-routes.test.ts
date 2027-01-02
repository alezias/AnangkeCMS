import { siteAnswerSchema } from 'cms-contract';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bundleFolder,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { type BundleStore, createBundleStore } from '../bundle/store.ts';
import { registerSiteRoutes } from './site-routes.ts';

const VERSIONS = {
  avc: '0.1.0-alpha.0',
  protocol: 2,
  astro: '5.7.1',
  node: '26.0.0',
};

/** An app with GET /api/site over the given deps. */
function appWith(
  deps: Parameters<typeof registerSiteRoutes>[1],
  bundle?: BundleStore,
): Hono {
  const app = new Hono();
  registerSiteRoutes(app, deps, bundle);
  return app;
}

describe('GET /api/site', () => {
  it('answers the site name, the preview origin, the versions and the reload paths, and nothing else', async () => {
    const response = await appWith({
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: VERSIONS,
      reloadPaths: ['/landing/home-v2'],
    }).request('/api/site');
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: VERSIONS,
      reloadPaths: ['/landing/home-v2'],
    });
  });

  it('answers a body that its cms-contract schema parses, with no key the schema lacks', async () => {
    const body: unknown = await (
      await appWith({
        site: 'demo',
        previewOrigin: 'http://preview.localhost:4401',
        renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
        versions: { ...VERSIONS, astro: null },
        reloadPaths: [],
      }).request('/api/site')
    ).json();
    expect(siteAnswerSchema.parse(body)).toStrictEqual(body);
  });

  it('answers the Astro version as null when the site has none', async () => {
    const response = await appWith({
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: { ...VERSIONS, astro: null },
      reloadPaths: [],
    }).request('/api/site');
    expect(await response.json()).toStrictEqual({
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: { ...VERSIONS, astro: null },
      reloadPaths: [],
    });
  });

  it('answers the same body on every call, and needs no bundle', async () => {
    const app = appWith({
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: VERSIONS,
      reloadPaths: ['/'],
    });
    const first = await (await app.request('/api/site')).json();
    const second = await (await app.request('/api/site')).json();
    expect(second).toStrictEqual(first);
  });
});

describe('GET /api/site with a bundle', () => {
  afterEach(() => removeBundleFolders());

  const deps = () => ({
    site: 'demo',
    previewOrigin: 'http://preview.localhost:4401',
    renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 } as const,
    versions: VERSIONS,
    reloadPaths: ['/', '/landing'],
  });

  const pathsOver = async (changes: Record<string, string>) => {
    const dir = await bundleFolder(changes);
    const response = await appWith(
      deps(),
      createBundleStore(directoryBundleSource(dir)),
    ).request('/api/site');
    expect(response.status).toBe(200);
    return ((await response.json()) as { reloadPaths: string[] }).reloadPaths;
  };

  it("adds the pages the bundle's settings file marks, each once", async () => {
    const settings = JSON.stringify({
      settings: { reload: ['/landing', '/sale'] },
      warnings: [],
    });
    expect(await pathsOver({ 'settings.json': settings })).toEqual([
      '/',
      '/landing',
      '/sale',
    ]);
  });

  it('answers the configured pages for a bundle without settings, or with a broken file', async () => {
    expect(await pathsOver({})).toEqual(['/', '/landing']);
    expect(await pathsOver({ 'settings.json': '{' })).toEqual([
      '/',
      '/landing',
    ]);
  });

  it('answers the configured pages before the first build', async () => {
    const response = await appWith(deps(), {
      current: async () => null,
    }).request('/api/site');
    expect(await response.json()).toMatchObject({
      reloadPaths: ['/', '/landing'],
    });
  });
});

describe('GET /api/site with a sign-in', () => {
  async function siteAs(name: string): Promise<unknown> {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', {
        id: 'u1',
        email: 'sam@example.org',
        name,
        role: 'owner',
      });
      await next();
    });
    registerSiteRoutes(app, {
      site: 'demo',
      previewOrigin: 'http://preview.localhost:4401',
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: VERSIONS,
      reloadPaths: [],
    });
    return (await app.request('/api/site')).json();
  }

  it('adds the name of who is signed in, and no other part of the account', async () => {
    const body = await siteAs('Sam Rivers');
    expect(siteAnswerSchema.parse(body)).toStrictEqual(body);
    expect(body).toMatchObject({ signedIn: { name: 'Sam Rivers' } });
    expect(JSON.stringify(body)).not.toMatch(/sam@example|u1|owner/);
  });

  it('gives a person without a name their own email', async () => {
    expect(await siteAs('')).toMatchObject({
      signedIn: { name: 'sam@example.org' },
    });
  });
});
