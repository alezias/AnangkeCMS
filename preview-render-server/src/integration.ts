import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import type {
  BundleJson,
  ImageRecord,
  SettingsManifest,
} from 'preview-contract';
import {
  revisionOf,
  SCHEMA_VERSION,
  SETTINGS_MANIFEST,
} from 'preview-contract';
import { PROTOCOL_VERSION } from 'preview-protocol';
import type { Plugin } from 'vite';
import { cmsPackages } from './build-packages.ts';
import { newBundleId, readSiteCommit } from './bundle.ts';
import { CLIENT_DATA_FILE } from './client-data.ts';
import { errorMessage } from './error-message.ts';
import {
  type DataStore,
  dataFolderOf,
  readDataStore,
  shapeDocuments,
  withRevisions,
} from './manifest/documents.ts';
import type { ProjectScan } from './manifest/import-scan.ts';
import { scanProject } from './manifest/import-scan.ts';
import { collectLanguages, LANGUAGES_FILE } from './manifest/languages.ts';
import { shapeRoutes } from './manifest/routes.ts';
import type { BuildTimeFields } from './manifest/types.ts';
import { MIDDLEWARE_WARNING, middlewareProbe } from './middleware-probe.ts';
import { previewImageService } from './overlay/image-service.ts';
import {
  contentImportRewrite,
  dataModules,
  serverOnlyTripwire,
} from './overlay/plugins.ts';
import {
  loadPictureCheck,
  namedFiles,
  PICTURE_EXTENSIONS,
  type SvgOptimizer,
  unreadablePictures,
} from './pictures.ts';
import {
  findContentConfig,
  loadCmsCollections,
  STUB_QUERY,
  STUBS,
  schemaStubs,
} from './schema/config-bundle.ts';
import {
  customIdFixedCollections,
  shapeSchemas,
} from './schema/json-schema.ts';
import type { LoaderInfo } from './schema/stubs-flavor1.ts';
import {
  applyBodyHints,
  applyUiHints,
  applyVisibility,
} from './schema/ui-hints.ts';
import { linkSiteAstro, type SiteAstro } from './site-astro.ts';
import {
  applySchemaSettings,
  buildTimeFieldsWith,
  hasFieldIn,
  readSiteSettings,
  unmatchedNames,
  withSiteLists,
} from './site-settings.ts';
import type { ResolvedSiteConfig } from './types.ts';

export const VIRTUAL_ID = 'virtual:preview-site';
export const RESOLVED_ID = `\0${VIRTUAL_ID}`;
/** The small module of build facts (the manifest folder, the URL rules). It imports none of the site's code, so a route that
 *  needs only these facts, such as /__preview/config, loads in a moment. */
export const STATIC_ID = 'virtual:preview-static';
export const RESOLVED_STATIC_ID = `\0${STATIC_ID}`;
/** The site's `markdown` config, from its astro.config. Only a dynamic import loads it (overlay/markdown-instance.ts), on the
 *  first Markdown render or the warm call of a site with Markdown bodies: with a large config (AstroWind) the import is
 *  about 1,400 modules. */
