// GET /api/media/public: the image files under the site's `public/`, for the public image chooser. Additive and
// read-only. The optional `folder` query narrows the listing to a sub-folder of `public/`; a folder that is absolute or
// climbs above `public/` is refused with `invalid-path`. The optional `current` query is the value the field holds: the
// paths are answered in its form. Hono only routes: the walk is in media/public-images.ts.
import { apiError } from 'cms-contract';
import type { Hono } from 'hono';
import { listPublicImages, PUBLIC_IMAGE_CAP } from '../media/public-images.ts';
import { publicValueOf } from '../media/public-uploads.ts';
import type { FormValue } from '../references/public-form.ts';
import { errorJson } from './errors.ts';

/** Registers GET /api/media/public on `app`. `siteFolder` is the working copy's site folder, and `base` the site's
 *  `base` in the current build. `formValue` gives the value whose form the paths take (`formValueOf`). */
export function registerPublicMediaRoutes(
  app: Hono,
  siteFolder: string,
  base: () => Promise<string | undefined>,
  formValue?: FormValue,
): void {
  app.get('/api/media/public', async (c) => {
    const prefix = await base();
    const asked = c.req.query('current');
    const current = formValue ? await formValue(asked, prefix) : asked;
    const listing = await listPublicImages(
      siteFolder,
      c.req.query('folder') ?? '',
      PUBLIC_IMAGE_CAP,
      (segments) => publicValueOf(segments, current, prefix),
    );
    if (listing === undefined)
      return errorJson(
        c,
        apiError('invalid-path', {
          message: 'The folder is not inside the public folder',
        }),
      );
    return c.json(listing);
  });
}
