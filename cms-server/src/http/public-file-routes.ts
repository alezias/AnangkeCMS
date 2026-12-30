// GET /media/public/<public path>: one image of the site's `public/` folder by the path a field holds it by, from the
// working copy or, for an upload that no save has written yet, from its staged bytes. The editor's small pictures ask
// it, and the preview node redirects to it for an image its build does not hold. Read-only. Not guarded against
// cross-site requests: the preview iframe is cross-site by design, and `public/` is what the site shows to everybody.
import { lstat, readFile, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import type { Hono } from 'hono';
import type { BundleStore } from '../bundle/store.ts';
import { linkedPartOf } from '../media/linked.ts';
import { publicFileOf, stagedFileOf } from '../media/public-uploads.ts';
import { readStaged } from '../media/staging.ts';

/** The content type of each extension that is served (those of the public listing). */
const CONTENT_TYPE_OF = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
]);

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // An SVG can carry scripts: opened by itself, on the editor's own origin, the policy runs none of them.
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cross-Origin-Resource-Policy': 'cross-origin',
  // The bytes at a path change: a pull, a save or an undo writes the file.
  'Cache-Control': 'no-store',
};

interface PublicFileRouteDeps {
  /** The site folder of the working copy. */
  readonly siteFolder: string;
  /** `.cms/<site>/staging`. */
  readonly stagingDir: string;
  /** The site's `base` in the current build, undefined at the root or without a build. */
  readonly base: () => Promise<string | undefined>;
  /** `origins.preview`. A `crossorigin` picture and a page's `fetch` reach the route through the preview's redirect,
   *  still under the preview's origin, so that one origin may read the answer. */
  readonly previewOrigin: string;
}

/** The `base` of the current build. A bundle that does not read has none here; the other routes report it. */
export function baseOf(bundles: BundleStore | undefined) {
  return (): Promise<string | undefined> =>
    bundles?.current().then(
      (bundle) => bundle?.identity.base,
      () => undefined,
    ) ?? Promise.resolve(undefined);
}

/** The bytes of `public/<segments>` when it is a file that no link leads to, else undefined. */
async function workingFile(
  siteFolder: string,
  segments: readonly string[],
): Promise<Buffer<ArrayBuffer> | undefined> {
  const path = ['public', ...segments].join('/');
  try {
    if ((await linkedPartOf(siteFolder, path)) !== undefined) return undefined;
    const file = join(siteFolder, path);
    if (!(await lstat(file)).isFile()) return undefined;
    const top = join(await realpath(siteFolder), 'public') + sep;
    const real = await realpath(file);
    if (!real.startsWith(top)) return undefined;
    // readFile allocates a plain ArrayBuffer; the type parameter does not say so.
    return (await readFile(real)) as Buffer<ArrayBuffer>;
  } catch {
    // Missing, or a name the system refuses.
    return undefined;
  }
}

export function registerPublicFileRoutes(
  app: Hono,
  { siteFolder, stagingDir, base, previewOrigin }: PublicFileRouteDeps,
): void {
  app.get('/media/public/*', async (c) => {
    const allowed = { 'Access-Control-Allow-Origin': previewOrigin };
    const notFound = () =>
      new Response('Not Found', { status: 404, headers: allowed });
    const asked = new URL(c.req.url).pathname.slice('/media/public'.length);
    const segments = publicFileOf(asked, await base());
    if (segments === undefined) return notFound();
    // As the preview node reads a path under a base: without it first, then as it is written.
    const written = publicFileOf(asked, undefined);
    let bytes =
      (await workingFile(siteFolder, segments)) ??
      (written && (await workingFile(siteFolder, written)));
    if (bytes === undefined) {
      const staged = await stagedFileOf(stagingDir, segments.at(-1) ?? '');
      if (staged !== undefined) bytes = await readStaged(stagingDir, staged);
    }
    // Every path that `publicFileOf` passes ends in an extension of the map.
    const type = CONTENT_TYPE_OF.get(
      extname(segments.at(-1) ?? '').toLowerCase(),
    ) as string;
    return bytes === undefined
      ? notFound()
      : new Response(bytes, {
          headers: { ...HEADERS, ...allowed, 'Content-Type': type },
        });
  });
}