export const MARKDOWN_ID = 'virtual:preview-markdown';
export const RESOLVED_MARKDOWN_ID = `\0${MARKDOWN_ID}`;
// Added only to the preview build. It:
// - injects the render routes /__preview/render, /__preview/validate and
//   /__preview/warm, the listing of addresses /__preview/addresses, the editor origins route /__preview/config (and, with
//   PREVIEW_DEV=1, /__dev/memory and /__dev/astro), plus an on-demand page that keeps the site's
//   renderers in the server bundle;
// - wraps each region component in <div data-preview-region> on the site's
//   pages, by redirecting the pages' imports to a generated wrapper (the site's
//   source stays untouched);
// - adds the bridge script to every page;
// - writes the build manifests (bundle.json, schema.json, routes.json,
//   documents.json with a revision per document, images.json) to
//   site.manifestDir;
// - generates the virtual modules that hand the routes the site's pages, the
//   images under src/ and the site's CMS schemas (virtual:preview-site), the
//   build facts (virtual:preview-static) and the site's markdown config
//   (virtual:preview-markdown).
// `siteAstro` is the Astro the site resolves (site-astro.ts). Its package is linked into the bundle, so the render
// runs the copy the build ran, and its version goes into bundle.json.
// `bundleId` goes into bundle.json; build.ts passes one (--bundle-id or fresh).
// `siteSettings` is the site's settings file (site-settings.ts): its settings are added to those of `site`, which win,
// and go to settings.json with their warnings.
export default function previewRenderServer(
  site: ResolvedSiteConfig,
  siteAstro: SiteAstro,
  bundleId: string = newBundleId(),
  siteSettings: SettingsManifest | undefined = readSiteSettings(site.root),
): AstroIntegration {
  const lists = withSiteLists(site, siteSettings?.settings);
  const settingsWarnings = [
    ...(siteSettings?.warnings ?? []),
    ...lists.warnings,
  ];
  const contentConfig = findContentConfig(site.root);
  // Filled in by astro:config:setup, used when the build is done.
  let scan: ProjectScan = { buildTimeFiles: [], dataModules: [] };
  // The data files that client scripts import, filled in while the client bundle is built.
  const clientData = new Set<string>();
  let loaderKinds: Record<string, 'glob' | 'file' | undefined> = {};
  // schema.json and routes.json are computed early but written at build:done,
  // after the build has cleared outDir (see clearBundle).
  let schemaManifest: ReturnType<typeof shapeSchemas> | undefined;
  let routesManifest: ReturnType<typeof shapeRoutes> | undefined;
  // The pages that site integrations injected, known once the routes are resolved; the virtual module imports them.
  let injectedPageList: InjectedPage[] = [];
  // Where the build keeps its content data store.
  let cacheDir = path.join(site.root, 'node_modules', '.astro');
  let urlRules = { base: '/', trailingSlash: 'ignore' };
  // The Astro config's `site`, recorded in bundle.json only when the site sets one.
  let astroSite: string | undefined;
  // Whether a collection may hold Markdown or MDX bodies, known once the content config is loaded.
  let markdownBodies = false;
  // The collections the CMS treats as read-only: the site's list, plus fixed ones whose ids the CMS cannot check.
  let readOnlyNames: string[] = lists.readOnlyCollections;
  // Set by the middleware probe at the end of the build (middleware-probe.ts), and reported by astro:build:done.
  let middlewareFound = false;
  // The pictures under src/ that neither the bundle nor images.json holds: the SVGs that no content names, and those
  // Astro cannot read. Known at build start, when the content has been read.
  let leftOut: ReadonlySet<string> = new Set();
  let svgOptimizer: SvgOptimizer;

  async function picturesLeftOut(
    warn: (message: string) => void,
  ): Promise<ReadonlySet<string>> {
    const srcDir = path.join(site.root, 'src');
    const pictures = fs.existsSync(srcDir) ? findImages(srcDir) : [];
    const svgs = pictures.filter(
      (file) => path.extname(file).toLowerCase() === '.svg',
    );
    // With collections but no store, what the content names is not known, so every SVG counts as named.
    const named =
      contentConfig && !fs.existsSync(path.join(cacheDir, 'data-store.json'))
        ? new Set(svgs)
        : namedFiles(
            svgs,
            documentValues(
              site.root,
              readDataStore(cacheDir),
              scan,
              buildTimeFieldsWith(
                site.buildTimeFields,
                siteSettings?.settings.buildTimeFields,
                scan,
                site.root,
              ).fields,
            ),
          );
    const unnamed = new Set(svgs.filter((file) => !named.has(file)));
    const imported = pictures.filter((file) => !unnamed.has(file));
    if (imported.length === 0) return unnamed;
    const check = await loadPictureCheck(
      siteAstro.packageRoot,
      warn,
      svgOptimizer,
    );
    if (check === undefined) return unnamed;
    const unreadable = await unreadablePictures(imported, check);
    for (const file of unreadable)
      warn(
        `"${toPosix(path.relative(site.root, file))}" is left out of the preview: Astro cannot read it as a picture`,
      );
    return new Set([...unnamed, ...unreadable]);
  }

  return {
    name: 'preview-render-server',
    hooks: {
      // Runs once per build, before Astro resolves its config: everything the
      // preview needs is added here, nothing is written into the site.
      'astro:config:setup': async ({
        addMiddleware,
        injectRoute,
        injectScript,
        updateConfig,
        logger,
      }) => {
        // Server-rendered routes (the built server answers them on demand).
        // Keeps the site's renderers in the server bundle (see the page).
        injectRoute({
          pattern: '/__preview/anchor',
          entrypoint: new URL(
            './render/renderers-anchor.astro',
            import.meta.url,
          ),
          prerender: false,
        });
        injectRoute({
          pattern: '/__preview/render',
          entrypoint: new URL('./render-route.ts', import.meta.url),
          prerender: false,
        });
        injectRoute({
          pattern: '/__preview/validate',
          entrypoint: new URL('./validate-route.ts', import.meta.url),
          prerender: false,
        });
        injectRoute({
          pattern: '/__preview/warm',
          entrypoint: new URL('./warmup-route.ts', import.meta.url),
          prerender: false,
        });
        injectRoute({
          pattern: '/__preview/addresses',
          entrypoint: new URL('./addresses-route.ts', import.meta.url),
          prerender: false,
        });
        injectRoute({
          pattern: '/__preview/config',
          entrypoint: new URL('./preview-config-route.ts', import.meta.url),
          prerender: false,
        });
        for (const route of devRoutes())
          injectRoute({ ...route, prerender: false });
        // The bridge: a script added to every page; it does nothing unless the
        // page is inside an iframe.
        const bridge = fileURLToPath(
          new URL('./client/bridge.ts', import.meta.url),
        );
        injectScript('page', bridgeScript(toPosix(bridge)));
        // Notes why a page failed to load, for the front server to tell the editor.
        addMiddleware({
          entrypoint: new URL('./render-error-middleware.ts', import.meta.url),
          order: 'pre',
        });

        // The import scan (kept for documents.json) says which JSON files the
        // site's code imports; the overlay turns those into proxy modules.
        fs.mkdirSync(site.manifestDir, { recursive: true });
        scan = await scanProject(site.root);

        // Wrapper files first, then the Vite plugins that use them.
        const wrappers = writeRegionWrappers(site);
        const srcDir = path.join(site.root, 'src');
        updateConfig({
          vite: {
            // Astro's own clean-up is switched off: clearBundle (build:start)
            // empties outDir instead, so one place owns the clean-up.
            build: { emptyOutDir: false },
            // Set in a preview build only, so a site can write its `data-cms` marks there and keep them out of the live
            // pages.
            define: { 'import.meta.env.CMS_PREVIEW': 'true' },
            plugins: [
              siteModule(
                site,
                contentConfig,
                findAstroConfig(site.root),
                () => urlRules,
                () => injectedPageList,
                () => markdownBodies,
                () => leftOut,
              ),
              regionWrappers(wrappers),
              ...(contentConfig
                ? [
                    schemaStubs(
                      contentConfig,
                      STUBS[2],
                      STUB_QUERY,
                    ) as unknown as Plugin,
                  ]
                : []),
              contentImportRewrite({
                srcDir,
                shimFile: fileURLToPath(
                  new URL('./overlay/content-shim.ts', import.meta.url),
                ),
              }),
              previewImageService({
                wrapperFile: fileURLToPath(
                  new URL('./overlay/image-service.ts', import.meta.url),
                ),
              }),
              dataModules({
                root: site.root,
                srcDir,
                files: scan.dataModules.map((file) =>
                  path.join(site.root, file),
                ),
                proxyFile: fileURLToPath(
                  new URL('./overlay/data-proxy.ts', import.meta.url),
                ),
                onClientImport: (key) => clientData.add(key),
              }),
              serverOnlyTripwire(),
              middlewareProbe({
                root: site.root,
                ownMiddleware: fileURLToPath(
                  new URL('./render-error-middleware.ts', import.meta.url),
                ),
                onMiddleware: () => {
                  middlewareFound = true;
                },
              }),
              cmsPackages(site.root, siteAstro.packageRoot),
            ],
          },
        });

        // schema.json from the flavor 1 pass.
        if (contentConfig) {
          const collections = await loadCmsCollections(
            site.root,
            contentConfig,
            path.join(site.manifestDir, 'content-config.flavor1.mjs'),
          );
          loaderKinds = Object.fromEntries(
            Object.entries(collections).map(([name, c]) => [
              name,
              c.loader?.kind,
            ]),
          );
          const unchecked = customIdFixedCollections(
            collections,
            lists.fixedCollections,
            lists.readOnlyCollections,
          );
          for (const name of unchecked)
            logger.warn(
              `The collection "${name}" is fixed, but its ids come from a custom id function, so the CMS cannot check that an edit keeps them. It is read-only.`,
            );
          readOnlyNames = [...lists.readOnlyCollections, ...unchecked];
          schemaManifest = shapeSchemas(
            collections,
            readOnlyNames,
            lists.fixedCollections,
          );
          markdownBodies = hasMarkdownBodies(collections);
        }
        // The UI hints go onto the field nodes they name. A hint that names no field is a warning with its key.
        schemaManifest = applyUiHints(
          schemaManifest ?? {},
          site.uiHints ?? {},
          (message) => logger.warn(message),
        );
        // The body hints go onto the collection entries they name; a name that is no collection is a warning.
        schemaManifest = applyBodyHints(
          schemaManifest,
          site.body ?? {},
          (message) => logger.warn(message),
        );
        // And the visibility entries, checked against each collection's exported fields.
        schemaManifest = applyVisibility(
          schemaManifest,
          site.visibility ?? {},
          (message) => logger.warn(message),
        );
        if (siteSettings !== undefined)
          schemaManifest = applySchemaSettings(
            schemaManifest,
            site,
            siteSettings.settings,
            settingsWarnings,
          );
      },
      // Clears the output of the previous build.
      // The link goes in after the clear-out, which removes everything in outDir, and before the build, so the
      // prerender and the server entry resolve the site's Astro.
      'astro:build:start': async ({ logger }) => {
        clearBundle(site.outDir);
        linkSiteAstro(site.outDir, siteAstro.packageRoot);
        leftOut = await picturesLeftOut((message) => logger.warn(message));
      },
      'astro:config:done': ({ config }) => {
        cacheDir = fileURLToPath(config.cacheDir);
        svgOptimizer = config.experimental?.svgOptimizer;
        urlRules = { base: config.base, trailingSlash: config.trailingSlash };
        astroSite = config.site;
      },
      'astro:routes:resolved': ({ routes, logger }) => {
        routesManifest = shapeRoutes(routes, site.root);
        injectedPageList = injectedPages(
          routes,
          site.root,
          fs.existsSync,
          (message) => logger.warn(message),
        );
      },
      // The content data store is complete once the build is done, and so is
      // the outDir clean-up, so the manifests are written from here on.
      'astro:build:done': ({ logger }) => {
        if (middlewareFound) logger.warn(MIDDLEWARE_WARNING);
        try {
          const bundle: BundleJson = {
            bundleId,
            siteCommit: readSiteCommit(site.root),
            protocolVersion: PROTOCOL_VERSION,
            schemaVersion: SCHEMA_VERSION,
            astroVersion: siteAstro.version,
            builtAt: new Date().toISOString(),
            ...(astroSite === undefined ? {} : { site: astroSite }),
            ...(urlRules.base === '/' ? {} : { base: urlRules.base }),
            ...(urlRules.trailingSlash === 'always'
              ? { trailingSlash: 'always' as const }
              : {}),
          };
          writeManifest(site, 'bundle.json', bundle);
          writeManifest(site, 'images.json', imageManifest(site.root, leftOut));
          // A site without a content config still gets a schema.json (empty): the CMS reads all five files.
          writeManifest(site, 'schema.json', schemaManifest ?? {});
        } catch (error) {
          logger.warn(
            `bundle.json, images.json or schema.json not written: ${errorMessage(error)}`,
          );
        }
        for (const name of site.fixedCollections ?? [])
          if (!Object.hasOwn(schemaManifest ?? {}, name))
            logger.warn(
              `fixedCollections lists "${name}", which is not a collection of the build`,
            );
        if (routesManifest !== undefined) {
          writeManifest(site, 'routes.json', routesManifest);
        }
        try {
          const store = readDataStore(cacheDir);
          const buildTime = buildTimeFieldsWith(
            site.buildTimeFields,
            siteSettings?.settings.buildTimeFields,
            scan,
            site.root,
          );
          const documents = withRevisions(
            shapeDocuments({
              store,
              loaderKinds,
              scan,
              buildTimeFields: buildTime.fields,
              readOnlyCollections: readOnlyNames,
              readOnlyDocuments: lists.readOnlyDocuments,
            }),
            store,
            site.root,
          );
          writeManifest(site, 'documents.json', documents);
          // A read-only name that is neither a collection nor a folder of data files marks nothing.
          const dataFolders = new Set(
            documents
              .filter((document) => document.key.startsWith('data:'))
              .map((document) => dataFolderOf(document.key)),
          );
          for (const name of site.readOnlyCollections ?? [])
            if (
              !Object.hasOwn(schemaManifest ?? {}, name) &&
              !dataFolders.has(name)
            )
              logger.warn(
                `readOnlyCollections lists "${name}", which is not a collection of the build`,
              );
          // Every configured key, so the build check knows the fields of a document the bundle does not hold yet.
          writeManifest(site, 'build-time.json', buildTime.fields);
          writeManifest(site, CLIENT_DATA_FILE, [...clientData].sort());
          writeManifest(site, LANGUAGES_FILE, {
            languages: collectLanguages(site.root, store, lists.extraLanguages),
          });
          if (siteSettings !== undefined) {
            const warnings = [
              ...settingsWarnings,
              ...buildTime.warnings,
              ...unmatchedNames(siteSettings.settings, {
                collections: Object.keys(schemaManifest ?? {}),
                documents: documents.map((document) => document.key),
                routes: routesManifest ?? [],
                hasField: (key, field) =>
                  hasFieldIn(store, site.root, key, field),
              }),
            ];
            for (const warning of warnings) logger.warn(warning);
            writeManifest(site, SETTINGS_MANIFEST, {
              settings: siteSettings.settings,
              warnings,
            } satisfies SettingsManifest);
          }
        } catch (error) {
          // Without documents.json the bundle is invalid, so the build fails here and names the cause.
          throw new Error(`documents.json not written: ${errorMessage(error)}`);
        }
      },
    },
  };
}

