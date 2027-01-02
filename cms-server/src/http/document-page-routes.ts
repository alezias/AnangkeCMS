// GET /api/documents/page?key=: the page of the site that shows one document, which the editor asks for when a document opens,
// and what is known when there is none. It only reads: the address books of the preview node (preview/address-book.ts), and
// the bundle and the changes of the saves, as the list reads them. Nothing of it is logged. Hono only routes: the rules are
// in preview/document-page.ts.
//
// New page asks two things more: GET /api/documents/page-kinds, the collections whose entries have pages, from the same
// books; and POST /api/documents/page-address, where the site would show a draft, which the preview node answers from the
// site's own code.

import {
  apiError,
  type DocumentPageBody,
  type DraftPageBody,
  draftPageRequestSchema,
  type PageKindsBody,
  withoutBase,
} from 'cms-contract';
import type { Hono } from 'hono';
import { pageEntriesOf } from 'preview-contract';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { collectionOf } from '../documents/paths.ts';
import { holdingFileOfCreate } from '../documents/plan-write.ts';
import { unusualFiles } from '../documents/unusual-files.ts';
import { GitError } from '../git/exec.ts';
import type { Logger } from '../log.ts';
import { sourceMediaOf } from '../media/source-images.ts';
import type { AddressBooks } from '../preview/address-book.ts';
import {
  type createPreviewClient,
  PreviewUnavailableError,
} from '../preview/client.ts';
import { pageOfDocument } from '../preview/document-page.ts';
import { placesNaming } from '../references/document-usage.ts';
import type { MediaFiles } from '../save/context.ts';
import { mediaMapOf } from '../save/validate.ts';
import { collectionsWithSettings } from '../site/settings.ts';
import { listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { writeBody } from './changes-routes.ts';
import { errorJson } from './errors.ts';

type PreviewNodeShownAt = ReturnType<typeof createPreviewClient>['shownAt'];

export interface DocumentPageRouteDeps {
  readonly store: BundleStore;
  readonly books: AddressBooks;
  /** The working copy's site folder. */
  readonly siteFolder: string;
  /** The site config's collections, for their permalinks. */
  readonly collections?: CmsConfig['collections'] | undefined;
  /** Counts the documents a save created and leaves out the ones it deleted. */
  readonly repo?: ChangesetRepo | undefined;
  /** What a draft's address is asked with. Without it no address is told. */
  readonly drafts?:
    | {
        readonly shownAt: PreviewNodeShownAt;
        readonly media: MediaFiles;
        /** config.media.folder. */
        readonly mediaFolder: string;
        readonly log: Logger;
      }
    | undefined;
}

/** Registers GET /api/documents/page, and the two routes of New page, on `app`. */
export function registerDocumentPageRoutes(
  app: Hono,
  {
    store,
    books,
    siteFolder,
    collections = {},
    repo,
    drafts,
  }: DocumentPageRouteDeps,
): void {
  app.get('/api/documents/page-kinds', (c) =>
    withBundle(c, store, async () => {
      const { now, complete } = await books.read();
      const book = complete ?? now?.book;
      const named = (book?.addresses ?? []).flatMap(({ own }) => {
        // A document the settings file only names for one address says nothing of where a new one would be.
        const name =
          own === undefined || own.rule === 'pages'
            ? undefined
            : collectionOf(own.document);
        return name === undefined ? [] : [name];
      });
      // While the node builds a book, the one before it may lack a kind.
      const pending = now === undefined || now.book.state === 'building';
      return c.json({
        collections: [...new Set(named)],
        ...(pending ? { pending: true } : {}),
      } satisfies PageKindsBody);
    }),
  );

  if (drafts !== undefined)
    app.post('/api/documents/page-address', async (c) => {
      const body = await writeBody(c);
      if (typeof body !== 'string') return body;
      const asked = draftPageRequestSchema.safeParse(jsonOf(body));
      if (!asked.success)
        return errorJson(
          c,
          apiError('invalid-body', {
            message: 'Give a document key and its value.',
          }),
        );
      const { key, value, file: named } = asked.data;
      return withBundle(c, store, async (bundle) => {
        const documents = Object.fromEntries([[key, value]]);
        // A relative image is named from the file the document has, or will have once it is saved.
        const collection = collectionOf(key);
        const planned = {
          collections: bundle.collections,
          config: {
            collections: collectionsWithSettings(collections ?? {}, bundle),
          },
        };
        const built = bundle.documents.get(key)?.file;
        const file =
          built ??
          named ??
          (collection === undefined
            ? undefined
            : holdingFileOfCreate(
                collection,
                key.slice(collection.length + 1),
                planned,
              ));
        const files =
          built === undefined
            ? unusualFiles([{ key, file }], planned)
            : undefined;
        // The staged and the source images the draft names: without them the site cannot read it.
        const media = {
          ...(await sourceMediaOf({
            siteFolder,
            cmsOrigin: drafts.media.cmsOrigin,
            bundle,
            documents: [
              {
                key,
                value,
                file,
                markdown: file !== undefined && /\.mdx?$/.test(file),
              },
            ],
          })),
          ...(await mediaMapOf(drafts.media, drafts.mediaFolder, drafts.log)),
        };
        try {
          const answer = await drafts.shownAt(documents, media, files);
          if ('errors' in answer)
            return c.json({
              errors: answer.errors
                .filter((error) => error.key === key)
                .map((error) => error.path),
            } satisfies DraftPageBody);
          const found = answer.addresses.find(
            ({ own }) => own.document === key,
          );
          return c.json(
            (found === undefined
              ? {}
              : {
                  path: withoutBase(bundle.identity.base, found.path),
                }) satisfies DraftPageBody,
          );
        } catch (error: unknown) {
          if (!(error instanceof PreviewUnavailableError)) throw error;
          // Not an answer for the draft: the editor asks again.
          return errorJson(
            c,
            apiError('preview-unavailable', { message: error.message }),
          );
        }
      });
    });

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
          pages: new Map(
            pageEntriesOf(bundle.settings?.settings).flatMap(
              ([address, { document }]) =>
                document === undefined ? [] : [[address, document]],
            ),
          ),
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

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
