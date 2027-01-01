import fs, { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { stringify } from 'devalue';
import { bundleJsonSchema, revisionOf, SCHEMA_VERSION } from 'preview-contract';
import { PROTOCOL_VERSION } from 'preview-protocol';
import { type Plugin, parseAst } from 'vite';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import previewRenderServer, {
  bridgeScript,
  clearBundle,
  devRoutes,
  findAstroConfig,
  findImages,
  hasMarkdownBodies,
  type InjectedPage,
  injectedPages,
  jsString,
  MARKDOWN_ID,
  normalizeId,
  RESOLVED_ID,
  RESOLVED_MARKDOWN_ID,
  RESOLVED_STATIC_ID,
  regionWrappers,
  STATIC_ID,
  siteModule,
  VIRTUAL_ID,
  wrapperSource,
  writeRegionWrappers,
} from './integration.ts';
import { MIDDLEWARE_WARNING } from './middleware-probe.ts';
import { OWN_ROUTES } from './own-routes.ts';
import type { SiteAstro } from './site-astro.ts';
import type { ResolvedSiteConfig } from './types.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-integration-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// The Astro the site resolves, as the integration is given it. The setup reads its package folder only to check the
// pictures under src/; the link to it is made at build start, which these tests do not run.
const siteAstro: SiteAstro = {
  packageRoot: path.dirname(
    createRequire(import.meta.url).resolve('astro/package.json'),
  ),
  entry: path.join(tmp, 'site-astro', 'index.js'),
  version: '7.3.1',
};

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpVfwAAAABJRU5ErkJggg==',
  'base64',
);

// A tiny site on disk: two regions and some images.
const root = path.join(tmp, 'site');
for (const file of [
  'src/components/BlockList.astro',
  'src/components/Nav.astro',
]) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), '<div />');
}
for (const file of [
  'src/content/assets/a.png',
  'src/content/assets/b.JPG',
  'src/assets/nested/c.webp',
  'src/content/notes.txt',
  // The file an authors/ana entry in the store points at (revisions read it).
  'src/content/authors/ana.json',
]) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  // The pictures are real ones, of one pixel: the setup leaves out a file that Astro cannot read.
  const picture = /\.(png|jpg|webp)$/i.test(file);
  fs.writeFileSync(path.join(root, file), picture ? PIXEL : '');
}

const site: ResolvedSiteConfig = {
  root,
  port: 4400,
  outDir: path.join(tmp, '.build/site'),
  regionsDir: path.join(tmp, '.build/site-regions'),
  manifestDir: path.join(tmp, '.build/site-manifest'),
  regions: {
    blocks: { component: 'src/components/BlockList.astro' },
    nav: { component: 'src/components/Nav.astro' },
  },
};

const posix = (p: string) => p.replaceAll('\\', '/');

describe('devRoutes', () => {
  it('adds /__dev/* only to a build made with PREVIEW_DEV=1', () => {
    expect(
      devRoutes({ PREVIEW_DEV: '1' }).map((route) => route.pattern),
    ).toEqual(['/__dev/memory', '/__dev/astro']);
    expect(devRoutes({})).toEqual([]);
    expect(devRoutes({ PREVIEW_DEV: '0' })).toEqual([]);
    expect(devRoutes({ PREVIEW_DEV: 'true' })).toEqual([]);
  });
});

describe('bridgeScript', () => {
  it('starts the bridge; the editor origins come from /__preview/config at run time', () => {
    expect(bridgeScript('C:/x/bridge.ts')).toBe(
      'import { startBridge } from "C:/x/bridge.ts"; startBridge(window, window.fetch.bind(window));',
    );
  });
});

describe('normalizeId', () => {
  it('uses forward slashes, drops the query and lowercases', () => {
    expect(normalizeId('C:\\Site\\src\\A.astro?astro&type=style')).toBe(
      'c:/site/src/a.astro',
    );
  });
});

describe('wrapperSource', () => {
  it('imports the component and wraps it in a display:contents marker', () => {
    expect(
      wrapperSource('blocks', 'C:\\site\\src\\components\\BlockList.astro'),
    ).toMatchInlineSnapshot(`
      "---
      import Region from "C:/site/src/components/BlockList.astro";
      ---
      <div style="display: contents" data-preview-region="blocks"><Region {...Astro.props} /></div>
      "
    `);
  });
});

describe('writeRegionWrappers', () => {
  const wrappers = writeRegionWrappers(site);

  it('writes one wrapper per region', () => {
    expect(fs.readdirSync(site.regionsDir).sort()).toEqual([
      'blocks.astro',
      'nav.astro',
    ]);
    expect(
      fs.readFileSync(path.join(site.regionsDir, 'nav.astro'), 'utf8'),
    ).toContain('data-preview-region="nav"');
  });

  it('maps each normalized component id to its wrapper', () => {
    expect(
      wrappers.get(
        normalizeId(path.join(root, 'src/components/BlockList.astro')),
      ),
    ).toBe(posix(path.join(site.regionsDir, 'blocks.astro')));
  });
});

describe('findImages', () => {
  it('finds images in any folder, any extension case, and nothing else', () => {
    const found = findImages(path.join(root, 'src'))
      .map((file) => posix(path.relative(root, file)))
      .sort();
    expect(found).toEqual([
      'src/assets/nested/c.webp',
      'src/content/assets/a.png',
      'src/content/assets/b.JPG',
    ]);
  });
});

// Calls a Vite plugin hook with a fake plugin context.
type Hook = (this: unknown, ...args: unknown[]) => unknown;
const hook = (plugin: Plugin, name: 'resolveId' | 'load') =>
  plugin[name] as unknown as Hook;

describe('siteModule (virtual:preview-site)', () => {
  const plugin = siteModule(site);
  const source = hook(plugin, 'load').call({}, RESOLVED_ID) as string;
  const staticSource = hook(plugin, 'load').call(
    {},
    RESOLVED_STATIC_ID,
  ) as string;

  it('resolves only the virtual ids', () => {
    expect(hook(plugin, 'resolveId').call({}, VIRTUAL_ID)).toBe(RESOLVED_ID);
    expect(hook(plugin, 'resolveId').call({}, STATIC_ID)).toBe(
      RESOLVED_STATIC_ID,
    );
    expect(hook(plugin, 'resolveId').call({}, './other.ts')).toBeUndefined();
    expect(hook(plugin, 'load').call({}, '/some/file.ts')).toBeUndefined();
  });

  it('lists the site pages and the URL rules for the render route', () => {
    expect(source).toContain(
      "export const pages = { ...import.meta.glob('/src/pages/**/*.{astro,md,mdx,html}') };",
    );
    expect(staticSource).toContain(
      'export const urlRules = {"base":"/","trailingSlash":"ignore"};',
    );
    expect(source).toContain(
      'export { manifestDir, urlRules } from "virtual:preview-static";',
    );
  });

  it('imports every image, keyed by its project path', () => {
    expect(source).toMatch(/"src\/content\/assets\/a\.png": image\d/);
    expect(source).toMatch(/"src\/assets\/nested\/c\.webp": image\d/);
    expect(source).not.toContain('notes.txt');
  });

  it('exports the manifest folder, found relative to the bundle', () => {
    expect(staticSource).toContain(
      "export const manifestDir = bundleFolder('manifest', import.meta.url);",
    );
    expect(staticSource).not.toContain(posix(site.manifestDir));
  });

  it('imports the bundle folder helper from its own file', () => {
    expect(staticSource).toContain(
      `import { bundleFolder } from "${posix(path.join(import.meta.dirname, 'bundle-folder.ts'))}";`,
    );
  });

  it('has no CMS collections when the site has no content config', () => {
    expect(source).toContain('export const cmsCollections = undefined;');
  });

  it('re-exports the content config as CMS collections (flavor 2 stubs apply to it)', () => {
    const config = path.join(root, 'src/content.config.ts');
    const withConfig = hook(siteModule(site, config), 'load').call(
      {},
      RESOLVED_ID,
    ) as string;
    expect(withConfig).toContain(
      `export { collections as cmsCollections } from "${posix(config)}?preview-cms-schema";`,
    );
  });
});

// The routes an integration injects, as the resolved-routes hook gives them, with the preview's own among them.
const pagesFolder = path.join(root, 'src/fixture-pages');
const injectedRoutes = [
  {
    pattern: '/fixtures/sorted',
    type: 'page',
    origin: 'external',
    params: [],
    entrypoint: 'src/fixture-pages/sorted.astro',
  },
  {
    pattern: '/fixtures/[slug]',
    type: 'page',
    origin: 'external',
    params: ['slug'],
    entrypoint: pathToFileURL(path.join(pagesFolder, '[slug].astro')),
  },
  {
    pattern: '/fixtures/notes',
    type: 'page',
    origin: 'external',
    params: [],
    entrypoint: 'src/fixture-pages/notes.md',
  },
  {
    pattern: '/fixtures/helper',
    type: 'page',
    origin: 'external',
    params: [],
    entrypoint: 'src/fixture-pages/helper.ts',
  },
  {
    pattern: '/api/menu',
    type: 'endpoint',
    origin: 'external',
    params: [],
    entrypoint: 'src/api/menu.ts',
  },
  {
    pattern: '/__preview/anchor',
    type: 'page',
    origin: 'external',
    params: [],
    entrypoint: new URL('./render/renderers-anchor.astro', import.meta.url),
  },
  {
    pattern: '/__preview/render',
    type: 'endpoint',
    origin: 'external',
    params: [],
    entrypoint: new URL('./render-route.ts', import.meta.url),
  },
  {
    pattern: '/__dev/memory',
    type: 'page',
    origin: 'external',
    params: [],
    entrypoint: new URL('./dev/memory-route.astro', import.meta.url),
  },
  {
    pattern: '/',
    type: 'page',
    origin: 'project',
    params: [],
    entrypoint: 'src/pages/index.astro',
  },
];

