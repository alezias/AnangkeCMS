// The render pool of the preview node: every render runs in a child process,
// because worker threads crashed the node and a child process takes only itself down.
//   fresh   a use-once worker per render, taken from two spares that are loaded and warmed one at a time
//   shared  one long-lived worker, replaced when it ends
//   auto    shared, once a check finds that the site keeps no state between renders; fresh when it finds state, or when
//           the check does not finish (for the rest of that editing session). State shows as a render that reads fewer
//           documents than its page did before, and more in a fresh worker
// One render of the editor runs at a time in the node (a background job may run beside it). Each page keeps one waiting
// render, and a newer request replaces it. Every worker lifecycle step (load, warm, exit) goes through one lifecycle
// queue, so at most one runs at a time; renders may overlap with them. The workers are behind `WorkerHandle`, so the tests run the pool with fakes (worker-host.ts holds the real ones).
import { freemem } from 'node:os';
import {
  emitTiming,
  megabytes,
  type TimingFields,
  type TimingSink,
  timingFigure,
  timingLine,
} from '../timing.ts';
import type { RenderIsolation } from '../types.ts';
import { backoffMs } from './backoff.ts';
import { firstLine, PoolError } from './errors.ts';
import { createLifecycle, type Priority } from './lifecycle.ts';

/** One render request as the worker gets it: the request's URL (path and query), the few headers the route reads, and the JSON text. */
export interface RenderJob {
  /** The page being rendered (the request's `path` query): the key of newest-wins. */
  readonly page: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** A background job that needs a worker in which no job ran, unless the site keeps no state. */
  readonly alone?: true;
}

/** The answer of the site's own route, as a worker gives it back. */
export interface WorkerReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[]>>;
  readonly body: Uint8Array;
}

/** A reply and the mode that rendered it (the answer's `x-avc-render-mode`). */
export interface RenderAnswer extends WorkerReply {
  readonly mode: 'fresh' | 'shared';
}

/** One worker, a child process. `load` starts it and resolves when the site's module is loaded and its server is up; it rejects with
 *  the error of the site's code. `render` rejects when the process ends before it answers. `exited` settles when the process ends,
 *  for any reason. `terminate(true)` kills it at once, for a worker that does not answer. */
export interface WorkerHandle {
  load(): Promise<void>;
  warm(): Promise<void>;
  render(job: RenderJob): Promise<WorkerReply>;
  terminate(force?: boolean): Promise<void>;
  readonly exited: Promise<void>;
  /** The process id, once it started. */
  readonly pid?: number | undefined;
  /** How it ended (the exit code or the signal), once it has. */
  readonly exitReason?: string | undefined;
  /** With the dev switch: the time the site's entry took to load, and the worker's resident memory in bytes, as it last reported them. */
  readonly importMs?: number | undefined;
  readonly rss?: number | undefined;
}

/** Work that no one waits for, asked for one job at a time while the pool is quiet. `next` gives the same job until
 *  `done` took its reply, which is undefined when the worker did not answer the job. */
export interface BackgroundWork {
  next(): RenderJob | undefined;
  done(reply: WorkerReply | undefined): void;
}

export interface PoolOptions {
  readonly mode: RenderIsolation;
  /** A worker; with `background`, one that runs at the lowest priority. */
  readonly createWorker: (background?: boolean) => WorkerHandle;
  /** Runs in a worker of its own while the editing session is quiet, beside the other workers: the caller gives work only
   *  when the memory cap has room for one more. */
  readonly background?: BackgroundWork;
  /** How long with no render or warm call before background work starts or goes on. Default 5 s. */
  readonly quietMs?: number;
  /** The longest a render may run before its worker is stopped. Default 10 s. A fresh render that takes a worker whose warm-up has
   *  not completed gets `stepTimeoutMs` instead. */
  readonly renderTimeoutMs?: number;
  /** The longest a worker may take to load or to warm. Default 30 s. */
  readonly stepTimeoutMs?: number;
  /** The page the warm-up check of `auto` renders, twice. Default: the root (CHECK_JOB). */
  readonly check?: RenderJob;
  /** How long no spare is started after the warm-ups of 3 spares in a row timed out. Default 5 minutes. */
  readonly warmBackoffMs?: number;
  /** Warm spares kept under `fresh`. Default 2. */
  readonly spares?: number;
  /** How long the editing session lasts with no render or warm call; then every worker exits. Default 15 minutes. */
  readonly idleMs?: number;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
  /** Receives one `[timing]` line per worker step (spawn, load, warm, render). Default: none (the dev switch sets it). */
  readonly timing?: TimingSink | undefined;
  /** The free memory a timing line reports, in bytes. Default: os.freemem. */
  readonly freeMemory?: () => number;
}

