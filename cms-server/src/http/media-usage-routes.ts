// GET /api/media/usage: for each image file of the site, the documents and fields that name it. Additive and read-only.
// The answer is built for each request from the working copy, so a save or a delete shows on the next one, and nothing
// is kept between requests. The documents are those of the collection lists, so a document published since the bundle
// was built is counted before the next bundle. Hono only routes: the index is in
// references/image-usage.ts.
import { apiError } from 'cms-contract';
import type { Hono } from 'hono';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';
import type { ChangedPath } from '../git/sync.ts';
import { SOURCE_IMAGE_EXTENSION } from '../media/public-images.ts';
import { imageUsageOf } from '../references/image-usage.ts';
import { listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';

/** The documents the index reads, and whether they are all of the working copy's. */
interface Listed {
  readonly documents: DocumentEntry[];
  readonly complete: boolean;
}

/**
 * The documents the lists are read from. Complete when every file that differs is an image or the
 * file of a listed document: any other one (a new document that does not parse, a new collection, code) may use an
 * image. Not complete without a repo, or without a commit that git can compare with.
 */
async function documentsSinceBundle(
  bundle: Bundle,
  siteFolder: string,
  repo: Repo | undefined,
): Promise<Listed> {
  const documents = await listedDocumentsOf(bundle, siteFolder, repo);
  const commit = bundle.identity.siteCommit;
  if (repo === undefined || commit === null)
    return { documents, complete: false };
  let since: ChangedPath[];
  try {
    since = await repo.changedPaths(commit);
  } catch (error: unknown) {
    if (!(error instanceof GitError)) throw error;
    return { documents, complete: false };
  }
  const counted = new Set(documents.map((document) => document.file));
  const complete = since.every(
    ({ path, status }) =>
      status === 'deleted' ||
      counted.has(path) ||
      SOURCE_IMAGE_EXTENSION.test(path),
  );
  return { documents, complete };
}

/**
 * Registers GET /api/media/usage on `app`. `siteFolder` is the working copy's site folder. `repo`, when given, counts
 * the documents that a save created and leaves out the ones a save deleted.
 */
export function registerMediaUsageRoutes(
  app: Hono,
  store: BundleStore,
  siteFolder: string,
  repo?: Repo,
): void {
  app.get('/api/media/usage', (c) =>
    withBundle(c, store, async (bundle) => {
      try {
        const { documents, complete } = await documentsSinceBundle(
          bundle,
          siteFolder,
          repo,
        );
        const usage = await imageUsageOf({
          siteFolder,
          documents,
          collections: bundle.collections,
        });
        return c.json({ ...usage, complete });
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
