// The request side of the CMS API. A route parses what it reads with these schemas; nothing is cast.
import { z } from 'zod';
import { pathSegmentSchema } from './shapes.ts';

// A key with a control character (a line break, a tab) would break its line of the commit message (save/write.ts).
function hasControl(text: string): boolean {
  return [...text].some((char) => char < ' ' || char === '\u007f');
}

// The messages name only the rule: the path of an issue (`changes.0.data`) already names the field.
const documentKeySchema = z
  .string({ error: 'must be a string' })
  .min(1, { error: 'must not be empty' })
  .refine((key) => !hasControl(key), {
    error: 'must not contain control characters',
  });

const changeSchema = z
  .object({
    document: documentKeySchema,
    baseRevision: z.string({ error: 'must be a string or null' }).nullable(),
    deleted: z.boolean({ error: 'must be true or false' }).optional(),
    data: z.unknown().optional(),
    // The file a create writes, from the site folder, when it is not the usual one of its id.
    file: z.string({ error: 'must be a string' }).optional(),
  })
  .refine((change) => change.deleted === true || change.data !== undefined, {
    error: 'is needed unless "deleted" is true',
    path: ['data'],
  })
  .refine(
    (change) =>
      change.file === undefined ||
      (change.baseRevision === null && change.deleted !== true),
    { error: 'is for a new document only', path: ['file'] },
  );

/** The body of PUT /api/changes: `{ changes: [...] }`, at least one change. Values are checked by the save, not here. */
export const saveRequestSchema = z.object(
  {
    changes: z
      .array(changeSchema, { error: 'must be a list' })
      .min(1, { error: 'must not be empty' }),
  },
  { error: 'Body must be a JSON object with "changes"' },
);

/** The body of PUT /api/changes, as the schema parses it. */
export type SaveRequest = z.infer<typeof saveRequestSchema>;

/**
 * The body of POST /api/publish. `renderFailed` is what the pages whose last render failed had read: document keys and
 * collection names. It is empty for a page whose reads are not known, and absent when no render failed.
 */
export const publishRequestSchema = z.object({
  renderFailed: z.array(z.string()).optional(),
});

/** The body of POST /api/publish, as the schema parses it. */
export type PublishRequest = z.infer<typeof publishRequestSchema>;

/**
 * The body of POST /api/changes/undo: the documents to take back to what is published, each with the revision of its
 * working copy as the client saw it (null for a deleted one). With `all`, every saved change goes back, and the list
 * names every changed document; it may then be empty, when only a file that holds no document changed.
 */
export const undoRequestSchema = z
  .object(
    {
      documents: z.array(
        z.object({
          document: documentKeySchema,
          revision: z.string({ error: 'must be a string or null' }).nullable(),
        }),
        { error: 'must be a list' },
      ),
      all: z.boolean({ error: 'must be true or false' }).optional(),
    },
    { error: 'Body must be a JSON object with "documents"' },
  )
  .refine((body) => body.all === true || body.documents.length > 0, {
    error: 'must not be empty unless "all" is true',
    path: ['documents'],
  });

/** The body of POST /api/changes/undo, as the schema parses it. */
export type UndoRequest = z.infer<typeof undoRequestSchema>;

/**
 * The body of POST /api/changes/settle: a person's answer for open fields of one document. `revision` and `baseRevision`
 * are those GET /api/changes gave beside the values the person saw, and `paths` are paths of its `open` list. `keep` says
 * which value stays.
 */
export const settleRequestSchema = z.object(
  {
    document: documentKeySchema,
    revision: z.string({ error: 'must be a string' }),
    baseRevision: z.string({ error: 'must be a string' }),
    keep: z.enum(['saved', 'other'], { error: 'must be "saved" or "other"' }),
    paths: z
      .array(z.array(pathSegmentSchema), { error: 'must be a list of paths' })
      .min(1, { error: 'must not be empty' }),
  },
  { error: 'Body must be a JSON object with "document" and "paths"' },
);

/** The body of POST /api/changes/settle, as the schema parses it. */
export type SettleRequest = z.infer<typeof settleRequestSchema>;

/** The query of GET /api/documents: `key` (one document) wins over `collection` (a list). Which one is given is checked by the route. */
export const documentsQuerySchema = z.object({
  collection: z.string().optional(),
  key: z.string().optional(),
});

/** The query of GET /api/media/file: `path` is an `image()` value as the document holds it, `from` the file of that document. */
export const mediaFileQuerySchema = z.object({
  from: z.string(),
  path: z.string(),
});

/** The query of GET /api/media/source: `document` is the key of the document that will name the image, `current` the value
 *  its field holds now, whose form the listed paths keep. */
export const sourceMediaQuerySchema = z.object({
  document: z.string().min(1),
  current: z.string().optional(),
  // The file a new document will have, when it is not the usual one of its id.
  file: z.string().optional(),
});

/** The query of GET /api/preview-url. `path` must be a site path; the route checks that. */
export const previewUrlQuerySchema = z.object({ path: z.string() });
