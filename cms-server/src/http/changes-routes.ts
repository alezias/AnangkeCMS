// GET and PUT /api/changes. GET answers the documents that differ between the merge base and
// cms/work, with their base revisions and saved values. A document that cannot be read carries its own `error`, so a
// broken file still answers 200. PUT saves a change list. No bundle answers 503 and a bundle file
// that does not parse answers 500, as the other bundle routes do. A git failure answers 500 `changes-unavailable`. While
// a publish runs, PUT answers 409 `publish-in-progress` and writes nothing. POST /api/changes/undo takes saved changes
// back to the published version, with the checks and the answers of a write. POST /api/changes/settle takes a person's
// answer for the open fields of a document, the same way.
import { apiError, type ChangesBody } from 'cms-contract';
import type { Context, Hono } from 'hono';
import type { Bundle } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import { changesetWithTombstones } from '../documents/changeset.ts';
import { atOneBase, openFieldsOf } from '../documents/open.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';
import { type Logger, logger } from '../log.ts';
import { parseSaveBody, parseSettleBody, parseUndoBody } from '../save/body.ts';
import { busyStop } from '../save/busy.ts';
import { visibleDocuments } from '../save/conflicts.ts';
import type {
  AfterCommitHook,
  DeleteGuard,
  PreviewClient,
} from '../save/context.ts';
import { createDeleteGuard } from '../save/delete-guard.ts';
import { saveChanges } from '../save/pipeline.ts';
import { settleChanges } from '../save/settle.ts';
import { undoChanges } from '../save/undo.ts';
import type { PublishGate } from '../sync/publish-gate.ts';
import { BodyTooLargeError, readBody } from './body.ts';
import { withBundle } from './bundle-routes.ts';
import { errorJson } from './errors.ts';
import { JSON_CONTENT_TYPE, rejectUnlessContentType } from './guard.ts';
import type { MediaRouteDeps } from './media.ts';
import { refusedSince } from './roles.ts';

/** Largest save body, in bytes: 4 MiB, as the render routes' cap (`MAX_BODY_BYTES`). */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** What PUT needs beyond the repo: the config's collections, the preview node, the log (the real logger by default), and the delete guard (one is made per app by default). */
export interface SaveRouteDeps {
  readonly config: Pick<CmsConfig, 'collections' | 'media'>;
  readonly preview: PreviewClient;
  readonly log?: Logger;
  readonly guard?: DeleteGuard | undefined;
  /** The publish gate: a save that meets it closed answers 409 `publish-in-progress`. */
  readonly gate: Pick<PublishGate, 'saveStop' | 'clearFailed'>;
  /**
   * Called for a save that asks for a rebuild (`rebuild: true`), so the preview is built again. It runs after the
   * save's commit and still under the repo lock (an after-commit hook), so a publish queued for the lock sees the build
   * as started. Not awaited.
   */
  readonly onRebuild?: (() => void) | undefined;
  /**
   * Called after each committed save, under the repo lock (an after-commit hook), so the status counts the changeset again
   * Not called for a save that is refused or fails.
   */
  readonly onCommit?: (() => void) | undefined;
}

/** What the change routes read. PUT is registered only when `save` is given. */
export interface ChangeRouteDeps {
  readonly bundles: BundleStore;
  readonly repo: Repo;
  /** The site folder of the working copy: where the files of the documents are. */
  readonly siteFolder: string;
  readonly media: MediaRouteDeps;
  readonly save?: SaveRouteDeps | undefined;
}

// The changes of GET /api/changes, each with the revision its working copy has now (null when deleted). The undo checks the
// revisions a client sends with the same rule (`revisionOfDocument` of the same record), so a list sent back unchanged passes.
// The revisions come from the reads the changeset made, so each one is the revision of the value beside it.
async function changesBodyOf(
  bundle: Bundle,
  siteFolder: string,
  repo: Repo,
): Promise<ChangesBody> {
  const reader = await atOneBase(repo);
  const { changeset, reads } = await changesetWithTombstones({
    bundle,
    repo: reader,
    siteFolder,
  });
  const open = await openFieldsOf({
    bundle,
    changeset,
    repo: reader,
    askedSince: () => repo.askedSince(),
  });
  const known = visibleDocuments(bundle, changeset.createdRecords);
  const documents: ChangesBody['documents'][number][] = [];
  for (const document of changeset.documents) {
    const record = known.get(document.key);
    const facts =
      record === undefined
        ? null
        : await revisionOfDocument(siteFolder, record, reads, false);
    const fields = open.get(document.key);
    documents.push({
      ...document,
      revision: facts?.revision ?? null,
      // An empty list is sent: it says that nothing is left to ask, where no list says the whole document stands.
      ...(fields === undefined ? {} : { open: fields }),
    });
  }
  return {
    documents,
    createdRecords: changeset.createdRecords,
    fileErrors: changeset.fileErrors,
  };
}

