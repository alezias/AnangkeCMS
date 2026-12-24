// GET /api/media/usage: for each image file of the site, the documents and fields that name it. Additive and read-only.
// The answer is built for each request from the working copy, so a save or a delete shows on the next one, and nothing
// is kept between requests. Hono only routes: the index is in references/image-usage.ts.
import { apiError } from 'cms-contract';
import type { Hono } from 'hono';
import type { BundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { GitError } from '../git/exec.ts';
import { imageUsageOf } from '../references/image-usage.ts';
import { listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';

/**
 * Registers GET /api/media/usage on `app`. `siteFolder` is the working copy's site folder. `repo`, when given, counts
 * the documents that a save created and leaves out the ones a save deleted.
 */
export function registerMediaUsageRoutes(
  app: Hono,
  source: BundleSource,
  siteFolder: string,
  repo?: ChangesetRepo,
): void {
  const store = createBundleStore(source);
  app.get('/api/media/usage', (c) =>
    withBundle(c, store, async (bundle) => {
      try {
        const documents = await listedDocumentsOf(bundle, siteFolder, repo);
        return c.json(
          await imageUsageOf({
            siteFolder,
            documents,
            collections: bundle.collections,
          }),
        );
      } catch (error: unknown) {
        if (!(error instanceof GitError)) throw error;
        return errorJson(
          c,
          apiError('changes-unavailable', { message: error.message }),
        );
      }
    }),
  );
}