/** Routes added only to a build made with PREVIEW_DEV=1: /__dev/memory, which
 *  measure:memory reads. A normal build has none. */
export function devRoutes(
  env: NodeJS.ProcessEnv = process.env,
): Array<{ pattern: string; entrypoint: URL }> {
  if (env.PREVIEW_DEV !== '1') return [];
  return [
    {
      pattern: '/__dev/memory',
      entrypoint: new URL('./dev/memory-route.ts', import.meta.url),
    },
    {
      pattern: '/__dev/astro',
      entrypoint: new URL('./dev/astro-route.ts', import.meta.url),
    },
  ];
}

/** The page script that starts the bridge (client/bridge.ts). The editor
 *  origins come from GET /__preview/config at run time, not from the build. */
export function bridgeScript(bridgeFile: string): string {
  return `import { startBridge } from ${jsString(bridgeFile)}; startBridge(window, window.fetch.bind(window));`;
}

/** Removes everything directly inside `outDir`, so a new build starts from an
 *  empty bundle. A missing `outDir` is left alone. */
export function clearBundle(outDir: string): void {
  if (!fs.existsSync(outDir)) return;
  for (const name of fs.readdirSync(outDir)) {
    fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  }
}

/** Writes one build manifest, as JSON, into the manifest folder. */
function writeManifest(
  { manifestDir }: Pick<ResolvedSiteConfig, 'manifestDir'>,
  name: string,
  value: unknown,
): void {
  fs.mkdirSync(manifestDir, { recursive: true });
  fs.writeFileSync(
    path.join(manifestDir, name),
    `${JSON.stringify(value, null, 2)}\n`,
  );
}