// A git failure while the changes are read: 500 `changes-unavailable`, as GET /api/documents?key= answers it. Other errors are not caught here.
// Exported for GET /api/overlay, which reads the changes the same way.
export function changesUnavailable(c: Context, error: unknown): Response {
  if (!(error instanceof GitError)) throw error;
  return errorJson(
    c,
    apiError('changes-unavailable', { message: error.message }),
  );
}

// The text of a write request's JSON body, or the answer that refuses the request: 404 for another content type, 403
// for a cross-site request, 413 for a body over the limit, and 401 or 403 when its sender lost the right meanwhile. Exported for POST /api/documents/page-address.
export async function writeBody(c: Context): Promise<string | Response> {
  const request = c.req.raw;
  const rejection = rejectUnlessContentType(request, JSON_CONTENT_TYPE);
  if (rejection) return rejection;
  try {
    const text = new TextDecoder().decode(
      await readBody(request, MAX_BODY_BYTES),
    );
    return refusedSince(c) ?? text;
  } catch (error) {
    if (!(error instanceof BodyTooLargeError)) throw error;
    return errorJson(
      c,
      apiError('body-too-large', {
        message: `The body is larger than ${MAX_BODY_BYTES} bytes`,
      }),
    );
  }
}

// The answer of a write that threw. A lock that stayed busy for 30 s is 503 busy: the write did not start. A git
// failure escapes only from the reads before the write (the write answers its own), so nothing was written.
function writeFailed(c: Context, error: unknown): Response {
  const busy = busyStop(error);
  if (busy !== undefined) return c.json(busy.body, busy.status);
  return changesUnavailable(c, error);
}

/** Registers GET /api/changes on `app`, and the write routes of the changes when `deps.save` is given. */
export function registerChangeRoutes(app: Hono, deps: ChangeRouteDeps): void {
  const store = deps.bundles;
  app.get('/api/changes', (c) =>
    withBundle(c, store, async (bundle) => {
      try {
        const body = await changesBodyOf(bundle, deps.siteFolder, deps.repo);
        return c.json(body);
      } catch (error: unknown) {
        return changesUnavailable(c, error);
      }
    }),
  );
  if (deps.save !== undefined) {
    const save = deps.save;
    const log = save.log ?? logger;
    // One guard for the app: its reference index is built once per bundle, and kept across saves.
    const guard = save.guard ?? createDeleteGuard();
    // Under the save's lock, after the commit, so the build is under way by the time a queued publish gets the lock.
    const rebuildAfterCommit: AfterCommitHook = async (ctx) => {
      if (ctx.rebuild) save.onRebuild?.();
    };
    const commitAfterCommit: AfterCommitHook = async () => {
      save.onCommit?.();
    };
    app.put('/api/changes', async (c) => {
      const text = await writeBody(c);
      if (typeof text !== 'string') return text;
      const body = parseSaveBody(text);
      if (!body.ok)
        return errorJson(
          c,
          apiError('invalid-body', { message: body.message }),
        );

      try {
        const answer = await saveChanges(
          {
            changes: body.changes,
            // The commit's author is the request's actor (the actor seam, http/actor.ts).
            author: c.get('actor'),
            bundles: store,
            siteFolder: deps.siteFolder,
            config: save.config,
            preview: save.preview,
            media: deps.media,
            log,
            guard,
            gate: save.gate,
            afterCommit: [rebuildAfterCommit, commitAfterCommit],
          },
          deps.repo,
        );
        return c.json(answer.body, answer.status);
      } catch (error: unknown) {
        return writeFailed(c, error);
      }
    });
    app.post('/api/changes/settle', async (c) => {
      const text = await writeBody(c);
      if (typeof text !== 'string') return text;
      const body = parseSettleBody(text);
      if (!body.ok)
        return errorJson(
          c,
          apiError('invalid-body', { message: body.message }),
        );
      try {
        const answer = await settleChanges(
          {
            request: body.request,
            author: c.get('actor'),
            bundles: store,
            siteFolder: deps.siteFolder,
            config: save.config,
            preview: save.preview,
            media: deps.media,
            log,
            guard,
            gate: save.gate,
            afterCommit: [rebuildAfterCommit, commitAfterCommit],
          },
          deps.repo,
        );
        return c.json(answer.body, answer.status);
      } catch (error: unknown) {
        return writeFailed(c, error);
      }
    });
    app.post('/api/changes/undo', async (c) => {
      const text = await writeBody(c);
      if (typeof text !== 'string') return text;
      const body = parseUndoBody(text);
      if (!body.ok)
        return errorJson(
          c,
          apiError('invalid-body', { message: body.message }),
        );
      try {
        const answer = await undoChanges(
          {
            request: body.request,
            author: c.get('actor'),
            bundles: store,
            siteFolder: deps.siteFolder,
            config: save.config,
            log,
            guard,
            gate: save.gate,
            onRebuild: save.onRebuild,
            onCommit: save.onCommit,
          },
          deps.repo,
        );
        return c.json(answer.body, answer.status);
      } catch (error: unknown) {
        return writeFailed(c, error);
      }
    });
  }
}
