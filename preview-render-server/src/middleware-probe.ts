// Finds out, at the end of the build, whether the site has middleware: its own (src/middleware) or one an integration
// added. The preview of unsaved changes does not run that middleware (render/render-page.ts passes no locals), so the
// build says so once. The probe reads Astro's middleware module from the module graph and changes nothing that is built.
import path from 'node:path';
import type { Plugin } from 'vite';

/** The one line the build logs when the site has middleware. */
export const MIDDLEWARE_WARNING =
  'This site has middleware, which the preview of unsaved changes does not run, so a page that reads Astro.locals can look wrong or fail.';

/** The module Astro builds its middleware from: the site's middleware, the integrations' entries and Astro's `sequence`. */
const ASTRO_MIDDLEWARE_MODULE = 'virtual:astro:middleware';

/** An id as the build writes it, so one file compares equal across separators and drive-letter case. */
const comparable = (id: string): string =>
  id.replaceAll('\\', '/').toLowerCase();

export interface MiddlewareProbeOptions {
  /** The site's root folder. Its middleware is `src/middleware`, the file Astro resolves. */
  root: string;
  /** The preview's own middleware file (render-error-middleware.ts), which is not the site's. */
  ownMiddleware: string;
  /** Called when the build has middleware. The caller keeps the flag. */
  onMiddleware(): void;
}

/** A Vite plugin that calls `onMiddleware` when the site has middleware of its own or from an integration. It reads the
 *  module graph at the end of each environment's build, and only that. */
export function middlewareProbe({
  root,
  ownMiddleware,
  onMiddleware,
}: MiddlewareProbeOptions): Plugin {
  return {
    name: 'preview-render-server:middleware-probe',
    async buildEnd(error?: Error) {
      // A failed build has nothing to report, and the notice must not add a second failure to it.
      if (error) return;
      try {
        const siteMiddleware = await this.resolve(
          path.join(root, 'src', 'middleware'),
        );
        const astroMiddleware = await this.resolve('astro:middleware');
        const moduleId = await this.resolve(ASTRO_MIDDLEWARE_MODULE);
        const imported = moduleId
          ? (this.getModuleInfo(moduleId.id)?.importedIds ?? [])
          : [];
        // Astro's own import and the preview's middleware are not the site's; anything else in the module is.
        const known = new Set([comparable(ownMiddleware)]);
        if (astroMiddleware) known.add(comparable(astroMiddleware.id));
        if (siteMiddleware || imported.some((id) => !known.has(comparable(id))))
          onMiddleware();
      } catch {
        // A failure in the probe says nothing: the notice must never break or mark a build.
      }
    },
  };
}
