// GET /api/documents/page?key=: the page of the site that shows one document, which the editor asks for when a document opens,
// and what is known when there is none. It only reads: the address books of the preview node (preview/address-book.ts), and
// the bundle and the changes of the saves, as the list reads them. Nothing of it is logged. Hono only routes: the rules are
// in preview/document-page.ts.
import { apiError, type DocumentPageBody } from 'cms-contract';
import type { Hono } from 'hono';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { GitError } from '../git/exec.ts';
import type { AddressBooks } from '../preview/address-book.ts';
import { pageOfDocument } from '../preview/document-page.ts';
import { placesNaming } from '../references/document-usage.ts';
import { collectionsWithSettings } from '../site/settings.ts';
import { listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';

export interface DocumentPageRouteDeps {
  readonly store: BundleStore;
  readonly books: AddressBooks;
  /** The working copy's site folder. */
  readonly siteFolder: string;
  /** The site config's collections, for their permalinks. */
  readonly collections?: CmsConfig['collections'] | undefined;
  /** Counts the documents a save created and leaves out the ones it deleted. */
  readonly repo?: ChangesetRepo | undefined;
}

/** Registers GET /api/documents/page on `app`. */
export function registerDocumentPageRoutes(
  app: Hono,
  { store, books, siteFolder, collections = {}, repo }: DocumentPageRouteDeps,
): void {
  app.get('/api/documents/page', (c) =>
    withBundle(c, store, async (bundle) => {
      const key = c.req.query('key');
      if (key === undefined || key === '')
        return errorJson(
          c,
          apiError('missing-query', { message: 'Give a document key.' }),
        );
      try {
        const documents = await listedDocumentsOf(bundle, siteFolder, repo);
        if (!documents.some((document) => document.key === key))
          return errorJson(
            c,
            apiError('unknown-document', {
              message: `The bundle has no document "${key}".`,
            }),
          );
        const page = await pageOfDocument({
          key,
          books: await books.read(),
          bundleId: bundle.identity.bundleId,
          built: bundle.documents,
          base: bundle.identity.base,
          pages: new Map(Object.entries(bundle.settings?.settings.pages ?? {})),
          permalinks: new Map(
            Object.entries(
              collectionsWithSettings(collections, bundle),
            ).flatMap(([name, { permalink }]) =>
              permalink === undefined ? [] : [[name, permalink] as const],
            ),
          ),
          // Astro's own routes, such as the one of its server islands, and the preview's start with `/_`: no page of a site does.
          onDemand: bundle.routes
            .filter(
              ({ type, dynamic, hasStaticPaths, pattern }) =>
                type === 'page' &&
                dynamic &&
                !hasStaticPaths &&
                !pattern.startsWith('/_'),
            )
            .map(({ pattern }) => pattern),
          referrers: async () => {
            const places = await placesNaming({
              siteFolder,
              key,
              documents,
              collections: bundle.collections,
              nameOf: () => '',
            });
            return places.map(({ document }) => document);
          },
        });
        return c.json(page satisfies DocumentPageBody);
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
