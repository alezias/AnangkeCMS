// GET /api/media/public (3.10f): the image files under the site's `public/`, for the public image chooser. Additive and
// read-only. The optional `folder` query narrows the listing to a sub-folder of `public/`; a folder that is absolute or
// climbs above `public/` is refused with `invalid-path`. Hono only routes: the walk is in media/public-images.ts.
import { apiError } from 'cms-contract';
import type { Hono } from 'hono';
import { listPublicImages } from '../media/public-images.ts';
import { errorJson } from './errors.ts';

/** Registers GET /api/media/public on `app`. `siteFolder` is the working copy's site folder. */
export function registerPublicMediaRoutes(app: Hono, siteFolder: string): void {
  app.get('/api/media/public', async (c) => {
    const listing = await listPublicImages(
      siteFolder,
      c.req.query('folder') ?? '',
    );
    if (listing === undefined)
      return errorJson(
        c,
        apiError('invalid-path', {
          message: 'The folder must be inside the public folder',
        }),
      );
    return c.json(listing);
  });
}
