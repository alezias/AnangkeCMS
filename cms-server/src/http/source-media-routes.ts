// GET /api/media/source and GET /media/source/<hash>: the images under the site's `src/` folder, for the chooser of an
// `image()` field, and their bytes for the preview. Additive and read-only. Hono only routes: the walk is in
// media/public-images.ts and the file checks are in media/source-images.ts.
import { apiError, sourceMediaQuerySchema } from 'cms-contract';
import type { Hono } from 'hono';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { ChangesetRepo } from '../documents/changeset.ts';
import { collectionOf } from '../documents/paths.ts';
import { holdingFileOfCreate } from '../documents/plan-write.ts';
import { GitError } from '../git/exec.ts';
import { imageRefOf } from '../media/image-ref.ts';
import { listSourceImages, PUBLIC_IMAGE_CAP } from '../media/public-images.ts';
import {
  readSourceImage,
  SOURCE_CONTENT_TYPE,
  sourceMediaEntry,
} from '../media/source-images.ts';
import { listedDocumentsOf, withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';
import { rejectCrossSite } from './guard.ts';

/** How many files are measured at once. */
const MEASURE_CONCURRENCY = 8;

export interface SourceMediaRouteDeps {
  readonly bundles: BundleStore;
  /** The site folder of the working copy. */
  readonly siteFolder: string;
  /** origins.cms: the address of a media entry is built on it, because the preview iframe is another origin. */
  readonly cmsOrigin: string;
  /** The documents that saves created, when there is a repo. */
  readonly repo?: ChangesetRepo | undefined;
  /** The site config's collections: the format of a new document's file. */
  readonly collections?: CmsConfig['collections'] | undefined;
  /** The most files one answer holds. */
  readonly cap?: number;
}

export function registerSourceMediaRoutes(
  app: Hono,
  deps: SourceMediaRouteDeps,
): void {
  const { siteFolder, cmsOrigin } = deps;

  app.get('/api/media/source', async (c) => {
    const refused = rejectCrossSite(c.req.raw);
    if (refused !== null) return refused;
    const query = sourceMediaQuerySchema.safeParse({
      document: c.req.query('document'),
      current: c.req.query('current'),
      file: c.req.query('file'),
    });
    if (!query.success)
      return errorJson(
        c,
        apiError('missing-query', { message: 'Give document.' }),
      );
    const { document: key, current, file: named } = query.data;
    return withBundle(c, deps.bundles, async (bundle) => {
      let holding = bundle.documents.get(key)?.file;
      if (holding === undefined) {
        try {
          const listed = await listedDocumentsOf(bundle, siteFolder, deps.repo);
          holding = listed.find((document) => document.key === key)?.file;
        } catch (error: unknown) {
          if (!(error instanceof GitError)) throw error;
          return errorJson(
            c,
            apiError('changes-unavailable', { message: error.message }),
          );
        }
      }
      // A new document has no file yet: it is the one the save will write. The named one only gives the folder the
      // relative paths start from, and is never read.
      holding ??= named;
      const collection = collectionOf(key);
      if (holding === undefined && collection !== undefined)
        holding = holdingFileOfCreate(
          collection,
          key.slice(collection.length + 1),
          {
            collections: bundle.collections,
            config: { collections: deps.collections ?? {} },
          },
        );
      if (holding === undefined || /^\/|(?:^|\/)\.\.(?:\/|$)/.test(holding))
        return errorJson(c, apiError('not_found', {}));
      const document = holding;
      const bundled = new Set(bundle.images.map((image) => image.path));
      const found = await listSourceImages(
        siteFolder,
        deps.cap ?? PUBLIC_IMAGE_CAP,
      );
      const files = [];
      for (let at = 0; at < found.files.length; at += MEASURE_CONCURRENCY) {
        const listed = await Promise.all(
          found.files.slice(at, at + MEASURE_CONCURRENCY).map(async (file) => {
            const path = imageRefOf(document, file, current);
            // The build has read what images.json holds. Any other file is read now, and left out if it cannot be.
            if (bundled.has(file)) return { file, path };
            const media = await sourceMediaEntry(siteFolder, cmsOrigin, file);
            return media && { file, path, media };
          }),
        );
        files.push(...listed.filter((entry) => entry !== undefined));
      }
      return c.json({ files, truncated: found.truncated });
    });
  });

  // Not guarded against cross-site requests: the preview iframe is cross-site by design. The address holds the hash of
  // the bytes, so it cannot be guessed, and a changed file no longer answers at it.
  app.get('/media/source/:hash', async (c) => {
    const file = c.req.query('path') ?? '';
    const image = await readSourceImage(siteFolder, file);
    if (image === undefined || image.hash !== c.req.param('hash'))
      return new Response('Not Found', { status: 404 });
    // Every extension a source image can have is in the map.
    const type = SOURCE_CONTENT_TYPE.get(image.extension) as string;
    return new Response(image.bytes, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        // An SVG can carry scripts: opened by itself, the policy runs none of them.
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  });
}
