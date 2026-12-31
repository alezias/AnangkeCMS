// The save pipeline: the stages of one PUT /api/changes, run in order inside
// one `locked('save')` call, so the check, the writes and the commit cannot interleave with a sync or another save.
// A stage answers with a stop, or passes., and add their stage at the slot marked here, and register
// their after-commit hooks, so they do not edit each other's code.
import { apiError, type SaveBody } from 'cms-contract';
import { type Bundle, BundleError } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import { writeFileAtomic } from '../fs/atomic.ts';
import type { Repo, RepoTx } from '../git/ops.ts';
import type { Identity } from '../git/repo.ts';
import type { Logger } from '../log.ts';
import { collectionsWithSettings } from '../site/settings.ts';
import type { PublishGate } from '../sync/publish-gate.ts';
import type { SaveChange } from './body.ts';
import { checkRevisions } from './conflicts.ts';
import type {
  AfterCommitHook,
  DeleteGuard,
  MediaFiles,
  PreviewClient,
  SaveAnswer,
  SaveContext,
  SaveStage,
  SaveStop,
} from './context.ts';
import { checkDeleteGuard, updateIndexAfterCommit } from './delete-guard.ts';
import { rewriteStagedImages } from './images.ts';
import { planChanges } from './plan.ts';
import { copyPublicUploads } from './public-uploads.ts';
import { validateChanges } from './validate.ts';
import { collectWarnings } from './warnings.ts';
import { copyFileAtomic, writeChanges } from './write.ts';

/** The stages of a save, in order. */
export const SAVE_STAGES: readonly SaveStage[] = [
  checkRevisions,
  checkDeleteGuard,
  rewriteStagedImages,
  copyPublicUploads,
  planChanges,
  validateChanges,
  collectWarnings,
  writeChanges,
];

/** What a save needs from the outside. The bundle is read inside the lock, so a sync cannot change it mid-save. */
export interface SaveInput {
  readonly changes: readonly SaveChange[];
  /** The author of the commit: the request's actor. */
  readonly author: Identity;
  readonly bundles: BundleStore;
  readonly siteFolder: string;
  readonly config: Pick<CmsConfig, 'collections' | 'media'>;
  readonly preview: PreviewClient;
  readonly media: MediaFiles;
  readonly log: Logger;
  readonly afterCommit?: readonly AfterCommitHook[];
  /** The app's delete guard: one per app, so that its index is built once per bundle. */
  readonly guard: DeleteGuard;
  /** The publish gate: a save that meets it closed answers 409 `publish-in-progress` and writes nothing. */
  readonly gate: Pick<PublishGate, 'saveStop' | 'clearFailed'>;
}

/** The parts of a save that a test replaces: the stages, the file writer and the file copier (the real ones by default). */
export interface SaveDeps {
  readonly stages?: readonly SaveStage[];
  readonly writeFile?: (file: string, text: string) => Promise<void>;
  readonly copyFile?: (from: string, to: string) => Promise<void>;
}

/**
 * Runs `stages` in order on `ctx`. Returns the first stop. When no stage stops, the answer is 200 with the revisions,
 * the warnings and the rebuild flag.
 */
export async function runStages(
  ctx: SaveContext,
  stages: readonly SaveStage[],
): Promise<SaveAnswer> {
  for (const stage of stages) {
    const stop = await stage(ctx);
    if (stop !== undefined) return stop;
  }
  const body: SaveBody = {
    revisions: Object.fromEntries(ctx.revisions),
    warnings: [...ctx.warnings],
    rebuild: ctx.rebuild,
  };
  return { status: 200, body };
}

/**
 * Saves `input` as one commit, under the repo lock. Resolves with the answer of the save: 503 when there is no bundle,
 * and 500 when the bundle does not parse (as the other bundle routes answer).
 */
export async function saveChanges(
  input: SaveInput,
  repo: Repo,
  {
    stages = SAVE_STAGES,
    writeFile = writeFileAtomic,
    copyFile = copyFileAtomic,
  }: SaveDeps = {},
): Promise<SaveAnswer> {
  return underSaveLock(repo, input, async (tx, bundle) =>
    runStages(
      {
        changes: input.changes,
        bundle,
        siteFolder: input.siteFolder,
        // Taken under the lock, so every read of this save's changeset sees one origin tip.
        repo: await repo.changesetReader(),
        tx,
        author: input.author,
        // What the bundle's settings file adds, under what cms.config.ts says: the format of a new document.
        config: {
          ...input.config,
          collections: collectionsWithSettings(
            input.config.collections,
            bundle,
          ),
        },
        preview: input.preview,
        media: input.media,
        log: input.log,
        writeFile,
        copyFile,
        afterCommit: [updateIndexAfterCommit, ...(input.afterCommit ?? [])],
        guard: input.guard,
        reads: new Map(),
        stored: new Map(),
        documents: new Map(),
        former: new Map(),
        plan: [],
        refinements: [],
        rebuild: false,
        revisions: new Map(),
        warnings: [],
        copies: [],
      },
      stages,
    ),
  );
}

/**
 * Runs `work` as one save: under the repo lock, with the bundle. Refused while a publish runs, and without a bundle.
 * The undo of saved changes runs under it too.
 */
export async function underSaveLock<T>(
  repo: Repo,
  { gate, bundles }: Pick<SaveInput, 'gate' | 'bundles'>,
  work: (tx: RepoTx, bundle: Bundle) => Promise<T>,
): Promise<T | SaveStop> {
  // Refused before the lock, so a save during a publish does not wait for it. The check is repeated under the lock.
  const refused = gate.saveStop();
  if (refused !== undefined) return refused;
  return repo.locked('save', async (tx): Promise<T | SaveStop> => {
    const stop = gate.saveStop();
    if (stop !== undefined) return stop;
    gate.clearFailed();
    let bundle: Bundle | null;
    try {
      bundle = await bundles.current();
    } catch (error) {
      if (!(error instanceof BundleError)) throw error;
      return apiError('bundle-invalid', { message: error.message });
    }
    if (bundle === null) return apiError('no-bundle', {});
    return work(tx, bundle);
  });
}