describe('injectedPages', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the injected pages (.astro, .md, .mdx) and leaves out the preview, endpoints, file routes and other files', () => {
    expect(injectedPages(injectedRoutes, root, () => true)).toStrictEqual([
      {
        component: 'src/fixture-pages/sorted.astro',
        file: posix(path.join(pagesFolder, 'sorted.astro')),
      },
      {
        component: 'src/fixture-pages/[slug].astro',
        file: posix(path.join(pagesFolder, '[slug].astro')),
      },
      {
        component: 'src/fixture-pages/notes.md',
        file: posix(path.join(pagesFolder, 'notes.md')),
      },
    ]);
  });

  it('leaves out an injected page whose file does not exist', () => {
    const exists = (file: string) => !file.endsWith('notes.md');
    expect(
      injectedPages(injectedRoutes, root, exists, vi.fn()).map(
        (page) => page.component,
      ),
    ).toStrictEqual([
      'src/fixture-pages/sorted.astro',
      'src/fixture-pages/[slug].astro',
    ]);
  });

  it('logs one line naming the route pattern for an injected page whose file does not exist', () => {
    const warn = vi.fn();
    const exists = (file: string) => !file.endsWith('notes.md');
    injectedPages(injectedRoutes, root, exists, warn);
    expect(warn.mock.calls).toStrictEqual([
      [
        'injected page /fixtures/notes is skipped: src/fixture-pages/notes.md does not exist',
      ],
    ]);
  });

  it('logs nothing when every injected page exists', () => {
    const warn = vi.fn();
    injectedPages(injectedRoutes, root, () => true, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('checks the disk and warns on the console by default: a site without the files has no injected page', () => {
    const empty = path.join(tmp, 'no-files-site');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(injectedPages(injectedRoutes, empty)).toStrictEqual([]);
    // The [slug] page is a file URL under the other site, so its name is relative to this site: ../site/…
    expect(warn.mock.calls).toStrictEqual([
      [
        'injected page /fixtures/sorted is skipped: src/fixture-pages/sorted.astro does not exist',
      ],
      [
        'injected page /fixtures/[slug] is skipped: ../site/src/fixture-pages/[slug].astro does not exist',
      ],
      [
        'injected page /fixtures/notes is skipped: src/fixture-pages/notes.md does not exist',
      ],
    ]);
  });
});

// A page route of the given entrypoint, as the resolved-routes hook gives it.
const pageRoute = (entrypoint: string) => ({
  pattern: '/fixtures/x',
  type: 'page',
  origin: 'external',
  params: [],
  entrypoint,
});

// The virtual module of the site, with these injected pages.
const moduleWith = (pages: InjectedPage[]): string =>
  hook(
    siteModule(site, undefined, undefined, undefined, () => pages),
    'load',
  ).call({}, RESOLVED_ID) as string;

describe('jsString', () => {
  it.each([
    'a"b',
    "a'b",
    'a\\b',
    'line\nbreak',
    'separators\u2028\u2029',
    '</script>*/',
  ])('writes %s as a literal that reads back as the same text', (value) => {
    const literal = jsString(value);
    expect(literal).not.toMatch(/[<>\u2028\u2029]/);
    expect(vm.runInNewContext(literal)).toBe(value);
  });
});

describe('a hostile page path in the virtual module', () => {
  // Quotes, a comment end, a line break, a separator, markup, and a statement that would run if the literal ended.
  const hostile =
    'src/fixture-pages/x"\n*/\u2028</script>";globalThis.pwned = 1; //.astro';

  it('stays inside its string literals: the module has the statements of one with a safe path', () => {
    const [safe] = injectedPages(
      [pageRoute('src/fixture-pages/sorted.astro')],
      root,
      () => true,
    );
    const [page] = injectedPages([pageRoute(hostile)], root, () => true);
    const source = moduleWith([page!]);
    expect(parseAst(source).body).toHaveLength(
      parseAst(moduleWith([safe!])).body.length,
    );
    expect(source).not.toMatch(/[\u2028\u2029]|<\/script>/);
  });

  it('keys the page and imports it under the path itself, read back from the literal', () => {
    const [page] = injectedPages([pageRoute(hostile)], root, () => true);
    const key = `/${page!.component}`;
    expect(vm.runInNewContext(jsString(key))).toBe(key);
    expect(vm.runInNewContext(jsString(page!.file))).toBe(page!.file);
    expect(moduleWith([page!])).toContain(
      `${jsString(key)}: () => import(${jsString(page!.file)})`,
    );
  });
});

describe('the pages of site integrations in the virtual module', () => {
  it('imports each injected page under its route component, and no route of the preview', async () => {
    fs.mkdirSync(pagesFolder, { recursive: true });
    for (const file of ['sorted.astro', '[slug].astro', 'notes.md'])
      fs.writeFileSync(path.join(pagesFolder, file), '');
    const integration = previewRenderServer(site, siteAstro);
    const routesResolved = integration.hooks[
      'astro:routes:resolved'
    ] as unknown as (options: object) => void;
    routesResolved({ routes: injectedRoutes });
    const setup = integration.hooks['astro:config:setup'] as unknown as (
      options: object,
    ) => Promise<void>;
    const updateConfig = vi.fn();
    await setup({
      addMiddleware: vi.fn(),
      injectRoute: vi.fn(),
      injectScript: vi.fn(),
      updateConfig,
    });

    const plugins = updateConfig.mock.calls[0]![0].vite!.plugins as Plugin[];
    const regions = plugins.find(
      (plugin) => plugin.name === 'preview-render-server:regions',
    )!;
    const source = hook(regions, 'load').call({}, RESOLVED_ID) as string;
    const entry = (file: string) => posix(path.join(pagesFolder, file));
    expect(source).toContain(
      `export const pages = { ...import.meta.glob('/src/pages/**/*.{astro,md,mdx,html}'), "/src/fixture-pages/sorted.astro": () => import("${entry('sorted.astro')}"), "/src/fixture-pages/[slug].astro": () => import("${entry('[slug].astro')}"), "/src/fixture-pages/notes.md": () => import("${entry('notes.md')}") };`,
    );
    expect(source).not.toMatch(/__preview|__dev|helper|api\/menu/);
  });

  it('warns through the logger of the routes hook for an injected page that is missing', () => {
    const warn = vi.fn();
    const routesResolved = previewRenderServer(site, siteAstro).hooks[
      'astro:routes:resolved'
    ] as unknown as (options: object) => void;
    routesResolved({
      routes: [pageRoute('src/fixture-pages/gone.astro')],
      logger: { warn },
    });
    expect(warn.mock.calls).toStrictEqual([
      [
        'injected page /fixtures/x is skipped: src/fixture-pages/gone.astro does not exist',
      ],
    ]);
  });
});

describe('regionWrappers', () => {
  const component = posix(path.join(root, 'src/components/BlockList.astro'));
  const wrapper = posix(path.join(site.regionsDir, 'blocks.astro'));
  const plugin = regionWrappers(new Map([[normalizeId(component), wrapper]]));
  const context = {
    resolve: vi.fn(async (source: string) => ({
      id: source.startsWith('/') ? source : component,
    })),
  };
  const resolveId = (source: string, importer: string | undefined) =>
    hook(plugin, 'resolveId').call(context, source, importer, {});

  it('runs before other resolvers', () => {
    expect(plugin.enforce).toBe('pre');
  });

  it("redirects a page's import of a region component to its wrapper", async () => {
    expect(
      await resolveId(
        '../components/BlockList.astro',
        posix(path.join(root, 'src/pages/index.astro')),
      ),
    ).toBe(wrapper);
  });

  it("leaves the wrapper's own import and the render route's import alone", async () => {
    expect(await resolveId(component, wrapper)).toBeUndefined();
    expect(await resolveId(component, RESOLVED_ID)).toBeUndefined();
  });

  it('ignores other files and imports without an importer', async () => {
    expect(
      await resolveId(
        './styles.css',
        posix(path.join(root, 'src/pages/index.astro')),
      ),
    ).toBeUndefined();
    expect(
      await resolveId(
        '/other/Card.astro',
        posix(path.join(root, 'src/pages/index.astro')),
      ),
    ).toBeUndefined();
    expect(
      await resolveId('../components/BlockList.astro', undefined),
    ).toBeUndefined();
  });
});

describe('previewRenderServer', () => {
  it('adds the routes, the bridge script and the Vite plugins', async () => {
    const injectRoute = vi.fn();
    const injectScript = vi.fn();
    const updateConfig = vi.fn();
    const addMiddleware = vi.fn();
    const integration = previewRenderServer(site, siteAstro);
    const setup = integration.hooks['astro:config:setup'] as unknown as (
      options: object,
    ) => Promise<void>;

    await setup({
      addMiddleware,
      injectRoute,
      injectScript,
      updateConfig,
    });

    expect(integration.name).toBe('preview-render-server');
    expect(
      addMiddleware.mock.calls.map(([added]) => [
        added.order,
        existsSync(added.entrypoint),
        path.basename(fileURLToPath(added.entrypoint)),
      ]),
    ).toEqual([['pre', true, 'render-error-middleware.ts']]);
    expect(
      injectRoute.mock.calls.map(([route]) => [route.pattern, route.prerender]),
    ).toEqual([
      ['/__preview/anchor', false],
      ['/__preview/render', false],
      ['/__preview/validate', false],
      ['/__preview/warm', false],
      ['/__preview/addresses', false],
      ['/__preview/config', false],
    ]);
    expect(injectScript).toHaveBeenCalledExactlyOnceWith(
      'page',
      expect.stringMatching(
        /^import \{ startBridge \} from ".*\/client\/bridge\.ts"; startBridge\(window, window\.fetch\.bind\(window\)\);$/,
      ),
    );
    const plugins = updateConfig.mock.calls[0]![0].vite!.plugins as Plugin[];
    expect(plugins.map((plugin) => plugin.name)).toEqual([
      'preview-render-server:regions',
      'preview-render-server:region-wrappers',
      'preview-render-server:content-import-rewrite',
      'preview-render-server:image-service',
      'preview-render-server:data-modules',
      'preview-render-server:server-only-tripwire',
      'preview-render-server:middleware-probe',
      'preview-render-server:cms-adapter',
      'preview-render-server:draft-markdown',
    ]);
  });
});

describe('previewRenderServer hooks', () => {
  type Hook = (options: object) => unknown;
  // Its own manifest folder, so the writes don't touch the other tests' site.
  const hookSite: ResolvedSiteConfig = {
    ...site,
    manifestDir: path.join(tmp, '.build/hooks-manifest'),
  };
  const hooksOf = (target: ResolvedSiteConfig) =>
    previewRenderServer(target, siteAstro).hooks as unknown as Record<
      string,
      Hook
    >;
  const manifest = (name: string) =>
    JSON.parse(
      fs.readFileSync(path.join(hookSite.manifestDir, name), 'utf8'),
    ) as unknown;

  it('writes routes.json from the routes Astro resolved, once the build is done', () => {
    // Same integration instance for both hooks: the routes are kept in it.
    const integration = hooksOf(hookSite);
    integration['astro:routes:resolved']!({ routes: [] });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('routes.json')).toEqual([]);
  });

  it('writes documents.json and code-languages.json when the build is done', () => {
    const integration = hooksOf(hookSite);
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    const warn = vi.fn();
    integration['astro:build:done']!({ logger: { warn } });
    expect(manifest('documents.json')).toEqual([]);
    expect(manifest('code-languages.json')).toHaveProperty('languages');
    expect(warn).not.toHaveBeenCalled();
  });

  it('writes bundle.json with the bundle id, the protocol and schema versions and no commit outside git', () => {
    const integration = previewRenderServer(hookSite, siteAstro, 'test-bundle')
      .hooks as unknown as Record<string, Hook>;
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(bundleJsonSchema.parse(manifest('bundle.json'))).toEqual({
      bundleId: 'test-bundle',
      siteCommit: null,
      protocolVersion: PROTOCOL_VERSION,
      schemaVersion: SCHEMA_VERSION,
      astroVersion: '7.3.1',
      builtAt: expect.any(String),
    });
  });

  it('records the site of the Astro config in bundle.json, when the site sets one', () => {
    const integration = previewRenderServer(hookSite, siteAstro, 'site-bundle')
      .hooks as unknown as Record<string, Hook>;
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
        base: '/',
        trailingSlash: 'ignore',
        site: 'https://example.com/',
      },
    });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('bundle.json')).toStrictEqual({
      bundleId: 'site-bundle',
      siteCommit: null,
      protocolVersion: PROTOCOL_VERSION,
      schemaVersion: SCHEMA_VERSION,
      astroVersion: '7.3.1',
      builtAt: expect.any(String),
      site: 'https://example.com/',
    });
  });

  it('leaves site out of bundle.json when the Astro config has none', () => {
    const integration = previewRenderServer(
      hookSite,
      siteAstro,
      'no-site-bundle',
    ).hooks as unknown as Record<string, Hook>;
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('bundle.json')).not.toHaveProperty('site');
  });

  it('records the base of the Astro config in bundle.json, only for a site not at the root', () => {
    const integration = previewRenderServer(hookSite, siteAstro, 'base-bundle')
      .hooks as unknown as Record<string, Hook>;
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
        base: '/docs',
        trailingSlash: 'ignore',
      },
    });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('bundle.json')).toMatchObject({ base: '/docs' });
  });

  it.each([
    ['always', 'always'],
    ['never', undefined],
    ['ignore', undefined],
  ])(
    'records trailingSlash in bundle.json only when it is always: %s',
    (trailingSlash, recorded) => {
      const integration = previewRenderServer(
        hookSite,
        siteAstro,
        'slash-bundle',
      ).hooks as unknown as Record<string, Hook>;
      integration['astro:config:done']!({
        config: {
          cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
          base: '/',
          trailingSlash,
        },
      });
      integration['astro:build:done']!({ logger: { warn: vi.fn() } });
      const bundle = bundleJsonSchema.parse(manifest('bundle.json'));
      expect(bundle.trailingSlash).toBe(recorded);
      expect('trailingSlash' in bundle).toBe(recorded !== undefined);
    },
  );

  it('lists the images under src/ in path order, relative to the site root', () => {
    const integration = hooksOf(hookSite);
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    // The fixture images hold the same bytes, so they share a hash.
    const hash = revisionOf(PIXEL);
    expect(manifest('images.json')).toEqual([
      { path: 'src/assets/nested/c.webp', hash },
      { path: 'src/content/assets/a.png', hash },
      { path: 'src/content/assets/b.JPG', hash },
    ]);
  });

  it('passes the site buildTimeFields on to documents.json', () => {
    const cacheDir = path.join(tmp, 'build-time-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'data-store.json'),
      stringify(
        new Map([
          [
            'authors',
            new Map([
              ['ana', { id: 'ana', filePath: 'src/content/authors/ana.json' }],
            ]),
          ],
        ]),
      ),
    );
    const integration = hooksOf({
      ...hookSite,
      buildTimeFields: { 'authors/ana': ['name'] },
    });
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cacheDir)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('documents.json')).toEqual([
      expect.objectContaining({
        key: 'authors/ana',
        buildTime: true,
        buildTimeFields: ['name'],
      }),
    ]);
  });

  it('passes the site readOnlyCollections on to documents.json', () => {
    const cacheDir = path.join(tmp, 'read-only-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'data-store.json'),
      stringify(
        new Map([
          [
            'authors',
            new Map([
              ['ana', { id: 'ana', filePath: 'src/content/authors/ana.json' }],
            ]),
          ],
        ]),
      ),
    );
    const integration = hooksOf({
      ...hookSite,
      readOnlyCollections: ['authors'],
    });
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cacheDir)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    integration['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(manifest('documents.json')).toEqual([
      expect.objectContaining({ key: 'authors/ana', editable: false }),
    ]);
  });

  it("adds the site's settings file to the site config, and writes it with its warnings to settings.json", () => {
    const cacheDir = path.join(tmp, 'settings-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'data-store.json'),
      stringify(
        new Map([
          [
            'authors',
            new Map([
              ['ana', { id: 'ana', filePath: 'src/content/authors/ana.json' }],
            ]),
          ],
        ]),
      ),
    );
    const settings = {
      collections: { authors: { readOnly: true }, team: { fixed: true } },
      buildTimeFields: { 'authors/ana': ['name'] },
      extraLanguages: ['zig'],
    };
    const target = {
      ...hookSite,
      manifestDir: path.join(tmp, '.build/settings-manifest'),
      extraLanguages: ['zig'],
    };
    const read = (name: string) =>
      JSON.parse(
        fs.readFileSync(path.join(target.manifestDir, name), 'utf8'),
      ) as unknown;
    const hooks = previewRenderServer(target, siteAstro, 'settings-bundle', {
      settings,
      warnings: ['anangke.json: from the read'],
    }).hooks as unknown as Record<string, Hook>;
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cacheDir)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    const warn = vi.fn();
    fs.mkdirSync(target.manifestDir, { recursive: true });
    hooks['astro:build:done']!({ logger: { warn } });
    const warnings = [
      'anangke.json: from the read',
      'anangke.json: extraLanguages "zig" is also set in the preview site config, which wins',
      'anangke.json: collections.authors matches no collection',
      'anangke.json: collections.team matches no collection',
    ];
    expect(read('settings.json')).toEqual({ settings, warnings });
    expect(warn.mock.calls.map(([message]) => message)).toEqual(warnings);
    expect(read('documents.json')).toEqual([
      expect.objectContaining({
        key: 'authors/ana',
        editable: false,
        buildTime: true,
        buildTimeFields: ['name'],
      }),
    ]);
    expect(read('build-time.json')).toEqual({ 'authors/ana': ['name'] });
  });

  it.each([
    ['the preview site config', 'config'],
    ["the site's settings file", 'file'],
  ])(
    'makes the documents of a data folder read-only when %s says so',
    (_name, from) => {
      const siteRoot = path.join(tmp, `data-folder-${from}`);
      fs.mkdirSync(path.join(siteRoot, 'src/data'), { recursive: true });
      fs.writeFileSync(path.join(siteRoot, 'src/data/menu.json'), '{}');
      const manifestDir = path.join(siteRoot, 'manifest');
      fs.mkdirSync(manifestDir, { recursive: true });
      const names = ['data:src/data', 'data:src/nope'];
      const hooks = previewRenderServer(
        {
          ...hookSite,
          root: siteRoot,
          manifestDir,
          buildTimeFields: { 'data:src/data/menu.json': ['*'] },
          ...(from === 'config' ? { readOnlyCollections: names } : {}),
        },
        siteAstro,
        'data-folder',
        from === 'file'
          ? {
              settings: {
                collections: Object.fromEntries(
                  names.map((name) => [name, { readOnly: true }]),
                ),
              },
              warnings: [],
            }
          : undefined,
      ).hooks as unknown as Record<string, Hook>;
      const warn = vi.fn();
      hooks['astro:build:done']!({ logger: { warn } });
      expect(
        JSON.parse(
          fs.readFileSync(path.join(manifestDir, 'documents.json'), 'utf8'),
        ),
      ).toEqual([
        expect.objectContaining({
          key: 'data:src/data/menu.json',
          editable: false,
        }),
      ]);
      expect(warn.mock.calls.map(([message]) => message)).toEqual([
        from === 'config'
          ? 'readOnlyCollections lists "data:src/nope", which is not a collection of the build'
          : 'anangke.json: collections.data:src/nope matches no collection; the nearest is "data:src/data"',
      ]);
    },
  );

  it('reads the settings file of the site folder itself, and writes no settings.json without one', () => {
    const run = (folder: string, settingsFile?: string) => {
      const siteRoot = path.join(tmp, folder);
      fs.mkdirSync(siteRoot, { recursive: true });
      if (settingsFile !== undefined)
        fs.writeFileSync(path.join(siteRoot, 'anangke.json'), settingsFile);
      const manifestDir = path.join(siteRoot, 'manifest');
      fs.mkdirSync(manifestDir, { recursive: true });
      hooksOf({ ...hookSite, root: siteRoot, manifestDir })[
        'astro:build:done'
      ]!({ logger: { warn: vi.fn() } });
      return path.join(manifestDir, 'settings.json');
    };
    const written = run('own-settings', '{"version":1,"reload":[]}');
    expect(JSON.parse(fs.readFileSync(written, 'utf8'))).toEqual({
      settings: { reload: [] },
      warnings: [],
    });
    expect(fs.existsSync(run('no-settings'))).toBe(false);
  });

  it('fails the build when the manifests cannot be written, and names the cause', () => {
    const blocked = path.join(tmp, 'blocked');
    fs.writeFileSync(blocked, '');
    expect(() =>
      hooksOf({ ...hookSite, manifestDir: path.join(blocked, 'manifest') })[
        'astro:build:done'
      ]!({ logger: { warn: vi.fn() } }),
    ).toThrow(/^documents\.json not written: \S/);
  });

  it('fails the build, naming the file, when a buildTimeFields file is missing', () => {
    const cacheDir = path.join(tmp, 'missing-file-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'data-store.json'),
      stringify(new Map()),
    );
    const integration = hooksOf({
      ...hookSite,
      buildTimeFields: { 'data:src/config/config.json': ['name'] },
    });
    integration['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cacheDir)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    expect(() =>
      integration['astro:build:done']!({ logger: { warn: vi.fn() } }),
    ).toThrow(
      new Error(
        `documents.json not written: ENOENT: no such file or directory, open '${path.join(root, 'src/config/config.json')}'`,
      ),
    );
  });
});

