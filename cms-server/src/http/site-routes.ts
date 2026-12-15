// GET /api/site: the site's name, the preview origin and the versions, in one call when the editor
// starts. It needs no bundle. The render isolation settings are the site config's; the `ui` hints stay in GET /api/schema.
import type { RenderIsolationBody, SiteBody, VersionsBody } from 'cms-contract';
import type { Hono } from 'hono';

/** What GET /api/site answers: the site's name, the preview origin, the render isolation settings, the versions read at
 *  start (site/versions.ts) and the pages the site marks to reload (site/reload-pages.ts). */
export interface SiteRouteDeps {
  readonly site: string;
  readonly previewOrigin: string;
  readonly renderIsolation: RenderIsolationBody;
  readonly versions: VersionsBody;
  readonly reloadPaths: string[];
}

/** Registers GET /api/site on `app`. */
export function registerSiteRoutes(app: Hono, deps: SiteRouteDeps): void {
  app.get('/api/site', (c) =>
    c.json({
      site: deps.site,
      previewOrigin: deps.previewOrigin,
      renderIsolation: deps.renderIsolation,
      versions: deps.versions,
      reloadPaths: deps.reloadPaths,
    } satisfies SiteBody),
  );
}
