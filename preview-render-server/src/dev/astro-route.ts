// GET /__dev/astro: the package.json of the Astro that this bundle's bare `astro` imports resolve to, from the bundle's
// own location. The own-Astro e2e test reads it. Injected only when the build runs with PREVIEW_DEV=1.
import { fileURLToPath } from 'node:url';
import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = () =>
  Response.json({
    packageJson: fileURLToPath(import.meta.resolve('astro/package.json')),
  });