export interface PoolMode {
  readonly configured: RenderIsolation;
  /** The mode renders run in; null under `auto` until the warm-up check has decided. */
  readonly effective: 'fresh' | 'shared' | null;
  /** The warm spares the pool keeps: the configured count after the memory cap cut it. */
  readonly spares: number;
}

export interface RenderPool {
  /** Renders in a worker. Rejects with a PoolError when it is superseded, times out, or the worker fails. */
  render(job: RenderJob): Promise<RenderAnswer>;
  /** The editor's warm call: shared warms the one worker, auto answers once that worker is warm (the check runs on), fresh starts the spares and answers at once. */
  warm(): Promise<void>;
  mode(): PoolMode;
  /** How many workers ended on their own (a crash), since the pool started. */
  stats(): { readonly crashes: number };
  /** Ends every worker. */
  close(): Promise<void>;
}

/** The warm-up check's job when the site gives it no page of its own: the root. The node passes the check's page (check-page.ts). */
export const CHECK_JOB: RenderJob = {
  page: '/',
  url: '/__preview/render?path=%2F',
  headers: { 'content-type': 'application/json' },
  body: '{"documents":{},"media":{}}',
};

const DEFAULT_RENDER_TIMEOUT_MS = 10_000;
const DEFAULT_STEP_TIMEOUT_MS = 30_000;
const DEFAULT_SPARES = 2;
const CLOSED_MESSAGE = 'The preview node is shutting down';
const DEFAULT_IDLE_MS = 15 * 60_000;
const DEFAULT_QUIET_MS = 5_000;
/** Background jobs in a row with no answer before no more are run in the session. */
const UNANSWERED_IN_A_ROW = 3;
/** Warm-ups of spares that time out in a row before the pool stops starting spares for a while. */
const WARM_TIMEOUTS_IN_A_ROW = 3;
const DEFAULT_WARM_BACKOFF_MS = 5 * 60_000;

/** The spares the memory cap must leave room for, so that a second worker fits beside the shared one: a worker that
 *  renders takes more memory than one spare. */
const SPARES_FOR_A_SECOND_WORKER = 2;

/** A load or a warm-up that passed the step limit. */
class StepTimeout extends Error {}

type WarmOutcome = 'warm' | 'failed' | 'timeout';

type SpareState = 'loading' | 'loaded' | 'warming' | 'ready';

/** Which mode a worker serves: a spare is fresh, the one shared worker is shared. */
type WorkerMode = 'fresh' | 'shared';

interface Spare {
  readonly handle: WorkerHandle;
  state: SpareState;
  taken: boolean;
  /** Settles when the worker is loaded; rejects when its load failed. */
  loaded: Promise<void>;
}

/** Which spare a render takes first: a ready one, then one that is warming (its warm-up is under way), then a loaded one, then one
 *  still loading. */
const RANK: Record<SpareState, number> = {
  ready: 0,
  warming: 1,
  loaded: 2,
  loading: 3,
};

interface SharedWorker {
  readonly handle: WorkerHandle;
  /** Settles when the worker is loaded and warm; rejects when its load failed. */
  ready: Promise<SharedWorker>;
  /** True once the warm-up completed (false when it failed: the worker still renders). */
  warmed: boolean;
}

interface Waiting {
  readonly job: RenderJob;
  resolve(answer: RenderAnswer): void;
  reject(error: unknown): void;
}

/** How many documents a render answer lists, or undefined when it is not a 200 answer with a document list. */
export function documentCount(reply: WorkerReply): number | undefined {
  if (reply.status !== 200) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(reply.body));
  } catch {
    return undefined;
  }
  if (typeof body !== 'object' || body === null) return undefined;
  const documents: unknown = (body as { documents?: unknown }).documents;
  return Array.isArray(documents) ? documents.length : undefined;
}

