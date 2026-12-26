// GET /api/documents/usage?key=: the places that name one document, which the editor asks for before it offers a delete. The
// places are read from the bundle's documents and the changes of the saves, as the list and the delete check read them, so a
// save shows on the next request. Hono only routes: the places are found in references/document-usage.ts.
import { apiError, type DocumentUsageBody, documentName } from 'cms-contract';
import type { Hono } from 'hono';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { collectionOf, dataCollectionOf } from '../documents/paths.ts';
import { GitError } from '../git/exec.ts';
import { placesNaming } from '../references/document-usage.ts';
import { collectionsWithSettings } from '../site/settings.ts';
import { labelOf, listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';

/**
 * Registers GET /api/documents/usage on `app`. `siteFolder` is the working copy's site folder. `collections` is the site
 * config's, for the collection labels that the list names documents with. `repo`, when given, counts the documents a save
 * created and leaves out the ones it deleted.
 */
export function registerDocumentUsageRoutes(
  app: Hono,
  store: BundleStore,
  siteFolder: string,
  collections: CmsConfig['collections'] = {},
  repo?: ChangesetRepo,
): void {
  app.get('/api/documents/usage', (c) =>
    withBundle(c, store, async (bundle) => {
      const key = c.req.query('key');
      if (key === undefined || key === '')
        return errorJson(
          c,
          apiError('missing-query', { message: 'Give a document key.' }),
        );
      try {
        const documents = await listedDocumentsOf(bundle, siteFolder, repo);
        const configured = collectionsWithSettings(collections, bundle);
        const places = await placesNaming({
          siteFolder,
          key,
          documents,
          collections: bundle.collections,
          nameOf: (documentKey, data) => {
            const collection = documentKey.startsWith('data:')
              ? dataCollectionOf(documentKey)
              : collectionOf(documentKey);
            return documentName(
              documentKey,
              data,
              collection === undefined
                ? undefined
                : labelOf(configured, collection).label,
            );
          },
        });
        return c.json({ places } satisfies DocumentUsageBody);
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
