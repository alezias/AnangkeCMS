// Binds the render handlers to the running preview build: the page modules,
// the manifests next to the bundle, the Container with the site's renderers
// and the content shim's validate. Imports virtual modules, so only the build
// can load it; the logic worth testing is in handlers.ts and render-page.ts.
import fs from 'node:fs';
import path from 'node:path';
import { manifest } from 'virtual:astro:manifest';
import { renderers } from 'virtual:astro:renderers';
import { manifestDir, pages, urlRules } from 'virtual:preview-site';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { SETTINGS_MANIFEST } from 'preview-contract';
import { CLIENT_DATA_FILE } from '../client-data.ts';
import type {
  BuildTimeFields,
  DocumentRecord,
  RouteRecord,
} from '../manifest/types.ts';
import { validate } from '../overlay/content-shim.ts';
import { runModuleLoad } from '../overlay/context.ts';
import type { AddressDeps } from './addresses.ts';
import { islandResolver } from './islands.ts';
import { declaredPagesOf } from './own-document.ts';
import type { PageModule } from './render-page.ts';
import { renderPage } from './render-page.ts';
import { containerSiteOptions } from './site.ts';

// Written by the build before the server starts and never changed after.
const cache = new Map<string, unknown>();
function readManifest<T>(name: string): T | undefined {
  if (!cache.has(name)) {
    const file = path.join(manifestDir, name);
    cache.set(
      name,
      fs.existsSync(file)
        ? JSON.parse(fs.readFileSync(file, 'utf8'))
        : undefined,
    );
  }
  return cache.get(name) as T | undefined;
}

// One container for the process, with the renderers the site's integrations
// registered (React, MDX, ...): without them hydrated components fail with
// NoMatchingRenderer. `resolve` points the islands at the built chunks.
// Renders don't share state. The site's `site` comes from bundle.json, so
// Astro.site is set when the site has one (see site.ts).
let container: Promise<AstroContainer> | undefined;
const resolve = islandResolver(manifest.entryModules, urlRules.base);
const getContainer = () =>
  (container ??= AstroContainer.create({
    renderers: renderers as never,
    resolve: async (specifier) => resolve(specifier),
    ...containerSiteOptions(readManifest<unknown>('bundle.json')),
  }));

// For the life of the process, as what the site's modules keep is.
const readByPaths = new Set<string>();

const siteOfBuild: AddressDeps['site'] = () => ({
  readByPaths,
  routes: readManifest<RouteRecord[]>('routes.json') ?? [],
  rules: urlRules,
  loadPage: (route) =>
    runModuleLoad(() => pages[`/${route.component}`]?.()) as
      | Promise<PageModule>
      | undefined,
});

export const deps: AddressDeps = {
  site: siteOfBuild,
  renderPage: async (url) => {
    const containerInstance = await getContainer();
    return renderPage(
      {
        ...siteOfBuild(),
        renderToString: (component, options) =>
          containerInstance.renderToString(component as never, options),
      },
      url,
    );
  },
  validate,
  builtDocuments: () => readManifest<DocumentRecord[]>('documents.json'),
  declaredPages: () =>
    declaredPagesOf(readManifest<unknown>(SETTINGS_MANIFEST)),
  probeSetup: () => ({
    buildTimeFields: readManifest<BuildTimeFields>('build-time.json') ?? {},
    clientRead: readManifest<string[]>(CLIENT_DATA_FILE) ?? [],
  }),
};