/** The error of a check whose page did not answer with a document list. */
function unlistedPage(job: RenderJob, reply: WorkerReply): Error {
  return new Error(
    `the page ${job.page} answered ${reply.status} without a document list`,
  );
}

export function createRenderPool(options: PoolOptions): RenderPool {
  const configured = options.mode;
  const renderTimeoutMs = options.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  const stepTimeoutMs = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  const spareTarget = options.spares ?? DEFAULT_SPARES;
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const warmBackoffMs = options.warmBackoffMs ?? DEFAULT_WARM_BACKOFF_MS;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((message) => console.error(message));
  const timing = options.timing;
  const freeMemory = options.freeMemory ?? freemem;
  const checkJob = options.check ?? CHECK_JOB;
  const lifecycle = createLifecycle();

  let effective: 'fresh' | 'shared' | null =
    configured === 'auto' ? null : configured;
  let started = false;
  let closed = false;
  /** Under `auto`: settles when the warm-up check has decided. */
  let decided: Promise<void> = Promise.resolve();
  /** Under `auto`: the check did not finish, or a fresh render did not confirm a lower count. No state was found, so
   *  `effective` is fresh for this session only. The session end clears it. */
  let checkFailed = false;
  /** `auto`: the documents each path is expected to read: the most a shared render read, or what a confirmed drop left. */
  const pageDocuments = new Map<string, number>();
  let shared: SharedWorker | null = null;
  const spares: Spare[] = [];
  /** The last worker that failed to load, and how many loads failed in a row. */
  let failure: { message: string; retryAt: number } | null = null;
  let failures = 0;
  /** Warm-ups of spares that timed out in a row, and until when no spare is started after too many. */
  let warmTimeouts = 0;
  let sparesPausedUntil = 0;
  let running = false;
  /** Warm calls in flight: a session with a warm-up in flight does not end. */
  let warming = 0;
  /** A fresh render confirms a lower count with the shared worker ended for it: no new one is started meanwhile. */
  let confirmingAlone = false;
  const waiting = new Map<string, Waiting>();
  const work = options.background;
  const quietMs = options.quietMs ?? DEFAULT_QUIET_MS;

  // ---- failures ----------------------------------------------------------------------------

  function backedOff(): boolean {
    return failure !== null && now() < failure.retryAt;
  }

  /** Throws the failure of the last load while the pool backs off, so a render is answered, not queued. */
  function assertNotBackedOff(): void {
    if (failure !== null && now() < failure.retryAt) {
      throw new PoolError(
        'render-worker-failed',
        failure.message,
        Math.ceil((failure.retryAt - now()) / 1000),
      );
    }
  }

  function recordLoadFailure(error: unknown): PoolError {
    failures += 1;
    const delay = backoffMs(failures);
    const message = firstLine(error);
    failure = { message, retryAt: now() + delay };
    log(`[preview] a render worker failed to load: ${message}`);
    return new PoolError(
      'render-worker-failed',
      message,
      Math.ceil(delay / 1000),
    );
  }

  function toPoolError(error: unknown): PoolError {
    return error instanceof PoolError
      ? error
      : new PoolError('render-worker-failed', firstLine(error));
  }

  // ---- lifecycle steps ---------------------------------------------------------------------

  /** `work` against a limit. A worker that passes it or fails is stopped inside the step, which already holds the lifecycle,
   *  unless `mayStop` says a render now uses it: then the work is abandoned and the worker left to the render. */
  async function limited(
    handle: WorkerHandle,
    work: Promise<void>,
    what: string,
    mayStop: () => boolean = () => true,
  ): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new StepTimeout(`The worker did not ${what} in time`)),
        stepTimeoutMs,
      );
    });
    try {
      await Promise.race([work, limit]);
    } catch (error) {
      if (!mayStop()) throw error;
      stopping.add(handle);
      await handle.terminate(true);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Runs one step of a worker. With the timing sink set, it writes the step's line when the step ends, also when it fails:
   *  the free memory is read when the step starts, and `extra` when it ends. Without the sink the step runs alone. */
  async function timedStep<T>(
    step: string,
    handle: WorkerHandle,
    mode: WorkerMode,
    work: () => Promise<T>,
    extra: () => TimingFields = () => ({}),
  ): Promise<T> {
    if (timing === undefined) return work();
    const begun = now();
    const freeAtStart = timingFigure(freeMemory);
    try {
      return await work();
    } finally {
      // The line is built and written inside emitTiming, so nothing here can replace the step's reply or error.
      emitTiming(timing, () =>
        timingLine(step, now() - begun, {
          rss: megabytes(handle.rss ?? process.memoryUsage.rss()),
          free: freeAtStart === undefined ? undefined : megabytes(freeAtStart),
          pid: handle.pid,
          mode,
          ...extra(),
        }),
      );
    }
  }

  /** Loads a worker as one lifecycle step. A failed load starts the backoff. */
  async function loadWorker(
    handle: WorkerHandle,
    priority: Priority,
    mode: WorkerMode,
  ): Promise<void> {
    try {
      await lifecycle.run(
        () =>
          timedStep(
            'load',
            handle,
            mode,
            () => limited(handle, handle.load(), 'load'),
            () => ({ importMs: handle.importMs }),
          ),
        priority,
      );
    } catch (error) {
      throw recordLoadFailure(error);
    }
    failure = null;
    failures = 0;
  }

  /** The warm call, inside a step that already holds the lifecycle. A failing warm-up is logged. */
  async function warmStep(
    handle: WorkerHandle,
    mode: WorkerMode,
    mayStop?: () => boolean,
  ): Promise<WarmOutcome> {
    try {
      await timedStep('warm', handle, mode, () =>
        limited(handle, handle.warm(), 'warm up', mayStop),
      );
      return 'warm';
    } catch (error) {
      if (!closed) {
        log(`[preview] a render worker did not warm up: ${firstLine(error)}`);
      }
      return error instanceof StepTimeout ? 'timeout' : 'failed';
    }
  }

  /** Workers the pool asked to stop: one that ends without being asked has crashed. */
  const stopping = new WeakSet<WorkerHandle>();
  let crashes = 0;

  /** Counts a worker that ends on its own, and logs it. */
  function watchExit(handle: WorkerHandle): void {
    void handle.exited.then(() => {
      if (stopping.has(handle) || closed) return;
      crashes += 1;
      log(
        `[preview] a render worker ended on its own (${handle.exitReason ?? 'reason unknown'})`,
      );
    });
  }

  /** Ends a worker. A forced end (a render that timed out, a worker in doubt) kills the process at once, outside the lifecycle
   *  queue: it must not wait behind a spare that takes 30 s to load. A graceful end is a lifecycle step. */
  function exit(handle: WorkerHandle, force = false): Promise<void> {
    stopping.add(handle);
    const ending = force
      ? handle.terminate(true)
      : lifecycle.run(() => handle.terminate(false), 'urgent');
    return ending.catch((error: unknown) => {
      log(`[preview] a render worker did not stop: ${firstLine(error)}`);
    });
  }

  // ---- timeout around one render -----------------------------------------------------------

  /** The reply of a render, or a PoolError when it takes longer than `limitMs` or the worker ends. A worker that did neither is left alone. */
  async function renderIn(
    handle: WorkerHandle,
    job: RenderJob,
    limitMs: number,
  ): Promise<WorkerReply> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new PoolError(
              'render-timeout',
              `The render of ${job.page} took more than ${limitMs / 1000} s and was stopped`,
            ),
          ),
        limitMs,
      );
    });
    try {
      return await Promise.race([handle.render(job), limit]);
    } catch (error) {
      throw toPoolError(error);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- shared worker -----------------------------------------------------------------------

  /** The shared worker, loaded and warm. A new one is started when there is none. */
  function ensureShared(): Promise<SharedWorker> {
    if (closed)
      return Promise.reject(
        new PoolError('render-worker-failed', CLOSED_MESSAGE),
      );
    if (shared !== null) return shared.ready;
    assertNotBackedOff();
    const handle = options.createWorker();
    const entry: SharedWorker = {
      handle,
      warmed: false,
      ready: loadWorker(handle, 'normal', 'shared')
        .then(() => lifecycle.run(() => warmStep(handle, 'shared')))
        .then((warmed) => {
          entry.warmed = warmed === 'warm';
          return entry;
        }),
    };
    shared = entry;
    entry.ready.catch(() => dropShared(entry));
    watchExit(handle);
    void handle.exited.then(() => dropShared(entry));
    return entry.ready;
  }

  function dropShared(entry: SharedWorker): void {
    if (shared === entry) shared = null;
  }

  function retireShared(entry: SharedWorker): void {
    dropShared(entry);
    void exit(entry.handle, true);
  }

  /** One render in the shared worker, at most `limitMs`. Under `auto` it also compares the documents read with the path's
   *  count: fewer is checked in a fresh worker (confirmFewer), and the answer is then that worker's. */
  async function renderShared(
    job: RenderJob,
    limitMs = renderTimeoutMs,
    check?: number,
  ): Promise<RenderAnswer> {
    const entry = await ensureShared();
    let reply: WorkerReply;
    try {
      reply = await timedStep(
        'render',
        entry.handle,
        'shared',
        () => renderIn(entry.handle, job, limitMs),
        () => ({
          state: entry.warmed ? 'ready' : 'loaded',
          limit: limitMs,
          check,
        }),
      );
    } catch (error) {
      retireShared(entry);
      throw error;
    }
    const answer: RenderAnswer = { ...reply, mode: 'shared' };
    if (configured !== 'auto' || effective === 'fresh') return answer;
    const count = documentCount(reply);
    if (count === undefined) return answer;
    const expected = pageDocuments.get(job.page);
    // A higher count replaces a lower one, such as after an undo: a later drop is measured from it.
    if (expected === undefined || count >= expected) {
      pageDocuments.set(job.page, count);
      return answer;
    }
    return confirmFewer(entry, job, count, expected);
  }

  /** A shared render that read fewer documents than its page's count is only a suspicion: an edit does that too,
   *  when it hides a post or removes a reference. The same job runs once in a fresh worker, which holds nothing of earlier
   *  renders, and the answer is that one. More documents there: the site keeps state. The same or fewer: the edit is the
   *  cause, and the fresh count is the page's count from now on. */
  async function confirmFewer(
    entry: SharedWorker,
    job: RenderJob,
    count: number,
    expected: number,
  ): Promise<RenderAnswer> {
    const unconfirmed = `[preview] ${job.page} read ${count} documents after ${expected} and a fresh render did not confirm it, so renders run in fresh workers`;
    const leaveUnconfirmed = (): void => {
      // While the check has not decided, it is a check that did not finish (check).
      if (effective === null) return;
      checkFailed = true;
      switchToFresh(unconfirmed);
    };
    // A memory cap with no room for a second worker: the shared one ends first, and the next render starts a new one.
    confirmingAlone = spareTarget < SPARES_FOR_A_SECOND_WORKER;
    let reply: WorkerReply;
    try {
      if (confirmingAlone) {
        dropShared(entry);
        await exit(entry.handle, true);
      }
      reply = await renderFresh(job);
    } catch (error) {
      leaveUnconfirmed();
      throw error;
    } finally {
      confirmingAlone = false;
    }
    const answer: RenderAnswer = { ...reply, mode: 'fresh' };
    const fresh = documentCount(reply);
    if (fresh === undefined) {
      leaveUnconfirmed();
    } else if (fresh > count) {
      switchToFresh(
        `[preview] ${job.page} read ${count} documents after ${expected}: the site keeps state between renders, so renders run in fresh workers`,
      );
    } else {
      pageDocuments.set(job.page, fresh);
    }
    return answer;
  }

  function switchToFresh(message: string): void {
    log(message);
    effective = 'fresh';
    if (shared !== null) retireShared(shared);
    topUp();
  }

  // ---- fresh workers -----------------------------------------------------------------------

  function remove(spare: Spare): void {
    const at = spares.indexOf(spare);
    if (at >= 0) spares.splice(at, 1);
  }

  function startSpare(): void {
    const handle = options.createWorker();
    const spare: Spare = {
      handle,
      state: 'loading',
      taken: false,
      loaded: Promise.resolve(),
    };
    spare.loaded = loadWorker(handle, 'normal', 'fresh').then(() => {
      spare.state = 'loaded';
    });
    spares.push(spare);
    watchExit(handle);
    void handle.exited.then(() => remove(spare));
    spare.loaded.then(
      () => warmSpare(spare),
      () => remove(spare),
    );
  }

  /** The warm step of a spare: skipped when a render took the spare before its turn. A render that takes the spare while it
   *  warms owns the worker: the warm-up is abandoned at the step limit and never stops it. */
  async function warmSpare(spare: Spare): Promise<void> {
    const warmed = await lifecycle.run(async () => {
      if (spare.taken || closed) return undefined;
      spare.state = 'warming';
      return warmStep(spare.handle, 'fresh', () => !spare.taken);
    });
    if (warmed !== undefined) countWarm(warmed);
    if (warmed !== undefined && !spare.taken) spare.state = 'ready';
  }

  /** Counts the warm-ups of spares that time out in a row: too many, and no spare is started for `warmBackoffMs`. Any other
   *  outcome breaks the row. */
  function countWarm(outcome: WarmOutcome): void {
    if (outcome !== 'timeout') {
      warmTimeouts = 0;
      return;
    }
    if (closed) return;
    warmTimeouts += 1;
    if (warmTimeouts < WARM_TIMEOUTS_IN_A_ROW) return;
    warmTimeouts = 0;
    sparesPausedUntil = now() + warmBackoffMs;
    log(
      `[preview] ${WARM_TIMEOUTS_IN_A_ROW} render workers in a row did not warm up in time: no spare is started for ${warmBackoffMs / 1000} s, and renders start a worker of their own`,
    );
  }

  /** Starts spares until the target, unless the pool is closed, not fresh, backing off a failed load, or pausing after
   *  warm-ups that timed out. */
  function topUp(): void {
    if (closed || !started || effective !== 'fresh') return;
    if (now() < sparesPausedUntil) return;
    while (spares.length < spareTarget && !backedOff()) startSpare();
  }

  /** A worker for one render: a ready spare, else a loaded one (it may be warming), else one still loading, else a cold one.
   *  It never waits for a warm-up. `state` is the spare's state when the render takes it (`cold` for a new worker). */
  async function takeWorker(): Promise<{
    handle: WorkerHandle;
    state: SpareState | 'cold';
  }> {
    // A render that was queued when the pool closed must not start a child.
    if (closed) throw new PoolError('render-worker-failed', CLOSED_MESSAGE);
    const spare = [...spares].sort((a, b) => RANK[a.state] - RANK[b.state])[0];
    if (spare === undefined) {
      // Backoff applies only when a new child is needed: a usable spare serves the render.
      assertNotBackedOff();
      const handle = options.createWorker();
      watchExit(handle);
      await loadWorker(handle, 'urgent', 'fresh');
      topUp();
      return { handle, state: 'cold' };
    }
    const state = spare.state;
    spare.taken = true;
    remove(spare);
    topUp();
    await spare.loaded;
    return { handle: spare.handle, state };
  }

  async function renderFresh(job: RenderJob): Promise<WorkerReply> {
    const { handle, state } = await takeWorker();
    // A worker whose warm-up has not completed spends its first render on the warm-up, so it gets the step limit.
    const limitMs = state === 'ready' ? renderTimeoutMs : stepTimeoutMs;
    let answered = false;
    try {
      const reply = await timedStep(
        'render',
        handle,
        'fresh',
        () => renderIn(handle, job, limitMs),
        () => ({ state, limit: limitMs }),
      );
      answered = true;
      return reply;
    } catch (error) {
      if (!closed) {
        log(
          `[preview] a fresh render of ${job.page} did not answer: ${firstLine(error)}`,
        );
      }
      throw error;
    } finally {
      void exit(handle, !answered);
    }
  }

  // ---- the one-at-a-time scheduler ---------------------------------------------------------

  async function execute(job: RenderJob): Promise<RenderAnswer> {
    await decided;
    if (effective !== 'fresh') return renderShared(job);
    return { ...(await renderFresh(job)), mode: 'fresh' };
  }

  async function run(entry: Waiting): Promise<void> {
    running = true;
    try {
      entry.resolve(await execute(entry.job));
    } catch (error) {
      entry.reject(toPoolError(error));
    } finally {
      running = false;
      awaitQuiet();
      const next = waiting.entries().next();
      if (next.done !== true) {
        waiting.delete(next.value[0]);
        void run(next.value[1]);
      }
    }
  }

  // ---- start and the auto check ------------------------------------------------------------

  /** The warm-up check of `auto`: the check page twice in the shared worker, each render under the step limit, which is the
   *  limit of a load too. Shared is decided when both renders count documents and no state is found; a drop that a fresh
   *  render does not repeat is state, decided by renderShared. A check that ends any other way is a failed check. */
  async function check(): Promise<void> {
    try {
      const first = await renderShared(checkJob, stepTimeoutMs, 1);
      if (documentCount(first) === undefined) {
        throw unlistedPage(checkJob, first);
      }
      const second = await renderShared(checkJob, stepTimeoutMs, 2);
      if (effective === null) {
        if (documentCount(second) === undefined) {
          throw unlistedPage(checkJob, second);
        }
        effective = 'shared';
      }
    } catch (error) {
      if (effective === null) failCheck(error);
    }
  }

  /** A failed check: the session renders in fresh workers, and the session end clears the verdict, so the next session checks
   *  again. The shared worker the check used is ended, and the spares start. */
  function failCheck(error: unknown): void {
    effective = 'fresh';
    checkFailed = true;
    // The counts of the failed check are no baseline for a later check.
    pageDocuments.clear();
    if (!closed) {
      log(
        `[preview] the render isolation check did not finish, so this session renders in fresh workers: ${firstLine(error)}`,
      );
    }
    if (shared !== null) retireShared(shared);
    topUp();
  }

  // ---- background work ---------------------------------------------------------------------

  let background: {
    handle: WorkerHandle;
    loaded: boolean;
    used: boolean;
  } | null = null;
  let backgroundRunning = false;
  /** Render and warm calls so far. A background job starts only when none came for `quietMs`. */
  let calls = 0;
  /** Its worker did not load, or too many jobs in a row got no answer: none runs until the next session. */
  let backgroundStopped = false;
  /** Jobs in a row that got no answer. Each costs up to the step limit and a new worker. */
  let unanswered = 0;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;

  /** Nothing of the editor's runs or waits, and no worker is being started. */
  function quiet(): boolean {
    return (
      started &&
      !running &&
      warming === 0 &&
      waiting.size === 0 &&
      !(configured === 'auto' && effective === null) &&
      lifecycle.idle()
    );
  }

  /** Looks again after `quietMs`. */
  function awaitQuiet(): void {
    if (work === undefined || closed) return;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => void runBackground(), quietMs);
    quietTimer.unref?.();
  }

  function dropBackground(): void {
    const dropped = background;
    background = null;
    if (dropped !== null) void exit(dropped.handle, true);
  }

  /** A render or warm call: a background worker that is still loading would be in its way, so it ends. One that is loaded
   *  runs at the lowest priority and is left to finish its job. */
  function giveWay(): void {
    calls += 1;
    if (background !== null && !background.loaded) dropBackground();
    awaitQuiet();
  }

  /** Runs background jobs while the pool is quiet. */
  async function runBackground(): Promise<void> {
    if (work === undefined || closed || !started || backgroundStopped) return;
    if (backgroundRunning || !quiet()) {
      awaitQuiet();
      return;
    }
    const job = work.next();
    if (job === undefined) {
      dropBackground();
      return;
    }
    backgroundRunning = true;
    const seen = calls;
    if (job.alone && effective !== 'shared' && background?.used)
      dropBackground();
    const worker = background ?? {
      handle: options.createWorker(true),
      loaded: false,
      used: false,
    };
    background = worker;
    /** A call came while the worker loaded or waited its turn: the job waits for the next quiet. */
    let putOff = false;
    try {
      if (!worker.loaded) {
        await lifecycle.run(async () => {
          if (background !== worker) return;
          await limited(worker.handle, worker.handle.load(), 'load');
        }, 'background');
        worker.loaded = true;
      }
      if (background === worker) {
        putOff = calls !== seen || !quiet();
        if (!putOff) {
          worker.used = true;
          const reply = await renderIn(worker.handle, job, stepTimeoutMs);
          if (background === worker) {
            unanswered = 0;
            work.done(reply);
          }
        }
      }
    } catch (error) {
      // A worker that was dropped on the way is no failure: its job is asked for again.
      if (background === worker) {
        dropBackground();
        log(
          `[preview] a background job of ${job.page} did not answer: ${firstLine(error)}`,
        );
        if (!worker.loaded) backgroundStopped = true;
        else {
          work.done(undefined);
          unanswered += 1;
          if (unanswered === UNANSWERED_IN_A_ROW) {
            backgroundStopped = true;
            log(
              `[preview] ${UNANSWERED_IN_A_ROW} background jobs in a row did not answer: no more run in this editing session`,
            );
          }
        }
      }
    } finally {
      backgroundRunning = false;
    }
    if (putOff || calls !== seen || !quiet()) awaitQuiet();
    else void runBackground();
  }

  // ---- the editing session ----------------------------------------------------------------

  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  /** A render or warm call: the session is active, and its idle time starts again. */
  function touch(): void {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(endSession, idleMs);
    // A pending timer must not keep the node alive.
    idleTimer.unref?.();
    giveWay();
  }

  /** No call for `idleMs`: the session ends and every worker exits, so a dormant node keeps no child. A render that still runs
   *  keeps the session. The next call starts it again. */
  function endSession(): void {
    if (closed) return;
    // A render that runs or waits, or the check of `auto` that has not decided, keeps the session.
    if (
      running ||
      warming > 0 ||
      waiting.size > 0 ||
      (configured === 'auto' && effective === null)
    ) {
      touch();
      return;
    }
    started = false;
    clearTimeout(quietTimer);
    dropBackground();
    backgroundStopped = false;
    unanswered = 0;
    // The verdict of a failed check is for this session only: the next session runs the check again.
    if (checkFailed) {
      effective = null;
      checkFailed = false;
      pageDocuments.clear();
    }
    log('[preview] the editing session ended: the render workers exit');
    const handles = [
      ...spares.splice(0).map((spare) => {
        spare.taken = true;
        return spare.handle;
      }),
      ...(shared ? [shared.handle] : []),
    ];
    shared = null;
    for (const handle of handles) void exit(handle);
  }

  /** Starts, or continues, the session. A new session starts the workers: the spares under `fresh`, the shared worker (and the
   *  check of `auto` while it has not decided) otherwise. */
  function start(): void {
    if (closed) return;
    touch();
    if (started) return;
    started = true;
    if (effective === 'fresh') {
      topUp();
      return;
    }
    ensureShared().catch(() => undefined);
    if (configured === 'auto' && effective === null) decided = check();
  }

  return {
    render(job) {
      start();
      return new Promise<RenderAnswer>((resolve, reject) => {
        const entry: Waiting = { job, resolve, reject };
        if (!running) {
          void run(entry);
          return;
        }
        const replaced = waiting.get(job.page);
        waiting.set(job.page, entry);
        replaced?.reject(
          new PoolError(
            'superseded',
            `A newer render of ${job.page} replaced this one`,
          ),
        );
      });
    },
    async warm() {
      start();
      if (effective === 'fresh' || configured === 'fresh' || confirmingAlone) {
        return;
      }
      warming += 1;
      try {
        // Under auto this answers once the shared worker is warm. The check runs on, and until it decides the answer
        // carries no mode header. Renders still wait for the check (execute).
        await ensureShared();
      } finally {
        warming -= 1;
        // The idle time counts from the end of the warm-up, not from its start.
        if (!closed) touch();
      }
    },
    mode() {
      return { configured, effective, spares: spareTarget };
    },
    stats() {
      return { crashes };
    },
    async close() {
      closed = true;
      clearTimeout(idleTimer);
      clearTimeout(quietTimer);
      dropBackground();
      const handles = [
        ...spares.map((spare) => spare.handle),
        ...(shared ? [shared.handle] : []),
      ];
      spares.length = 0;
      shared = null;
      for (const handle of handles) await exit(handle, true);
    },
  };
}
