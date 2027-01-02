// POST /api/media and GET /media/staging/<file>. Hono only
// routes: the checks and the files live in media/ and in body.ts and guard.ts.
import { apiError, MAX_UPLOAD_BYTES, type MediaBody } from 'cms-contract';
import { Hono } from 'hono';
import { type MediaFormat, measureImage } from '../media/measure.ts';
import { recordMedia } from '../media/metadata.ts';
import { publicUploadPath } from '../media/public-uploads.ts';
import { readStaged, stagedFormat, stageImage } from '../media/staging.ts';
import { stripMetadata } from '../media/strip/strip.ts';
import type { FormValue } from '../references/public-form.ts';
import { BodyTooLargeError, readBody } from './body.ts';
import { errorResponse } from './errors.ts';
import { rejectUnlessContentType } from './guard.ts';
import { refusedSince } from './roles.ts';

export interface MediaRouteDeps {
  /** `.cms/<site>/staging`. */
  stagingDir: string;
  /** `.cms/<site>/media.json`. */
  mediaFile: string;
  /** The CMS origin without a trailing slash. The upload's URL is built on it, because the preview iframe is another origin. */
  cmsOrigin: string;
  /** Where an upload for a public image field goes. Without it `?for=public` is not served. */
  publicUploads?: PublicUploadTarget | undefined;
}

interface PublicUploadTarget {
  /** The site folder of the working copy. */
  readonly siteFolder: string;
  /** `media.publicFolder`, from `public/`. */
  readonly publicFolder: string;
  /** The site's `base` in the current build. */
  readonly base: () => Promise<string | undefined>;
  /** The value whose form the path takes, from the value the field holds (`formValueOf`). Without it, that value. */
  readonly formValue?: FormValue | undefined;
}

// The types an upload may declare. Only the bytes decide the file's extension.
const UPLOAD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
]);

const CONTENT_TYPE_OF: Record<MediaFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
};

const tooLarge = () =>
  errorResponse(
    apiError('media-size', {
      message: 'Image must be between 1 byte and 10 MB',
    }),
  );

export function mediaRoutes(deps: MediaRouteDeps): Hono {
  const app = new Hono();

  app.post('/api/media', async (c) => {
    const request = c.req.raw;
    const rejection = rejectUnlessContentType(request, /^image\//);
    if (rejection) return rejection;

    // The type before any parameter, ignoring spaces around it.
    const declared = (request.headers.get('content-type') ?? '')
      .replace(/;.*/s, '')
      .trim();
    if (!UPLOAD_TYPES.has(declared)) {
      return errorResponse(
        apiError('media-type', {
          message: `Supported types: ${[...UPLOAD_TYPES].join(', ')}`,
        }),
      );
    }

    const forPublic = c.req.query('for') === 'public';
    if (forPublic && deps.publicUploads === undefined)
      return errorResponse(apiError('not_found', {}));

    let bytes: Uint8Array;
    try {
      bytes = await readBody(request, MAX_UPLOAD_BYTES);
    } catch (error) {
      if (error instanceof BodyTooLargeError) return tooLarge();
      throw error;
    }
    const refused = refusedSince(c);
    if (refused !== undefined) return refused;

    // An empty body, an SVG, a TIFF or a bomb is refused with 415.
    const source = await measureImage(bytes);
    // The hidden data goes before the hash, so the name, the copy check and the stored file are those of the clean
    // image. A file the cleaner cannot parse is refused: it must not be stored with that data in it.
    const clean = source && stripMetadata(bytes, source.format);
    // The numbers are read from the stored bytes: they depend on the orientation and the boxes that are kept.
    const measures = clean && (await measureImage(clean));
    if (clean === undefined || measures === undefined) {
      return errorResponse(
        apiError('media-unreadable', { message: 'Not a readable image' }),
      );
    }
    const { id, name } = await stageImage(
      deps.stagingDir,
      clean,
      measures.format,
    );
    await recordMedia(deps.mediaFile, id, measures);
    const body: MediaBody = {
      id,
      url: `${deps.cmsOrigin}/media/staging/${name}`,
      ...measures,
    };
    if (!forPublic || deps.publicUploads === undefined)
      return c.json(body, 201);
    const { siteFolder, publicFolder, base, formValue } = deps.publicUploads;
    const prefix = await base();
    const current = c.req.query('current');
    const path = await publicUploadPath({
      siteFolder,
      publicFolder,
      base: prefix,
      name: c.req.query('name') ?? '',
      current: formValue ? await formValue(current, prefix) : current,
      id,
      format: measures.format,
    });
    return c.json({ ...body, path }, 201);
  });

  // Not guarded against cross-site requests: the preview iframe is cross-site by design.
  // The name is a hash, so it cannot be guessed.
  app.get('/media/staging/:file', async (c) => {
    const name = c.req.param('file');
    const format = stagedFormat(name);
    const bytes =
      format === undefined
        ? undefined
        : await readStaged(deps.stagingDir, name);
    if (format === undefined || bytes === undefined) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(bytes, {
      headers: {
        'Content-Type': CONTENT_TYPE_OF[format],
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  });

  return app;
}
