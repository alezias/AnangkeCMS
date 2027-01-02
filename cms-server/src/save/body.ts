// The body of PUT /api/changes: `{ changes: [{ document, baseRevision,
// data?, deleted? }] }`. `baseRevision` is null for a new document. `data` is the whole value of an update or a create,
// and only a delete may leave it out. The shape is checked here, before the lock; the stages check the values.
import {
  type SettleRequest,
  saveRequestSchema,
  settleRequestSchema,
  type UndoRequest,
  undoRequestSchema,
} from 'cms-contract';
import type { z } from 'zod';

/** One change of a save, as the body gives it. */
export interface SaveChange {
  /** The document's key (`collection/id`). */
  readonly document: string;
  /** The revision the client saw, or null for a new document. */
  readonly baseRevision: string | null;
  readonly deleted: boolean;
  /** The new value of an update or a create. Undefined for a delete. */
  readonly data?: unknown;
  /** The file a create writes, when the client names one. */
  readonly file?: string;
}

/** The result of reading a body: its changes, or the message that names what is wrong with it. */
export type BodyResult =
  | { readonly ok: true; readonly changes: readonly SaveChange[] }
  | { readonly ok: false; readonly message: string };

/** The result of reading the body of an undo: the request, or the message that names what is wrong with it. */
export type UndoBodyResult =
  | { readonly ok: true; readonly request: UndoRequest }
  | { readonly ok: false; readonly message: string };

/** The result of reading the body of an answer: the request, or the message that names what is wrong with it. */
export type SettleBodyResult =
  | { readonly ok: true; readonly request: SettleRequest }
  | { readonly ok: false; readonly message: string };

/** Reads the text of a body against `schema`. */
export function parseBody<T>(
  text: string,
  schema: z.ZodType<T>,
):
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly message: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, message: 'The body is not valid JSON' };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = parsed.error.issues[0];
  if (issue === undefined) return { ok: false, message: 'Invalid body' };
  const where = issue.path.length === 0 ? '' : `${issue.path.join('.')}: `;
  return { ok: false, message: `${where}${issue.message}` };
}

/** Reads the text of an undo body, as `parseSaveBody` reads a save's. */
export function parseUndoBody(text: string): UndoBodyResult {
  const parsed = parseBody(text, undoRequestSchema);
  return parsed.ok ? { ok: true, request: parsed.data } : parsed;
}

/** Reads the text of the body of an answer, as `parseSaveBody` reads a save's. */
export function parseSettleBody(text: string): SettleBodyResult {
  const parsed = parseBody(text, settleRequestSchema);
  return parsed.ok ? { ok: true, request: parsed.data } : parsed;
}

/** Reads the text of a save body. A body that is not JSON, or does not have the shape of cms-contract's saveRequestSchema, is refused with a message. */
export function parseSaveBody(text: string): BodyResult {
  const parsed = parseBody(text, saveRequestSchema);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    changes: parsed.data.changes.map(
      (change): SaveChange => ({
        document: change.document,
        baseRevision: change.baseRevision,
        deleted: change.deleted === true,
        data: change.data,
        ...(change.file === undefined ? {} : { file: change.file }),
      }),
    ),
  };
}