/** Writes one wrapper .astro file per region into `regionsDir` (outside the
 *  site) and returns normalized component id -> wrapper path, which
 *  `regionWrappers` uses to redirect imports. `display: contents` keeps the
 *  wrapper out of the layout, so the page renders exactly as before. */
export function writeRegionWrappers({
  root,
  regions,
  regionsDir,
}: Pick<ResolvedSiteConfig, 'root' | 'regions' | 'regionsDir'>): Map<
  string,
  string
> {
  fs.mkdirSync(regionsDir, { recursive: true });
  const wrappers = new Map<string, string>();
  for (const [name, region] of Object.entries(regions)) {
    const component = path.resolve(root, region.component);
    const wrapper = path.join(regionsDir, `${name}.astro`);
    fs.mkdirSync(path.dirname(wrapper), { recursive: true });
    fs.writeFileSync(wrapper, wrapperSource(name, component));
    wrappers.set(normalizeId(component), toPosix(wrapper));
  }
  return wrappers;
}

/** Source of one wrapper: the region component inside the marker div the
 *  bridge looks for. Props pass straight through. */
export function wrapperSource(name: string, component: string): string {
  return [
    '---',
    `import Region from ${jsString(toPosix(component))};`,
    '---',
    `<div style="display: contents" data-preview-region=${JSON.stringify(name)}><Region {...Astro.props} /></div>`,
    '',
  ].join('\n');
}

