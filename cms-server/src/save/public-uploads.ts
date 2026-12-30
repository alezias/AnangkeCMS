// The copy of an uploaded public image into `public/`. The field already holds the file's final path, so no value is
// rewritten: a new or changed path whose file is staged gets its copy listed in `ctx.copies`. The stage only reads.
import { join } from 'node:path';
import { apiError } from 'cms-contract';
import { publicFileOf, stagedFileOf } from '../media/public-uploads.ts';
import { readStaged } from '../media/staging.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext, SaveStage } from './context.ts';
import { MEDIA_COLLISION, readIfExists } from './images.ts';
import { isMarkdownDocument } from './markdown.ts';
import { newImagePathsOf } from './warnings.ts';

/** One refusal, in the shape of a FieldError with a code. */
interface UploadError {
  readonly key: string;
  readonly path: readonly (string | number)[];
  readonly message: string;
  readonly code: string;
}

/** The copy that one field needs, or the refusal of it; undefined when its value names no staged upload. */
async function uploadOf(
  text: string,
  ctx: SaveContext,
): Promise<{ to: string; from: string; taken: boolean } | undefined> {
  const segments = publicFileOf(text, ctx.bundle.identity.base);
  if (segments === undefined) return undefined;
  const { stagingDir } = ctx.media;
  const staged = await stagedFileOf(stagingDir, segments.at(-1) ?? '');
  const bytes =
    staged === undefined ? undefined : await readStaged(stagingDir, staged);
  if (staged === undefined || bytes === undefined) return undefined;
  const to = ['public', ...segments].join('/');
  const existing = await readIfExists(join(ctx.siteFolder, to));
  return {
    to,
    from: join(stagingDir, staged),
    // A file of this name with other bytes is another picture: the value must never come to mean it.
    taken: existing !== undefined && !existing.equals(bytes),
  };
}

/** The paths of one change that need a copy, added to `copies`, or to `errors` when the name holds another picture. */
async function collect(
  change: SaveChange,
  ctx: SaveContext,
  copies: Map<string, string>,
  errors: UploadError[],
): Promise<void> {
  const markdown = isMarkdownDocument(change.document, ctx);
  const images = newImagePathsOf(change, ctx, { unknownImages: 'include' });
  for (const { path, text } of images) {
    const upload = await uploadOf(text, ctx);
    if (upload === undefined) continue;
    if (upload.taken) {
      errors.push({
        key: change.document,
        path: markdown ? ['data', ...path] : path,
        message: `Another image is already saved as "${upload.to}". Pick a different image.`,
        code: MEDIA_COLLISION,
      });
      continue;
    }
    // A file that holds these bytes already is listed too, so the commit holds it; the write stage copies nothing.
    copies.set(upload.to, upload.from);
  }
}

/** The stage: answers 422 `media-collision` for a name that holds other bytes, else adds the copies to `ctx.copies`. */
export const copyPublicUploads: SaveStage = async (ctx) => {
  const copies = new Map<string, string>();
  const errors: UploadError[] = [];
  for (const change of ctx.changes)
    if (!change.deleted) await collect(change, ctx, copies, errors);
  if (errors.length > 0) return apiError('invalid', { errors });
  if (copies.size > 0)
    ctx.copies = [
      ...ctx.copies,
      ...[...copies].map(([to, from]) => ({ from, to })),
    ];
  return undefined;
};