describe('clearBundle', () => {
  it('removes everything in the folder, nested folders included', () => {
    const dir = path.join(tmp, `clear-${extraCount++}`);
    fs.mkdirSync(path.join(dir, 'server', 'chunks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'server', 'chunks', 'a.mjs'), 'a');
    fs.writeFileSync(path.join(dir, 'old.txt'), 'old');
    clearBundle(dir);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('leaves a missing folder alone', () => {
    const dir = path.join(tmp, `clear-${extraCount++}`);
    clearBundle(dir);
    expect(fs.existsSync(dir)).toBe(false);
  });
});

// -- Mutation-testing additions ---------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.resolve(here, '../test/fixtures');
let extraCount = 0;
/** A fresh output folder set, so one test's manifests never reach another's. */
function outputs(): Pick<
  ResolvedSiteConfig,
  'outDir' | 'regionsDir' | 'manifestDir'
> {
  const base = path.join(tmp, `out${extraCount++}`);
  return {
    outDir: path.join(base, 'site'),
    regionsDir: path.join(base, 'regions'),
    manifestDir: path.join(base, 'manifest'),
  };
}
const runSetup = async (target: ResolvedSiteConfig) => {
  const injectRoute = vi.fn();
  const injectScript = vi.fn();
  const updateConfig = vi.fn();
  const integration = previewRenderServer(target, siteAstro);
  const hooks = integration.hooks as unknown as Record<
    string,
    (options: object) => unknown
  >;
  const warn = vi.fn();
  await hooks['astro:config:setup']!({
    injectRoute,
    addMiddleware: vi.fn(),
    injectScript,
    updateConfig,
    logger: { warn },
  });
  const plugins = updateConfig.mock.calls[0]![0].vite!.plugins as Plugin[];
  return {
    integration,
    hooks,
    injectRoute,
    injectScript,
    plugins,
    updateConfig,
    warn,
  };
};

describe('the middleware notice', () => {
  const noticeSite: ResolvedSiteConfig = {
    ...site,
    manifestDir: path.join(tmp, '.build/notice-manifest'),
  };
  const ownMiddlewareFile = path.join(noticeSite.root, 'src', 'middleware');
  // Runs the probe's end-of-build check once per build environment, for a site with or without its own middleware,
  // then the build's end, and returns the logger's warn spy.
  const buildWith = async (environments: number, siteMiddleware: boolean) => {
    const { hooks, plugins } = await runSetup(noticeSite);
    const probe = plugins.find(
      (plugin) => plugin.name === 'preview-render-server:middleware-probe',
    )!;
    const buildEnd = probe.buildEnd as unknown as (
      this: unknown,
    ) => Promise<void>;
    const context = {
      resolve: async (source: string) =>
        siteMiddleware && source === ownMiddlewareFile
          ? { id: `${ownMiddlewareFile}.ts` }
          : null,
      getModuleInfo: () => null,
    };
    for (let i = 0; i < environments; i++) await buildEnd.call(context);
    const warn = vi.fn();
    hooks['astro:build:done']!({ logger: { warn } });
    return warn;
  };

  it('warns once, with the notice, when the site has middleware of its own', async () => {
    const warn = await buildWith(1, true);
    expect(warn.mock.calls).toStrictEqual([[MIDDLEWARE_WARNING]]);
  });

  it('warns once, however many build environments reported it', async () => {
    const warn = await buildWith(2, true);
    expect(warn.mock.calls).toStrictEqual([[MIDDLEWARE_WARNING]]);
  });

  it('logs no notice for a site with no middleware', async () => {
    const warn = await buildWith(1, false);
    expect(warn.mock.calls).toStrictEqual([]);
  });

  it("logs no notice for the preview's own render-error middleware", async () => {
    const { hooks, plugins } = await runSetup(noticeSite);
    const probe = plugins.find(
      (plugin) => plugin.name === 'preview-render-server:middleware-probe',
    )!;
    const buildEnd = probe.buildEnd as unknown as (
      this: unknown,
    ) => Promise<void>;
    const ownFile = fileURLToPath(
      new URL('./render-error-middleware.ts', import.meta.url),
    );
    await buildEnd.call({
      resolve: async (source: string) =>
        source === 'virtual:astro:middleware'
          ? { id: '\0virtual:astro:middleware' }
          : null,
      getModuleInfo: () => ({ importedIds: [ownFile] }),
    });
    const warn = vi.fn();
    hooks['astro:build:done']!({ logger: { warn } });
    expect(warn.mock.calls).toStrictEqual([]);
  });
});

describe('findAstroConfig', () => {
  const siteWith = (...files: string[]) => {
    const dir = path.join(tmp, `astro-config-${extraCount++}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(dir, file), '');
    return dir;
  };

  it('finds none in a site without one', () => {
    expect(findAstroConfig(siteWith('package.json'))).toBeUndefined();
    expect(
      findAstroConfig(
        siteWith('astro.config.cjs', 'astro.config.json', 'astro.config'),
      ),
    ).toBeUndefined();
  });

  it.each(['mjs', 'js', 'ts', 'mts'])('finds astro.config.%s', (ext) => {
    const dir = siteWith(`astro.config.${ext}`);
    expect(findAstroConfig(dir)).toBe(path.join(dir, `astro.config.${ext}`));
  });

  it('prefers .mjs, then .js, then .ts, then .mts', () => {
    expect(
      findAstroConfig(
        siteWith(
          'astro.config.mts',
          'astro.config.ts',
          'astro.config.js',
          'astro.config.mjs',
        ),
      ),
    ).toMatch(/astro\.config\.mjs$/);
    expect(
      findAstroConfig(
        siteWith('astro.config.mts', 'astro.config.ts', 'astro.config.js'),
      ),
    ).toMatch(/astro\.config\.js$/);
    expect(
      findAstroConfig(siteWith('astro.config.mts', 'astro.config.ts')),
    ).toMatch(/astro\.config\.ts$/);
  });
});

describe('findImages details', () => {
  it.each(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'tiff', 'apng'])(
    'finds .%s in any case',
    (ext) => {
      const dir = path.join(tmp, `images-${ext}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `a.${ext}`), '');
      fs.writeFileSync(path.join(dir, `b.${ext.toUpperCase()}`), '');
      expect(
        findImages(dir)
          .map((file) => path.basename(file))
          .sort(),
      ).toEqual([`a.${ext}`, `b.${ext.toUpperCase()}`]);
    },
  );

  it('skips other extensions, folders named like images, and files without an extension', () => {
    const dir = path.join(tmp, 'images-skip');
    fs.mkdirSync(path.join(dir, 'folder.png'), { recursive: true });
    for (const file of [
      'a.tif',
      'b.bmp',
      'c.png.txt',
      'png',
      '.png',
      'd.pngx',
      'e.xpng',
    ])
      fs.writeFileSync(path.join(dir, file), '');
    expect(findImages(dir).map((file) => path.basename(file))).toEqual([]);
  });

  it('gives full paths, also from nested folders', () => {
    const dir = path.join(tmp, 'images-nested');
    fs.mkdirSync(path.join(dir, 'a/b'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'a/b/c.png'), '');
    expect(findImages(dir)).toEqual([path.join(dir, 'a/b/c.png')]);
  });
});

describe('the pictures a build imports', () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"></svg>';
  const SPRITE = '<svg xmlns="http://www.w3.org/2000/svg"><symbol/></svg>';

  const siteWith = (files: Record<string, string | Buffer>) => {
    const root = path.join(tmp, `pictures-${extraCount++}`);
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    return root;
  };
  const imagesOf = (manifestDir: string) =>
    (
      JSON.parse(
        fs.readFileSync(path.join(manifestDir, 'images.json'), 'utf8'),
      ) as Array<{ path: string }>
    ).map((record) => record.path);
  /** Runs a build's hooks around the content store `store`, when there is one. */
  const built = async (
    root: string,
    store?: Map<string, unknown>,
    astro: SiteAstro = siteAstro,
  ) => {
    const out = outputs();
    const cacheDir = path.join(out.manifestDir, '..', 'cache');
    if (store !== undefined) {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(
        path.join(cacheDir, 'data-store.json'),
        stringify(store),
      );
    }
    const hooks = previewRenderServer({ ...site, ...out, root }, astro)
      .hooks as unknown as Record<string, Hook>;
    hooks['astro:config:done']!({
      config: {
        cacheDir: pathToFileURL(`${cacheDir}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    const warn = vi.fn();
    await hooks['astro:build:start']!({ logger: { warn } });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    return { images: imagesOf(out.manifestDir), warn };
  };

  it('takes every other picture, and of the SVGs those an entry or its body names', async () => {
    const root = siteWith({
      'src/assets/by-data.svg': SVG,
      'src/assets/by body.svg': SVG,
      'src/assets/spare.svg': SVG,
      'src/assets/spare.png': PIXEL,
    });
    const { images } = await built(
      root,
      new Map([
        [
          'notes',
          new Map([
            [
              'one',
              {
                id: 'one',
                data: { seal: '__ASTRO_IMAGE_../../assets/by-data.svg' },
                body: '![seal](../../assets/by%20body.svg)',
              },
            ],
          ]),
        ],
      ]),
    );
    expect(images).toStrictEqual([
      'src/assets/by body.svg',
      'src/assets/by-data.svg',
      'src/assets/spare.png',
    ]);
  });

  it.each<[string, Record<string, string>]>([
    ['has none of the files of the check', {}],
    [
      'has no such function in its module',
      { 'dist/assets/utils/index.js': 'export const measure = () => {};' },
    ],
  ])(
    'leaves no picture out and says so in one line when the Astro %s',
    async (_case, files) => {
      const packageRoot = siteWith({
        'package.json': '{"type":"module"}',
        ...files,
      });
      const root = siteWith({ 'src/assets/broken.png': 'not a picture' });
      const { images, warn } = await built(root, undefined, {
        ...siteAstro,
        packageRoot,
      });
      expect(images).toStrictEqual(['src/assets/broken.png']);
      expect(warn.mock.calls).toStrictEqual([
        [expect.stringContaining('are not checked before the build')],
      ]);
    },
  );

  it('takes every SVG when the site has collections and no content store', async () => {
    const root = siteWith({
      'src/content.config.ts': 'export const collections = {};',
      'src/assets/spare.svg': SVG,
    });
    expect((await built(root)).images).toStrictEqual(['src/assets/spare.svg']);
  });

  it('reads the data files, and names once a picture Astro cannot read, only when content names it', async () => {
    const root = siteWith({
      'src/pages/index.astro':
        "---\nimport data from '../data/site.json';\nimport loose from '../data/loose.json';\n---\n",
      'src/data/site.json': JSON.stringify({
        badge: '../assets/badge.svg',
        legend: '../assets/sprite.svg',
      }),
      // Not JSON: its text is read as it is.
      'src/data/loose.json': '// ../assets/loose.svg',
      'src/assets/badge.svg': SVG,
      'src/assets/loose.svg': SVG,
      'src/assets/sprite.svg': SPRITE,
      'src/assets/unnamed-sprite.svg': SPRITE,
    });
    const out = outputs();
    const { hooks, plugins } = await runSetup({ ...site, ...out, root });
    const warn = vi.fn();
    await hooks['astro:build:start']!({ logger: { warn } });
    expect(warn.mock.calls).toStrictEqual([
      [
        '"src/assets/sprite.svg" is left out of the preview: Astro cannot read it as a picture',
      ],
    ]);
    const module = hook(
      plugins.find(
        (plugin) => plugin.name === 'preview-render-server:regions',
      )!,
      'load',
    ).call({}, RESOLVED_ID) as string;
    expect(
      [...module.matchAll(/"(src\/assets\/[^"]+)": image\d/g)]
        .map((match) => match[1])
        .sort(),
    ).toStrictEqual(['src/assets/badge.svg', 'src/assets/loose.svg']);
  });
});

describe('writeRegionWrappers details', () => {
  it('creates the folder, handles no regions and writes exact wrapper files', () => {
    const out = outputs();
    expect(
      writeRegionWrappers({ root, regions: {}, regionsDir: out.regionsDir })
        .size,
    ).toBe(0);
    expect(fs.existsSync(out.regionsDir)).toBe(true);
    const wrappers = writeRegionWrappers({
      root,
      regions: { nav: { component: 'src/components/Nav.astro' } },
      regionsDir: out.regionsDir,
    });
    const component = path.resolve(root, 'src/components/Nav.astro');
    expect(
      fs.readFileSync(path.join(out.regionsDir, 'nav.astro'), 'utf8'),
    ).toBe(wrapperSource('nav', component));
    expect([...wrappers]).toEqual([
      [normalizeId(component), posix(path.join(out.regionsDir, 'nav.astro'))],
    ]);
  });
});

describe('writeRegionWrappers nested names', () => {
  it('creates the folder of a region name that contains a slash', () => {
    const out = outputs();
    writeRegionWrappers({
      root,
      regions: { 'landing/hero': { component: 'src/components/Nav.astro' } },
      regionsDir: out.regionsDir,
    });
    expect(fs.existsSync(path.join(out.regionsDir, 'landing/hero.astro'))).toBe(
      true,
    );
  });
});

describe('regionWrappers details', () => {
  const component = posix(path.join(root, 'src/components/Nav.astro'));
  const wrapper = posix(path.join(tmp, 'regions-x/nav.astro'));
  const make = () =>
    regionWrappers(new Map([[normalizeId(component), wrapper]]));
  const call = (plugin: Plugin, resolve: unknown, ...args: unknown[]) =>
    hook(plugin, 'resolveId').call({ resolve }, ...args);

  it('is named', () => {
    expect(make().name).toBe('preview-render-server:region-wrappers');
  });

  it('resolves the import with skipSelf and the options it got', async () => {
    const resolve = vi.fn(async () => ({ id: component }));
    expect(
      await call(
        make(),
        resolve,
        '../Nav.astro',
        '/site/src/pages/index.astro',
        { ssr: true },
      ),
    ).toBe(wrapper);
    expect(resolve).toHaveBeenCalledExactlyOnceWith(
      '../Nav.astro',
      '/site/src/pages/index.astro',
      { ssr: true, skipSelf: true },
    );
  });

  it('recognizes the wrapper as importer whatever its spelling', async () => {
    const resolve = vi.fn(async () => ({ id: component }));
    expect(
      await call(
        make(),
        resolve,
        './Nav.astro',
        `${wrapper.toUpperCase().replaceAll('/', '\\')}?x`,
        {},
      ),
    ).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('only looks at .astro imports', async () => {
    for (const source of [
      './Nav.astro?raw',
      './Nav.ts',
      './Nav.astro.css',
      'astro',
    ]) {
      const resolve = vi.fn(async () => ({ id: component }));
      expect(
        await call(make(), resolve, source, '/site/src/pages/index.astro', {}),
      ).toBeUndefined();
      expect(resolve).not.toHaveBeenCalled();
    }
  });

  it('does nothing when the import cannot be resolved or is not a region', async () => {
    expect(
      await call(
        make(),
        async () => null,
        './Nav.astro',
        '/site/src/pages/index.astro',
        {},
      ),
    ).toBeUndefined();
    expect(
      await call(
        make(),
        async () => ({ id: '/site/src/components/Other.astro' }),
        './Other.astro',
        '/site/src/pages/index.astro',
        {},
      ),
    ).toBeUndefined();
  });

  it('matches the resolved file whatever its case or query', async () => {
    const resolved = `${component.toUpperCase()}?astro`;
    expect(
      await call(
        make(),
        async () => ({ id: resolved }),
        './Nav.astro',
        '/site/src/pages/index.astro',
        {},
      ),
    ).toBe(wrapper);
  });
});

describe('normalizeId details', () => {
  it('keeps text after a second question mark out and handles ids without a query', () => {
    expect(normalizeId('/A/B.ts')).toBe('/a/b.ts');
    expect(normalizeId('/A/B.ts?x?y')).toBe('/a/b.ts');
    expect(normalizeId('a\\b\\c')).toBe('a/b/c');
    expect(normalizeId('?only')).toBe('');
  });
});

describe('siteModule details', () => {
  const miniRoot = path.join(tmp, 'mini');
  fs.mkdirSync(path.join(miniRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(miniRoot, 'src/a.png'), '');
  const mini = { root: miniRoot };
  const quoted = (p: string) => JSON.stringify(posix(p));
  const load = (
    ...args: Parameters<typeof siteModule> extends [infer _, ...infer R]
      ? R
      : never
  ) =>
    (
      hook(siteModule(mini, ...args), 'load').call({}, RESOLVED_ID) as string
    ).split('\n');
  const common = [
    'export { manifestDir, urlRules } from "virtual:preview-static";',
    "export const pages = { ...import.meta.glob('/src/pages/**/*.{astro,md,mdx,html}') };",
  ];
  const head = [
    `import image0 from ${quoted(path.join(miniRoot, 'src/a.png'))};`,
    'export const images = { "src/a.png": image0 };',
  ];

  it('generates exactly these lines, in this order, without config files', () => {
    expect(load()).toEqual([
      ...head,
      ...common,
      'export const cmsCollections = undefined;',
    ]);
  });

  it('never imports the astro config, even with a content config and an astro config', () => {
    const astroConfig = path.join(miniRoot, 'astro.config.mjs');
    const contentConfig = path.join(miniRoot, 'src/content.config.ts');
    const collections = `export { collections as cmsCollections } from ${JSON.stringify(`${posix(contentConfig)}?preview-cms-schema`)};`;
    expect(load(contentConfig, astroConfig)).toEqual([
      ...head,
      ...common,
      collections,
    ]);
  });

  it('puts the markdown config of the astro config in its own module, but only with both a content config and an astro config', () => {
    const astroConfig = path.join(miniRoot, 'astro.config.mjs');
    const contentConfig = path.join(miniRoot, 'src/content.config.ts');
    const markdownOf = (content?: string, astro?: string) => {
      const plugin = siteModule(mini, content, astro);
      expect(hook(plugin, 'resolveId').call({}, MARKDOWN_ID)).toBe(
        RESOLVED_MARKDOWN_ID,
      );
      return hook(plugin, 'load').call({}, RESOLVED_MARKDOWN_ID);
    };
    expect(markdownOf(contentConfig, astroConfig)).toBe(
      `import siteConfig from ${quoted(astroConfig)}; export const markdownConfig = siteConfig?.markdown;`,
    );
    expect(markdownOf(contentConfig, undefined)).toBe(
      'export const markdownConfig = undefined;',
    );
    expect(markdownOf(undefined, astroConfig)).toBe(
      'export const markdownConfig = undefined;',
    );
  });

  it('generates exactly the build facts in the static module, which imports nothing of the site', () => {
    const astroConfig = path.join(miniRoot, 'astro.config.mjs');
    const contentConfig = path.join(miniRoot, 'src/content.config.ts');
    const plugin = siteModule(mini, contentConfig, astroConfig);
    expect(
      (hook(plugin, 'load').call({}, RESOLVED_STATIC_ID) as string).split('\n'),
    ).toEqual([
      `import { bundleFolder } from ${quoted(path.join(import.meta.dirname, 'bundle-folder.ts'))};`,
      "export const manifestDir = bundleFolder('manifest', import.meta.url);",
      'export const urlRules = {"base":"/","trailingSlash":"ignore"};',
      'export const markdownBodies = false;',
    ]);
  });

  it('reads whether the site has Markdown bodies when the static module is loaded, not before', () => {
    let bodies = false;
    const plugin = siteModule(
      mini,
      undefined,
      undefined,
      undefined,
      undefined,
      () => bodies,
    );
    bodies = true;
    expect(hook(plugin, 'load').call({}, RESOLVED_STATIC_ID)).toContain(
      'export const markdownBodies = true;',
    );
  });

  it('reads the URL rules when the static module is loaded, not before', () => {
    let rules = { base: '/', trailingSlash: 'ignore' };
    const plugin = siteModule(mini, undefined, undefined, () => rules);
    rules = { base: '/docs', trailingSlash: 'always' };
    expect(hook(plugin, 'load').call({}, RESOLVED_STATIC_ID)).toContain(
      'export const urlRules = {"base":"/docs","trailingSlash":"always"};',
    );
  });

  it('is named, and resolves nothing but its id', () => {
    const plugin = siteModule(mini);
    expect(plugin.name).toBe('preview-render-server:regions');
    expect(
      hook(plugin, 'resolveId').call({}, `${VIRTUAL_ID}x`),
    ).toBeUndefined();
    expect(hook(plugin, 'load').call({}, `${RESOLVED_ID}x`)).toBeUndefined();
    expect(hook(plugin, 'resolveId').call({}, `${STATIC_ID}x`)).toBeUndefined();
    expect(
      hook(plugin, 'load').call({}, `${RESOLVED_STATIC_ID}x`),
    ).toBeUndefined();
    expect(
      hook(plugin, 'resolveId').call({}, `${MARKDOWN_ID}x`),
    ).toBeUndefined();
    expect(
      hook(plugin, 'load').call({}, `${RESOLVED_MARKDOWN_ID}x`),
    ).toBeUndefined();
  });

  describe('hasMarkdownBodies', () => {
    const glob = (pattern: string) => ({
      posts: { loader: { kind: 'glob' as const, pattern } },
    });

    it.each([
      '**/*.md',
      '**/*.mdx',
      '**/*.markdown',
      '**/*.MD',
      '**/[^_]*.{md,mdx}',
      '**/*.{json,md}',
      '**/*',
      '*',
      '**/*.*',
      '**/*,**/*.json',
      '**/*.json,**/*.md',
    ])('says yes for a glob of %s', (pattern) => {
      expect(hasMarkdownBodies(glob(pattern))).toBe(true);
    });

    it.each([
      '**/*.json',
      '**/*.{json,yaml}',
      '**/*.yml',
      '**/*.mdown',
      '**/*.amd',
      '**/*.json,**/*.toml',
      'notes/*.txt',
    ])('says no for a glob of %s', (pattern) => {
      expect(hasMarkdownBodies(glob(pattern))).toBe(false);
    });

    it('says no for a file loader, whatever its name, and for a collection without a loader', () => {
      expect(
        hasMarkdownBodies({
          quotes: { loader: { kind: 'file', pattern: 'src/notes.md' } },
          inline: { loader: undefined },
          bare: {},
        }),
      ).toBe(false);
    });

    it('says yes when any one collection has Markdown bodies', () => {
      expect(
        hasMarkdownBodies({
          quotes: { loader: { kind: 'file', pattern: 'src/quotes.json' } },
          ...glob('**/*.md'),
        }),
      ).toBe(true);
      expect(hasMarkdownBodies({})).toBe(false);
    });
  });

  it('numbers the images and keys each by its project path', () => {
    const lines = hook(siteModule(site), 'load').call(
      {},
      RESOLVED_ID,
    ) as string;
    const [first, second, third] = [0, 1, 2].map(
      (i) => new RegExp(`^import image${i} from "[^"]+";$`, 'm'),
    );
    expect([first, second, third].map((re) => re!.test(lines))).toEqual([
      true,
      true,
      true,
    ]);
    expect(lines).toMatch(
      /^export const images = \{ ("[^"]+": image\d, ){2}"[^"]+": image\d \};$/m,
    );
  });
});

describe('previewRenderServer setup', () => {
  it('injects each route with its page, in this order, none of them prerendered except the editor', async () => {
    const { injectRoute } = await runSetup({ ...site, ...outputs() });
    const routes = injectRoute.mock.calls.map(
      ([route]) =>
        route as { pattern: string; entrypoint: URL; prerender?: boolean },
    );
    expect(
      routes.map((route) => [
        route.pattern,
        posix(path.relative(here, fileURLToPath(route.entrypoint))),
      ]),
    ).toEqual([
      ['/__preview/anchor', 'render/renderers-anchor.astro'],
      ['/__preview/render', 'render-route.ts'],
      ['/__preview/validate', 'validate-route.ts'],
      ['/__preview/warm', 'warmup-route.ts'],
      ['/__preview/addresses', 'addresses-route.ts'],
      ['/__preview/config', 'preview-config-route.ts'],
    ]);
    for (const route of routes)
      expect(fs.existsSync(fileURLToPath(route.entrypoint))).toBe(true);
    expect(routes.map((route) => route.prerender)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('injects exactly the routes the front server passes on under __preview', async () => {
    const { injectRoute } = await runSetup({ ...site, ...outputs() });
    const patterns = injectRoute.mock.calls.map(
      ([route]) => (route as { pattern: string }).pattern,
    );
    expect(new Set(patterns)).toStrictEqual(new Set(OWN_ROUTES));
  });

  it('adds the development routes only with PREVIEW_DEV=1', async () => {
    vi.stubEnv('PREVIEW_DEV', '1');
    try {
      const { injectRoute } = await runSetup({ ...site, ...outputs() });
      const routes = injectRoute.mock.calls.map(
        ([route]) =>
          route as { pattern: string; entrypoint: URL; prerender?: boolean },
      );
      expect(routes.map((route) => route.pattern)).toEqual([
        '/__preview/anchor',
        '/__preview/render',
        '/__preview/validate',
        '/__preview/warm',
        '/__preview/addresses',
        '/__preview/config',
        '/__dev/memory',
        '/__dev/astro',
      ]);
      const dev = routes[6];
      expect(dev!.prerender).toBe(false);
      expect(posix(path.relative(here, fileURLToPath(dev!.entrypoint)))).toBe(
        'dev/memory-route.ts',
      );
      expect(fs.existsSync(fileURLToPath(dev!.entrypoint))).toBe(true);
      const astro = routes[7];
      expect(astro!.prerender).toBe(false);
      expect(posix(path.relative(here, fileURLToPath(astro!.entrypoint)))).toBe(
        'dev/astro-route.ts',
      );
      expect(fs.existsSync(fileURLToPath(astro!.entrypoint))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('adds the bridge script with no origins in the build, and a bridge file that exists', async () => {
    const { injectScript } = await runSetup({ ...site, ...outputs() });
    const [stage, code] = injectScript.mock.calls[0] as [string, string];
    expect(stage).toBe('page');
    expect(code).not.toContain('editorOrigins');
    const bridge = /from "([^"]+)"/.exec(code)![1];
    expect(bridge).not.toContain('\\');
    expect(fs.existsSync(bridge!)).toBe(true);
  });

  it('creates the manifest folder and writes the region wrappers', async () => {
    const out = outputs();
    await runSetup({ ...site, ...out });
    expect(fs.existsSync(out.manifestDir)).toBe(true);
    expect(fs.readdirSync(out.regionsDir).sort()).toEqual([
      'blocks.astro',
      'nav.astro',
    ]);
  });

  it('passes the scanned data modules to the data-module plugin', async () => {
    const scanRoot = path.join(fixtures, 'scan-site');
    const { plugins } = await runSetup({
      ...site,
      ...outputs(),
      root: scanRoot,
      regions: {},
    });
    const dataPlugin = plugins.find(
      (plugin) => plugin.name === 'preview-render-server:data-modules',
    )!;
    const importer = path.join(scanRoot, 'src/layouts/Header.astro');
    const resolveWith = (file: string) =>
      hook(dataPlugin, 'resolveId').call(
        {
          environment: { config: { consumer: 'server' } },
          resolve: async () => ({ id: path.join(scanRoot, file) }),
        },
        './x.json',
        importer,
        {},
      ) as Promise<string | undefined>;
    expect(await resolveWith('src/config/menu.json')).toBe(
      `\0preview-data:${path.join(scanRoot, 'src/config/menu.json')}.js`,
    );
    expect(await resolveWith('src/data/unused.json')).toBeUndefined();
  });

  it('adds the schema plugin, in its place, and writes schema.json when the site has a content config', async () => {
    const schemaRoot = path.join(fixtures, 'schema-site');
    const out = outputs();
    const { plugins, hooks } = await runSetup({
      ...site,
      ...out,
      root: schemaRoot,
      regions: {},
    });
    expect(plugins.map((plugin) => plugin.name)).toEqual([
      'preview-render-server:regions',
      'preview-render-server:region-wrappers',
      'preview-render-server:schema-stubs',
      'preview-render-server:content-import-rewrite',
      'preview-render-server:image-service',
      'preview-render-server:data-modules',
      'preview-render-server:server-only-tripwire',
      'preview-render-server:middleware-probe',
      'preview-render-server:cms-adapter',
      'preview-render-server:draft-markdown',
    ]);
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(schema).sort()).toEqual(['authors', 'posts', 'quotes']);
    expect(
      fs.existsSync(path.join(out.manifestDir, 'content-config.flavor1.mjs')),
    ).toBe(true);
    // Its posts collection globs **/*.md, so the warm call loads the markdown config.
    expect(
      hook(plugins[0]!, 'load').call({}, RESOLVED_STATIC_ID) as string,
    ).toContain('export const markdownBodies = true;');
  });

  it("puts the settings file's collection settings into the schema pass", async () => {
    const out = outputs();
    const warn = vi.fn();
    const hooks = previewRenderServer(
      {
        ...site,
        ...out,
        root: path.join(fixtures, 'flags-site'),
        regions: {},
      },
      siteAstro,
      'settings-schema',
      {
        settings: {
          collections: {
            fixtures: { fixed: true },
            people: { fixed: true, body: 'hidden' },
          },
        },
        warnings: [],
      },
    ).hooks as unknown as Record<string, (options: object) => unknown>;
    await hooks['astro:config:setup']!({
      injectRoute: vi.fn(),
      addMiddleware: vi.fn(),
      injectScript: vi.fn(),
      updateConfig: vi.fn(),
      logger: { warn },
    });
    hooks['astro:build:done']!({ logger: { warn } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, Record<string, unknown>>;
    expect(schema.fixtures!.fixed).toBe(true);
    expect(schema.people).toMatchObject({
      readOnly: true,
      body: 'hidden',
    });
    expect(warn.mock.calls.map(([message]) => message)).toContain(
      'The collection "people" is fixed, but its ids come from a custom id function, so the CMS cannot check that an edit keeps them. It is read-only.',
    );
  });

  it('writes schema.json for a collection that has no loader', async () => {
    const out = outputs();
    const { hooks } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'loaderless-site'),
      regions: {},
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(schema)).toEqual(['notes']);
  });

  it('marks the read-only collection and the custom-id glob in schema.json', async () => {
    const out = outputs();
    const { hooks } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'flags-site'),
      readOnlyCollections: ['fixtures'],
      regions: {},
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(
      JSON.parse(
        fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
      ),
    ).toStrictEqual({
      fixtures: {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: 'src/content/fixtures',
        },
        readOnly: true,
      },
      people: {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: 'src/content/people',
          customId: true,
        },
      },
    });
  });

  it('copies each UI hint onto the field it names in schema.json, through a union and an array item', async () => {
    const out = outputs();
    const { hooks } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'schema-site'),
      regions: {},
      uiHints: {
        'posts.blocks[].body': { widget: 'markdown' },
        'authors.name': { label: 'Full name', hidden: true },
      },
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as {
      authors: { schema: { properties: Record<string, unknown> } };
      posts: {
        schema: {
          properties: {
            blocks: { items: { oneOf: Array<{ properties: object }> } };
          };
        };
      };
    };
    expect(schema.authors.schema.properties.name).toStrictEqual({
      type: 'string',
      ui: { label: 'Full name', hidden: true },
    });
    const [quote, text] = schema.posts.schema.properties.blocks.items.oneOf;
    expect(quote!.properties).not.toHaveProperty('body');
    expect(text!.properties).toHaveProperty('body', {
      type: 'string',
      ui: { widget: 'markdown' },
    });
  });

  it('warns with the key, and builds on, when a UI hint names no field of the content config', async () => {
    const { warn, updateConfig } = await runSetup({
      ...site,
      ...outputs(),
      root: path.join(fixtures, 'schema-site'),
      regions: {},
      uiHints: { 'posts.missing': { label: 'Nope' } },
    });
    expect(warn.mock.calls).toStrictEqual([
      ['ui hint "posts.missing" matches no field, so it is not applied'],
    ]);
    expect(updateConfig).toHaveBeenCalled();
  });

  it('writes a body hint into the collection entry of schema.json, and warns with the name of one that is no collection', async () => {
    const out = outputs();
    const { hooks, warn, updateConfig } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'schema-site'),
      regions: {},
      body: { posts: 'hidden', missing: 'shown' },
      visibility: { posts: 'always', gone: 'none' },
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, { body?: string; visibility?: unknown }>;
    expect(schema.posts?.body).toBe('hidden');
    expect(schema.posts?.visibility).toBe('always');
    expect(schema.authors).not.toHaveProperty('visibility');
    expect(schema.authors).not.toHaveProperty('body');
    expect(warn.mock.calls).toStrictEqual([
      ['body hint "missing" matches no collection, so it is not applied'],
      ['visibility "gone" matches no collection, so it is not applied'],
    ]);
    expect(updateConfig).toHaveBeenCalled();
  });

  it('warns with the key, and builds on, when a UI hint is set on a site without a content config', async () => {
    const { warn, updateConfig } = await runSetup({
      ...site,
      ...outputs(),
      uiHints: { 'posts.title': { label: 'Title' } },
    });
    expect(warn.mock.calls).toStrictEqual([
      ['ui hint "posts.title" matches no field, so it is not applied'],
    ]);
    expect(updateConfig).toHaveBeenCalled();
  });

  it('warns about a readOnlyCollections name the build lacks, and only that one', async () => {
    const out = outputs();
    const warn = vi.fn();
    const { hooks } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'flags-site'),
      readOnlyCollections: ['fixtures', 'nope'],
      regions: {},
    });
    hooks['astro:build:done']!({ logger: { warn } });
    expect(warn.mock.calls).toStrictEqual([
      [
        'readOnlyCollections lists "nope", which is not a collection of the build',
      ],
    ]);
  });

  it('marks the fixed collections in schema.json, and warns about a name the build lacks', async () => {
    const out = outputs();
    const warn = vi.fn();
    const { hooks, warn: setupWarn } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'flags-site'),
      readOnlyCollections: ['fixtures'],
      fixedCollections: ['fixtures', 'nope'],
      regions: {},
    });
    hooks['astro:build:done']!({ logger: { warn } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, { readOnly?: true; fixed?: true }>;
    expect(schema.people?.fixed).toBeUndefined();
    expect(schema.fixtures?.fixed).toBeUndefined();
    expect(schema.fixtures?.readOnly).toBe(true);
    expect(setupWarn).not.toHaveBeenCalled();
    expect(warn.mock.calls).toStrictEqual([
      ['fixedCollections lists "nope", which is not a collection of the build'],
    ]);
  });

  it('makes a fixed collection with custom ids read-only, and warns once for it', async () => {
    const out = outputs();
    const { hooks, warn } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'flags-site'),
      readOnlyCollections: ['fixtures'],
      fixedCollections: ['people', 'fixtures'],
      regions: {},
    });
    const cacheDir = path.join(tmp, `custom-id-cache-${extraCount++}`);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'data-store.json'),
      stringify(
        new Map([
          ['people', new Map([['Ana', { id: 'Ana', data: { name: 'Ana' } }]])],
        ]),
      ),
    );
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cacheDir)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, { readOnly?: true; fixed?: true }>;
    expect(
      JSON.parse(
        fs.readFileSync(path.join(out.manifestDir, 'documents.json'), 'utf8'),
      ),
    ).toEqual([
      expect.objectContaining({ key: 'people/Ana', editable: false }),
    ]);
    expect(schema.people).toMatchObject({ readOnly: true });
    expect(schema.people?.fixed).toBeUndefined();
    expect(warn.mock.calls).toStrictEqual([
      [
        'The collection "people" is fixed, but its ids come from a custom id function, so the CMS cannot check that an edit keeps them. It is read-only.',
      ],
    ]);
  });

  it('leaves a custom-id collection that is not fixed as it is, with no warning', async () => {
    const out = outputs();
    const { hooks, warn } = await runSetup({
      ...site,
      ...out,
      root: path.join(fixtures, 'flags-site'),
      fixedCollections: ['fixtures'],
      regions: {},
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const schema = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
    ) as Record<string, { readOnly?: true; fixed?: true }>;
    expect(schema.people).toStrictEqual({
      loader: {
        kind: 'glob',
        pattern: '**/*.json',
        base: 'src/content/people',
        customId: true,
      },
    });
    expect(schema.fixtures?.fixed).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('writes an empty schema.json for a site without a content config', async () => {
    const out = outputs();
    const { hooks } = await runSetup({ ...site, ...out });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(
      JSON.parse(
        fs.readFileSync(path.join(out.manifestDir, 'schema.json'), 'utf8'),
      ),
    ).toEqual({});
  });
});

describe('previewRenderServer build hooks', () => {
  it('uses the URL rules and the cache folder that Astro resolved', async () => {
    const out = outputs();
    const { hooks, plugins } = await runSetup({ ...site, ...out });
    const cache = path.join(tmp, `cache-${extraCount++}`);
    fs.mkdirSync(cache, { recursive: true });
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cache)}/`),
        base: '/docs',
        trailingSlash: 'always',
      },
    });
    const source = hook(plugins[0]!, 'load').call(
      {},
      RESOLVED_STATIC_ID,
    ) as string;
    expect(source).toContain(
      'export const urlRules = {"base":"/docs","trailingSlash":"always"};',
    );
  });

  it('writes the routes it is given, shaped, into routes.json', async () => {
    const out = outputs();
    const { hooks } = await runSetup({ ...site, ...out });
    hooks['astro:routes:resolved']!({
      routes: [
        {
          pattern: '/about',
          entrypoint: 'src/pages/about.astro',
          type: 'page',
          params: [],
        },
      ],
    });
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    const routes = JSON.parse(
      fs.readFileSync(path.join(out.manifestDir, 'routes.json'), 'utf8'),
    ) as Array<{ pattern: string; component: string }>;
    expect(routes.map((route) => [route.pattern, route.component])).toEqual([
      ['/about', 'src/pages/about.astro'],
    ]);
    expect(
      fs.readFileSync(path.join(out.manifestDir, 'routes.json'), 'utf8'),
    ).toMatch(/\n$/);
    expect(
      fs.readFileSync(path.join(out.manifestDir, 'routes.json'), 'utf8'),
    ).toContain('\n  {\n    "');
  });

  it('clears the previous build at build:start', async () => {
    const base = path.join(tmp, `clear-hook-${extraCount++}`);
    const outDir = path.join(base, 'site');
    const { hooks } = await runSetup({
      ...site,
      outDir,
      regionsDir: path.join(base, 'regions'),
      manifestDir: path.join(outDir, 'manifest'),
    });
    fs.mkdirSync(path.join(outDir, 'server'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'server', 'old.mjs'), 'old');
    await hooks['astro:build:start']!({});
    // Only the link to the site's Astro is left in the folder (its test is below).
    expect(fs.readdirSync(outDir)).toEqual(['node_modules']);
  });

  it("links the site's astro into the bundle folder at build start, after the clear-out", async () => {
    const base = path.join(tmp, `link-hook-${extraCount++}`);
    const outDir = path.join(base, 'site');
    const packageRoot = path.join(base, 'site-astro');
    fs.mkdirSync(path.join(outDir, 'server'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'server', 'old.mjs'), 'old');
    fs.mkdirSync(packageRoot, { recursive: true });
    const hooks = previewRenderServer(
      // A site with no picture: the Astro here has nothing to check one with.
      { ...site, root: base, outDir },
      {
        packageRoot,
        entry: path.join(packageRoot, 'index.js'),
        version: '7.3.1',
      },
    ).hooks as unknown as Record<string, (options: object) => unknown>;
    await hooks['astro:build:start']!({});
    expect(fs.readdirSync(outDir)).toEqual(['node_modules']);
    expect(fs.realpathSync(path.join(outDir, 'node_modules', 'astro'))).toBe(
      fs.realpathSync(packageRoot),
    );
  });

  it('writes the languages from extraLanguages, and says why a manifest was not written', async () => {
    const out = outputs();
    const { hooks } = await runSetup({
      ...site,
      ...out,
      extraLanguages: ['Ruby'],
    });
    const warn = vi.fn();
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(path.join(tmp, 'no-cache'))}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    hooks['astro:build:done']!({ logger: { warn } });
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(out.manifestDir, 'code-languages.json'),
          'utf8',
        ),
      ).languages,
    ).toContain('ruby');
    expect(warn).not.toHaveBeenCalled();

    fs.writeFileSync(path.join(tmp, `blocked-${extraCount}`), '');
    const blocked = path.join(tmp, `blocked-${extraCount++}`, 'manifest');
    const broken = previewRenderServer(
      {
        ...site,
        ...out,
        manifestDir: blocked,
      },
      siteAstro,
    ).hooks as unknown as Record<string, (o: object) => unknown>;
    expect(() => broken['astro:build:done']!({ logger: { warn } })).toThrow(
      /^documents\.json not written: \S/,
    );
  });
});

// -- Mutation-testing survivors of (the changed files, run 45393921648) -----

describe('previewRenderServer survivors', () => {
  /** A hooks object with the config Astro would give, and an empty cache folder. */
  const hooksFor = (target: ResolvedSiteConfig) => {
    const cache = path.join(tmp, `survivor-cache-${extraCount++}`);
    fs.mkdirSync(cache, { recursive: true });
    const hooks = previewRenderServer(target, siteAstro)
      .hooks as unknown as Record<string, (options: object) => unknown>;
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(cache)}/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    return hooks;
  };
  const jsonIn = (dir: string, name: string) =>
    JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as unknown;

  it('switches off the Astro clean-up of outDir, which clearBundle owns', async () => {
    const { updateConfig } = await runSetup({ ...site, ...outputs() });
    expect(updateConfig.mock.calls[0]![0].vite.build).toStrictEqual({
      emptyOutDir: false,
    });
  });

  it('tells the site that this is the preview build', async () => {
    const { updateConfig } = await runSetup({ ...site, ...outputs() });
    expect(updateConfig.mock.calls[0]![0].vite.define).toStrictEqual({
      'import.meta.env.CMS_PREVIEW': 'true',
    });
  });

  it('serves the default URL rules until Astro has resolved its config', async () => {
    const { plugins } = await runSetup({ ...site, ...outputs() });
    const source = hook(plugins[0]!, 'load').call(
      {},
      RESOLVED_STATIC_ID,
    ) as string;
    expect(source).toContain(
      'export const urlRules = {"base":"/","trailingSlash":"ignore"};',
    );
    // No content config, so no collection holds a Markdown body.
    expect(source).toContain('export const markdownBodies = false;');
  });

  it('enforces the region wrappers plugin before the others', async () => {
    const { plugins } = await runSetup({ ...site, ...outputs() });
    expect(
      plugins.find(
        (plugin) => plugin.name === 'preview-render-server:region-wrappers',
      ),
    ).toMatchObject({ enforce: 'pre' });
  });

  it('warns with the file names when bundle.json, images.json or schema.json cannot be written', () => {
    const out = outputs();
    fs.mkdirSync(path.dirname(out.manifestDir), { recursive: true });
    // A file where the manifest folder should be: every manifest write fails.
    fs.writeFileSync(out.manifestDir, '');
    const warn = vi.fn();
    const hooks = hooksFor({ ...site, ...out });
    expect(() => hooks['astro:build:done']!({ logger: { warn } })).toThrow(
      /^documents\.json not written: \S/,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /^bundle\.json, images\.json or schema\.json not written: \S/,
      ),
    );
  });

  it('writes an empty build-time.json and client-data.json for a site with neither', () => {
    const out = outputs();
    hooksFor({ ...site, ...out })['astro:build:done']!({
      logger: { warn: vi.fn() },
    });
    expect(jsonIn(out.manifestDir, 'build-time.json')).toStrictEqual({});
    expect(jsonIn(out.manifestDir, 'client-data.json')).toStrictEqual([]);
  });

  it('writes the data files that client scripts import, sorted', async () => {
    const root = path.join(tmp, `client-data-${extraCount++}`);
    fs.mkdirSync(path.join(root, 'src/pages'), { recursive: true });
    const names = ['menu', 'config'];
    for (const name of names)
      fs.writeFileSync(path.join(root, `src/${name}.json`), '{}');
    const page = path.join(root, 'src/pages/index.astro');
    fs.writeFileSync(
      page,
      "---\nimport menu from '../menu.json';\nimport config from '../config.json';\n---\n",
    );
    const out = outputs();
    const { hooks, plugins } = await runSetup({ ...site, root, ...out });
    hooks['astro:config:done']!({
      config: {
        cacheDir: new URL(`file:///${posix(root)}/cache/`),
        base: '/',
        trailingSlash: 'ignore',
      },
    });
    const resolveId = hook(
      plugins.find(
        (plugin) => plugin.name === 'preview-render-server:data-modules',
      )!,
      'resolveId',
    );
    for (const name of names)
      await resolveId.call(
        {
          environment: { config: { consumer: 'client' } },
          resolve: async () => ({ id: path.join(root, `src/${name}.json`) }),
        },
        `../${name}.json`,
        page,
        {},
      );
    hooks['astro:build:done']!({ logger: { warn: vi.fn() } });
    expect(jsonIn(out.manifestDir, 'client-data.json')).toStrictEqual([
      'data:src/config.json',
      'data:src/menu.json',
    ]);
  });

  it('writes an empty images.json for a site with no src folder', () => {
    const root = path.join(tmp, `no-src-${extraCount++}`);
    fs.mkdirSync(root, { recursive: true });
    const out = outputs();
    hooksFor({ ...site, ...out, root })['astro:build:done']!({
      logger: { warn: vi.fn() },
    });
    expect(jsonIn(out.manifestDir, 'images.json')).toStrictEqual([]);
  });

  it('lists only the images under src/, sorted by path', () => {
    const root = path.join(tmp, `src-only-${extraCount++}`);
    for (const file of [
      'src/zz.png',
      'src/aa/b.png',
      'src/mm.png',
      'public/logo.png',
    ]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), '');
    }
    const out = outputs();
    hooksFor({ ...site, ...out, root })['astro:build:done']!({
      logger: { warn: vi.fn() },
    });
    const paths = (
      jsonIn(out.manifestDir, 'images.json') as Array<{ path: string }>
    ).map((record) => record.path);
    expect(paths).toStrictEqual(['src/aa/b.png', 'src/mm.png', 'src/zz.png']);
  });
});
