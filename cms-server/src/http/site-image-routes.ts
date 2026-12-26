// GET /api/media/file: the picture an `image()` field of a document names, for its thumbnail. Read-only. Hono only
// routes: the path checks are in media/site-image.ts.
import { createHash } from 'node:crypto';
import { apiError, mediaFileQuerySchema } from 'cms-contract';
import type { Hono } from 'hono';
import { readSiteImage } from '../media/site-image.ts';
import { errorJson } from './errors.ts';
import { rejectCrossSite } from './guard.ts';

/** The headers of every picture. An SVG can carry scripts: opened by itself, the policy runs none of them. */
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  // Kept, and asked about again each time: a pull can change the bytes under the same name.
  'Cache-Control': 'private, no-cache',
};

/** Registers GET /api/media/file on `app`. `siteFolder` is the working copy's site folder. */
export function registerSiteImageRoutes(app: Hono, siteFolder: string): void {
  app.get('/api/media/file', async (c) => {
    const refused = rejectCrossSite(c.req.raw);
    if (refused !== null) return refused;
    const query = mediaFileQuerySchema.safeParse({
      from: c.req.query('from'),
      path: c.req.query('path'),
    });
    if (!query.success)
      return errorJson(
        c,
        apiError('missing-query', { message: 'Give from and path.' }),
      );
    const image = await readSiteImage(
      siteFolder,
      query.data.from,
      query.data.path,
    );
    if (image === undefined) return errorJson(c, apiError('not_found', {}));
    // The revision of the file: its hash.
    const etag = `"${createHash('sha256').update(image.bytes).digest('hex')}"`;
    const headers = { ...HEADERS, ETag: etag };
    if (c.req.header('if-none-match') === etag)
      return new Response(null, { status: 304, headers });
    return new Response(image.bytes, {
      headers: { ...headers, 'Content-Type': image.contentType },
    });
  });
}