/** Vite plugin that points every import of a region component at its wrapper,
 *  except the wrapper's own import and the render route's (through the
 *  virtual module), which need the bare component. That's how pages get the
 *  marker while the route renders the plain fragment. */
export function regionWrappers(wrappers: Map<string, string>): Plugin {
  const wrapperFiles = new Set([...wrappers.values()].map(normalizeId));
  return {
    name: 'preview-render-server:region-wrappers',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      // Skip entry points, the virtual module and the wrappers themselves.
      if (
        !importer ||
        importer === RESOLVED_ID ||
        wrapperFiles.has(normalizeId(importer))
      )
        return;
      if (!source.endsWith('.astro')) return;
      // Resolve the import the normal way to learn which file it points at;
      // `skipSelf` avoids calling this hook again for the same import.
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved) return;
      return wrappers.get(normalizeId(resolved.id));
    },
  };
}

/** A page that a site integration injected with `injectRoute`: its component (relative to the site's root, as routes.json
 *  names it) and its file. */
export interface InjectedPage {
  component: string;
  file: string;
}

/** The fields of an Astro resolved route that `injectedPages` reads. */
export interface InjectedRouteInput {
  pattern: string;
  entrypoint: string | URL;
  type: string;
  origin: string;
}

const PAGE_FILE = /\.(astro|md|mdx)$/;

