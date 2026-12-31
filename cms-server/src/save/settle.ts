// A person's answer for open fields (POST /api/changes/settle): where the sync kept the saved value over a different
// upstream one, they keep it, or take the other one. The answer is tied to the revisions of the values they saw, runs under
// the lock of a save and is one commit on cms/work. Taking the other value is a save of the document with it, through the
// stages of a save. The answered fields leave the document's `CMS-Asked` trailer, and with the last one the overwrite mark
// is cancelled. Paths from the client are only compared with the open list: no value is read or written at a path that is
// not on it.
import {
  apiError,
  type ConflictingDocument,
  type FieldSegments,
  type OpenField,
  type SettleRequest,
} from 'cms-contract';
import { askedLine, type OpenFields } from '../documents/asked.ts';
import {
  type ChangedDocument,
  changesetWithTombstones,
} from '../documents/changeset.ts';
import { openFieldsOf } from '../documents/open.ts';
import { cancelOverwroteTrailer, type Repo } from '../git/ops.ts';
import { revisionConflict, visibleDocuments } from './conflicts.ts';
import type {
  SaveAnswer,
  SaveContext,
  SaveStage,
  SaveStop,
} from './context.ts';
import { SAVE_STAGES, type SaveInput, saveChanges } from './pipeline.ts';
import { runAfterCommit } from './write.ts';

/** What an answer needs from the outside: what a save needs, with the request in place of the changes. */
export interface SettleInput extends Omit<SaveInput, 'changes'> {
  readonly request: SettleRequest;
}

/** Records the answer of `input.request`. Resolves as a save does. */
export function settleChanges(
  input: SettleInput,
  repo: Repo,
): Promise<SaveAnswer> {
  const { request } = input;
  const check = checkAnswer(request, () => repo.askedSince());
  const stages =
    request.keep === 'other'
      ? [check, ...SAVE_STAGES]
      : [check, recordKept(request)];
  return saveChanges({ ...input, changes: [] }, repo, { stages });
}

/**
 * Checks that the answer is about the values as they are now, and sets the commit message and, for the other value, the
 * change to save. A stale revision or a path that is not open answers 409 `conflict` with the present state.
 */
function checkAnswer(
  request: SettleRequest,
  askedSince: () => Promise<OpenFields>,
): SaveStage {
  return async (ctx) => {
    const { changeset, reads } = await changesetWithTombstones({
      bundle: ctx.bundle,
      repo: ctx.repo,
      siteFolder: ctx.siteFolder,
    });
    const key = request.document;
    const document = changeset.documents.find((found) => found.key === key);
    const open = (
      await openFieldsOf({
        bundle: ctx.bundle,
        changeset,
        repo: ctx.repo,
        askedSince,
      })
    ).get(key);
    const { facts, conflict } = await revisionConflict(
      { siteFolder: ctx.siteFolder, reads },
      {
        key,
        known: visibleDocuments(ctx.bundle, changeset.createdRecords).get(key),
        seen: request.revision,
      },
    );
    const answered = new Set(request.paths.map(nameOf));
    const fields = (open ?? []).filter(({ path }) =>
      answered.has(nameOf(path)),
    );
    if (
      conflict !== undefined ||
      document === undefined ||
      document.baseRevision !== request.baseRevision ||
      fields.length !== answered.size
    )
      return presentState(key, facts, document, open);
    const left = (open ?? [])
      .filter(({ path }) => !answered.has(nameOf(path)))
      .map(({ path }) => path);
    ctx.commitMessage = messageOf(request, left);
    if (request.keep === 'other') takeOther(ctx, request, document, fields);
    return undefined;
  };
}

function nameOf(path: FieldSegments): string {
  return JSON.stringify(path);
}

// The 409 of an answer that is not about what is there now.
function presentState(
  key: string,
  facts: { readonly revision: string | null; readonly value?: unknown } | null,
  document: ChangedDocument | undefined,
  open: readonly OpenField[] | undefined,
): SaveStop {
  const state: ConflictingDocument = {
    key,
    revision: facts?.revision ?? null,
    ...(facts?.value === undefined ? {} : { value: facts.value }),
    ...(document === undefined ? {} : { baseRevision: document.baseRevision }),
    ...(open === undefined ? {} : { open }),
  };
  return apiError('conflict', { documents: [state] });
}

// The commit message. Its last paragraph is the trailer: the fields still open, or with none left the cancelled mark.
function messageOf(
  { document, keep }: SettleRequest,
  left: readonly FieldSegments[],
): string {
  return [
    'CMS settle: 1 document(s)',
    '',
    `${keep === 'saved' ? 'kept saved' : 'took other'} ${document}`,
    '',
    left.length === 0
      ? cancelOverwroteTrailer(document)
      : askedLine(document, left),
  ].join('\n');
}

// The save of the document with the other values. A date stays a date, so the codec writes it as a date.
function takeOther(
  ctx: SaveContext,
  { document: key, revision }: SettleRequest,
  document: ChangedDocument,
  fields: readonly OpenField[],
): void {
  const data = fields.reduce<unknown>(
    (held, { path, other }) => withField(held, path, other),
    document.value,
  );
  ctx.changes = [
    { document: key, baseRevision: revision, deleted: false, data },
  ];
}

/**
 * A copy of `root` with `value` at `path`, or without that member when `value` is undefined. Every holder on the way is
 * there, as the open list cuts a path where it is not. Keys come from content, so a group is rebuilt from its entries.
 */
function withField(
  root: unknown,
  path: FieldSegments,
  value: unknown,
): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (Array.isArray(root))
    return root.map((item: unknown, at) =>
      at === head ? withField(item, rest, value) : item,
    );
  if (typeof root !== 'object' || root === null || root instanceof Date)
    return root;
  const name = String(head);
  const entries = new Map<string, unknown>(Object.entries(root));
  const next = withField(entries.get(name), rest, value);
  if (next === undefined) entries.delete(name);
  else entries.set(name, next);
  return Object.fromEntries(entries);
}

// Keeping the saved value changes no file: the commit records the answer alone.
function recordKept({ document, revision }: SettleRequest): SaveStage {
  return async (ctx) => {
    try {
      await ctx.tx.commitSave([], ctx.commitMessage ?? '', ctx.author, {
        allowEmpty: true,
      });
    } catch (error: unknown) {
      return apiError('save-failed', {
        message: `Nothing was saved: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    ctx.revisions.set(document, revision);
    await runAfterCommit(ctx);
    return undefined;
  };
}
