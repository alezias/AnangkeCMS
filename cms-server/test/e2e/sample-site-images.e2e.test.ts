// The sample site's content and UI hints. Stryker's sandbox ignores sample-site/, so these checks live in the end-to-end
// suite, which builds the sample and which Stryker does not mutate: each public-image hint names a field of its collection, the
// blog image is on its schema field, and every services image of the sample is a file under public/. The last one is a check of
// sample data, not a runtime rule: the save does not check files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import previewRenderServer from '../../../preview-render-server/src/integration.ts';
import { resolveSiteAstro } from '../../../preview-render-server/src/site-astro.ts';
import type {
  ResolvedSiteConfig,
  SiteConfig,
} from '../../../preview-render-server/src/types.ts';

const SITE = path.resolve(import.meta.dirname, '../../../sample-site');
const PUBLIC = path.join(SITE, 'public');
const LANDING = path.join(SITE, 'src/content/landing');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-site-images-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** The messages of the warnings the build gives for the sample, the schema.json it writes and the hints it was given. */
async function buildSample(): Promise<{
  warnings: string[];
  schema: Record<string, unknown>;
  uiHints: SiteConfig['uiHints'];
}> {
  // Vite drops the timestamp query of the content config's bundle import, so a second build in this worker would
  // reuse the first one's collections. A reset makes each build read its own content config, as a real build does,
  // and the site config is read again too, under the environment the test set.
  vi.resetModules();
  const { default: sample } = await import(
    '../../../preview-render-server/sites/sample-site.config.ts'
  );
  const target: ResolvedSiteConfig = {
    ...sample,
    root: SITE,
    outDir: path.join(tmp, 'site'),
    regionsDir: path.join(tmp, 'regions'),
    manifestDir: path.join(tmp, 'manifest'),
  };
  const warn = vi.fn();
  const hooks = previewRenderServer(target, resolveSiteAstro(SITE))
    .hooks as unknown as Record<string, (options: object) => unknown>;
  await hooks['astro:config:setup']!({
    addMiddleware: vi.fn(),
    injectRoute: vi.fn(),
    injectScript: vi.fn(),
    updateConfig: vi.fn(),
    logger: { warn },
  });
  await hooks['astro:build:done']!({ logger: { warn } });
  const schema: unknown = JSON.parse(
    fs.readFileSync(path.join(target.manifestDir, 'schema.json'), 'utf8'),
  );
  return {
    warnings: warn.mock.calls.map(([message]) => String(message)),
    schema: schema as Record<string, unknown>,
    uiHints: sample.uiHints,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `images` of every item of every services block, in every landing document. */
function servicesImages(): string[] {
  return fs
    .readdirSync(LANDING)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => {
      const doc: unknown = JSON.parse(
        fs.readFileSync(path.join(LANDING, file), 'utf8'),
      );
      const blocks =
        isRecord(doc) && Array.isArray(doc.blocks) ? doc.blocks : [];
      return blocks.flatMap((block: unknown) =>
        isRecord(block) &&
        block.type === 'services' &&
        Array.isArray(block.items)
          ? block.items.flatMap((item: unknown) =>
              isRecord(item) && Array.isArray(item.images)
                ? item.images.filter(
                    (image): image is string => typeof image === 'string',
                  )
                : [],
            )
          : [],
      );
    });
}

/** Whether an image value names a file inside public/: the path, normalised, stays under public/, and is a file. */
function isPublicFile(image: string): boolean {
  if (!image.startsWith('/')) return false;
  const target = path.resolve(PUBLIC, `.${image}`);
  return (
    target.startsWith(`${PUBLIC}${path.sep}`) &&
    fs.existsSync(target) &&
    fs.statSync(target).isFile()
  );
}

/**
 * What the sample site's own Astro config does for the fixtures at `astro:config:setup`, run without an Astro build: the
 * patterns of the routes it injects, and the Vite define that fixes the flag's value in the build.
 */
async function fixtureSetup(): Promise<{
  routes: string[];
  define: Record<string, string>;
}> {
  // A computed path: a .mjs file has no declaration, so a static import would not type-check.
  const site = (await import(path.join(SITE, 'astro.config.mjs'))) as {
    default: {
      integrations: Array<{
        name: string;
        hooks: Record<string, (options: object) => unknown>;
      }>;
    };
  };
  const integration = site.default.integrations.find(
    (item) => item.name === 'sample-site-fixtures',
  );
  const hook = integration?.hooks['astro:config:setup'];
  if (hook === undefined) throw new Error('no fixtures integration');
  const injectRoute = vi.fn();
  const updateConfig = vi.fn();
  await hook({ injectRoute, updateConfig });
  const config = updateConfig.mock.calls[0]?.[0] as {
    vite: { define: Record<string, string> };
  };
  return {
    routes: injectRoute.mock.calls
      .map(([route]) => (route as { pattern: string }).pattern)
      .sort(),
    define: config.vite.define,
  };
}

describe('the public-image hints of the sample site', () => {
  it('every public-image hint names a field of its collection, so the demo build applies it', async () => {
    const { warnings, uiHints } = await buildSample();
    const hinted = Object.entries(uiHints ?? {})
      .filter(([, hint]) => 'widget' in hint && hint.widget === 'public-image')
      .map(([key]) => key);
    expect(hinted).toContain('landing.blocks[].items[].images[]');
    expect(
      warnings.filter((message) => message.includes('matches no field')),
    ).toStrictEqual([]);
  });

  it('the blog image hint is on the blog schema field', async () => {
    const { schema } = await buildSample();
    const blog = schema.blog as {
      schema: { properties: Record<string, unknown> };
    };
    expect(blog.schema.properties.image).toMatchObject({
      ui: { widget: 'public-image' },
    });
  });

  it('every services image of the sample is a file under public/', () => {
    const images = servicesImages();
    expect(images.length).toBeGreaterThan(0);
    expect(images.filter((image) => !isPublicFile(image))).toStrictEqual([]);
  });
});

describe('the test-only fixtures of the sample site', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('a demo build (no SAMPLE_SITE_FIXTURES) has no fixtures collection, no /fixtures route, and logs no warning', async () => {
    vi.stubEnv('SAMPLE_SITE_FIXTURES', '');
    const { schema, warnings } = await buildSample();
    expect(
      Object.keys(schema).filter((name) => name.startsWith('fixtures')),
    ).toStrictEqual([]);
    expect(warnings).toStrictEqual([]);
    const setup = await fixtureSetup();
    expect(setup.routes).toStrictEqual([]);
    expect(setup.define).toStrictEqual({
      'process.env.SAMPLE_SITE_FIXTURES': '""',
    });
  });

  it('a build with SAMPLE_SITE_FIXTURES=1 has the five fixtures collections, the fixture routes and the flag fixed in the code', async () => {
    vi.stubEnv('SAMPLE_SITE_FIXTURES', '1');
    const { schema, warnings } = await buildSample();
    expect(
      Object.keys(schema).filter((name) => name.startsWith('fixtures')),
    ).toStrictEqual([
      'fixtures',
      'fixtures-union',
      'fixtures-help',
      'fixtures-strict',
      'fixtures-sections',
      'fixtures-meta',
    ]);
    expect(schema.fixtures).toMatchObject({ readOnly: true });
    expect(warnings).toStrictEqual([]);
    const setup = await fixtureSetup();
    expect(setup.routes).toStrictEqual([
      '/fixtures/[slug]',
      '/fixtures/blocks',
      '/fixtures/component-failure',
      '/fixtures/cross-doc',
      '/fixtures/empty-string',
      '/fixtures/help',
      '/fixtures/json-lookup',
      '/fixtures/load-failure',
      '/fixtures/meta',
      '/fixtures/post-[address]',
      '/fixtures/post-list',
      '/fixtures/price',
      '/fixtures/sections',
      '/fixtures/sorted',
    ]);
    expect(setup.define).toStrictEqual({
      'process.env.SAMPLE_SITE_FIXTURES': '"1"',
    });
  });
});