/** The pages that site integrations injected. Astro marks an injected route `external`; the routes of src/pages have
 *  origin `project` and are not listed here, the glob already lists them. The preview's own routes (`/__…`) and endpoints
 *  are left out, and so is a page whose file does not exist, so such a site builds as it did without the page; `warn`
 *  gets one line naming that page's route pattern. `exists` is the file check, fs.existsSync by default, and `warn` is
 *  console.warn by default. */
export function injectedPages(
  routes: InjectedRouteInput[],
  root: string,
  exists: (file: string) => boolean = fs.existsSync,
  warn: (message: string) => void = console.warn,
): InjectedPage[] {
  const pages: InjectedPage[] = [];
  for (const route of routes) {
    if (
      route.origin !== 'external' ||
      route.type !== 'page' ||
      route.pattern.startsWith('/__')
    )
      continue;
    const file = toPosix(
      route.entrypoint instanceof URL
        ? fileURLToPath(route.entrypoint)
        : path.resolve(root, route.entrypoint),
    );
    if (!PAGE_FILE.test(file)) continue;
    const component = toPosix(path.relative(root, file));
    if (!exists(file)) {
      warn(
        `injected page ${route.pattern} is skipped: ${component} does not exist`,
      );
      continue;
    }
    pages.push({ component, file });
  }
  return pages;
}

