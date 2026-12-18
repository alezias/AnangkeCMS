// POST /__preview/warm: the editor calls it when an editing session starts,
// together with loading the document. On a site with Markdown or MDX bodies it
// loads the site's markdown config, builds the Markdown renderer and loads the
// allowed code languages (about a second and 90 MB at most), so the
// first draft render, after the first keystroke, is fast. Nodes that only
// serve static pages never pay for it. Answers 204 when done; calling it again
// is free.

import { markdownBodies } from 'virtual:preview-static';
import type { APIRoute } from 'astro';
import { markdown } from './overlay/markdown-instance.ts';
import { methodNotAllowed, rejectCrossSite } from './request-guard.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const rejection = rejectCrossSite(request);
  if (rejection) return rejection;
  // A site whose collections hold no Markdown or MDX body never renders one, so it does not load the markdown config.
  if (markdownBodies) await markdown.warmUp();
  return new Response(null, { status: 204 });
};

/** Any other method. */
export const ALL: APIRoute = () => methodNotAllowed('POST');
