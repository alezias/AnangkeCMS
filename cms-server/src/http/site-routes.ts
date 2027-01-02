// GET /api/site: the site's name, the preview origin and the versions, in one call when the editor
// starts. It needs no bundle. The render isolation settings are the site config's; the `ui` hints stay in GET /api/schema.
// The pages that reload are the config's, and those the current bundle's settings file adds.
import type { RenderIsolationBody, SiteBody, VersionsBody } from 'cms-contract';
import type { Hono } from 'hono';
import { BundleError } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';

/** What GET /api/site answers: the site's name, the preview origin, the render isolation settings, the versions read at
 *  start (site/versions.ts) and the pages the site marks to reload (site/reload-pages.ts). */
export interface SiteRouteDeps {
  readonly site: string;
  readonly previewOrigin: string;
  readonly renderIsolation: RenderIsolationBody;
  readonly versions: VersionsBody;
  readonly reloadPaths: string[];
}

/** The pages the settings file of the current bundle marks. None without a bundle, or with one that does not parse:
 *  the bundle routes report that, and the editor still has to start. */
async function markedByBundle(store: BundleStore): Promise<readonly string[]> {
  try {
    return (await store.current())?.settings?.settings.reload ?? [];
  } catch (error) {
    if (error instanceof BundleError) return [];
    throw error;
  }
}

/** Registers GET /api/site on `app`. */
export function registerSiteRoutes(
  app: Hono,
  deps: SiteRouteDeps,
  store?: BundleStore,
): void {
  app.get('/api/site', async (c) => {
    const marked = store === undefined ? [] : await markedByBundle(store);
    // Set by the session check, so only with a sign-in. Without a name it is their email, which only they see here.
    const user = c.get('user');
    return c.json({
      ...(user && { signedIn: { name: user.name || user.email } }),
      site: deps.site,
      previewOrigin: deps.previewOrigin,
      renderIsolation: deps.renderIsolation,
      versions: deps.versions,
      reloadPaths: [...new Set([...deps.reloadPaths, ...marked])],
    } satisfies SiteBody);
  });
}