/** Vite plugin that generates the `virtual:preview-site` module (typed in
 *  virtual.d.ts): the region components with their image folder, every
 *  image under the site's `src/` (so draft paths can become ImageMetadata),
 *  and the manifest folder. That folder is found at run time, relative to
 *  the bundle (bundle-folder.ts), so the bundle still works after it is
 *  copied. The routes import it; it exists only during a build. It also
 *  generates `virtual:preview-static` (staticModuleSource) and
 *  `virtual:preview-markdown` (the site's markdown config, never imported
 *  statically). */
export function siteModule(
  { root }: Pick<ResolvedSiteConfig, 'root'>,
  contentConfig?: string,
  astroConfigFile?: string,
  /** The site's `base` and `trailingSlash`, known once Astro has resolved its config. */
  urlRules: () => { base: string; trailingSlash: string } = () => ({
    base: '/',
    trailingSlash: 'ignore',
  }),
  /** The pages that site integrations injected, known once the routes are resolved. */
  injected: () => InjectedPage[] = () => [],
  /** Whether a collection may hold Markdown or MDX bodies, known once the content config is loaded. */
  markdownBodies: () => boolean = () => false,
  /** The pictures under src/ that the build does not import, known at build start. */
  leftOut: () => ReadonlySet<string> = () => new Set(),
): Plugin {
  return {
    name: 'preview-render-server:regions',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      if (id === STATIC_ID) return RESOLVED_STATIC_ID;
      if (id === MARKDOWN_ID) return RESOLVED_MARKDOWN_ID;
    },
    load(id) {
      if (id === RESOLVED_STATIC_ID)
        return staticModuleSource(root, urlRules(), markdownBodies());
      // The site's markdown config (remark/rehype plugins, Shiki), for Markdown drafts.
      if (id === RESOLVED_MARKDOWN_ID)
        return contentConfig && astroConfigFile
          ? `import siteConfig from ${importPath(root, astroConfigFile)}; export const markdownConfig = siteConfig?.markdown;`
          : 'export const markdownConfig = undefined;';
      if (id !== RESOLVED_ID) return;

      // `lines` collects the import statements; the exports below use them.
      const lines: string[] = [];
      // Importing an image makes Vite emit it and gives back its ImageMetadata.
      const skipped = leftOut();
      const pictures = findImages(path.join(root, 'src')).filter(
        (file) => !skipped.has(file),
      );
      const imageEntries = pictures.map((file, i) => {
        lines.push(`import image${i} from ${importPath(root, file)};`);
        return `${jsString(toPosix(path.relative(root, file)))}: image${i}`;
      });

      return [
        ...lines,
        `export const images = { ${imageEntries.join(', ')} };`,
        `export { manifestDir, urlRules } from ${jsString(STATIC_ID)};`,
        // The site's pages, loaded on demand by the render route: the src/pages files, then each page an integration
        // injected (an explicit import, so the page is bundled under the key of its route's component).
        `export const pages = { ${[
          "...import.meta.glob('/src/pages/**/*.{astro,md,mdx,html}')",
          ...injected().map(
            (page) =>
              `${jsString(`/${page.component}`)}: () => import(${importPath(root, page.file)})`,
          ),
        ].join(', ')} };`,
        // The content config compiled with the flavor 2 stubs (schemaStubs).
        contentConfig
          ? `export { collections as cmsCollections } from ${jsString(`${toPosix(path.resolve(root, contentConfig))}?${STUB_QUERY}`)};`
          : 'export const cmsCollections = undefined;',
      ].join('\n');
    },
  };
}

/** The source of `virtual:preview-static`: the manifest folder, found at run time relative to the bundle (not an absolute
 *  path from the build machine), the site's URL rules and whether it has Markdown bodies. It imports only the bundle
 *  folder helper. */
function staticModuleSource(
  root: string,
  urlRules: { base: string; trailingSlash: string },
  markdownBodies: boolean,
): string {
  const bundleFolderFile = path.join(import.meta.dirname, 'bundle-folder.ts');
  return [
    `import { bundleFolder } from ${importPath(root, bundleFolderFile)};`,
    "export const manifestDir = bundleFolder('manifest', import.meta.url);",
    `export const urlRules = ${JSON.stringify(urlRules)};`,
    `export const markdownBodies = ${markdownBodies};`,
  ].join('\n');
}

/** A Markdown or MDX extension in a glob pattern (`*.md`, `*.{md,mdx}`, `*.markdown`). */
const MARKDOWN_IN_PATTERN = /\b(?:md|mdx|markdown)\b/i;
/** A pattern whose last part leaves the extension open (`**\/*`, `*.*`), so it matches Markdown files too. */
const ANY_EXTENSION = /(?:^|[/,])[^/,.]*\*(?:$|,)|\.\*(?:$|,)/;

/** Whether a collection may hold Markdown or MDX bodies: a glob loader whose pattern names one of their extensions or leaves
 *  the extension open. A file loader holds data entries, which have no body. It may say yes for a pattern that matches no
 *  Markdown file (a folder named `md`), which only costs a warm-up; it does not say no for one that does. */
export function hasMarkdownBodies(
  collections: Record<string, { loader?: LoaderInfo | undefined }>,
): boolean {
  return Object.values(collections).some(
    ({ loader }) =>
      loader?.kind === 'glob' &&
      (MARKDOWN_IN_PATTERN.test(loader.pattern) ||
        ANY_EXTENSION.test(loader.pattern)),
  );
}

/** The site's astro.config file, if it has one. */
export function findAstroConfig(root: string): string | undefined {
  return ['mjs', 'js', 'ts', 'mts']
    .map((ext) => path.join(root, `astro.config.${ext}`))
    .find((file) => fs.existsSync(file));
}

export function findImages(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        PICTURE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** What the documents of the manifest hold: the parsed data and body of each content entry, and each data file, as its
 *  text when it does not parse. */
function documentValues(
  root: string,
  store: DataStore,
  scan: ProjectScan,
  buildTimeFields: BuildTimeFields,
): unknown[] {
  const values: unknown[] = [];
  for (const entries of store.values())
    for (const { data, body } of entries.values()) values.push(data, body);
  const documents = shapeDocuments({
    store: new Map(),
    loaderKinds: {},
    scan,
    buildTimeFields,
  });
  for (const { file = '' } of documents) {
    const full = path.join(root, file);
    // A file that buildTimeFields names and the site lacks fails the build later, with its name.
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    try {
      values.push(JSON.parse(text));
    } catch {
      values.push(text);
    }
  }
  return values;
}

/** The images under the site's src/ that the bundle holds, sorted by path, each with the hash of its
 *  bytes (images.json). The bytes are hashed as they are, never decoded. */
function imageManifest(
  root: string,
  leftOut: ReadonlySet<string>,
): ImageRecord[] {
  const src = path.join(root, 'src');
  if (!fs.existsSync(src)) return [];
  return findImages(src)
    .filter((file) => !leftOut.has(file))
    .map((file) => ({
      path: toPosix(path.relative(root, file)),
      hash: revisionOf(fs.readFileSync(file)),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function importPath(root: string, file: string): string {
  return jsString(toPosix(path.resolve(root, file)));
}

/** A JavaScript string literal for `value`, for code this file writes. JSON quoting escapes quotes, backslashes and line
 *  breaks. JSON leaves the angle brackets and the two line separators as they are, so they are written as escapes too:
 *  the literal then cannot end or change the code around it, whatever the path holds. */
export function jsString(value: string): string {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Vite ids use forward slashes and may carry a ?query; Windows paths are
 *  case-insensitive. */
export function normalizeId(id: string): string {
  return toPosix(id.replace(/\?.*/s, '')).toLowerCase();
}

function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}
