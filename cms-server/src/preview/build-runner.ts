// The build queue of cms-server. One build runs at a time. A request for the commit that is being built, with nothing
// waiting behind that build, gets its result. Any other request during a build queues one more build, and each further
// request merges into that queued build, which takes the newest commit asked for. Every caller gets the result of the
// build that covers its request.
import { randomUUID } from 'node:crypto';

/** The first failing file of a build, and its message. `file` is relative to the site folder, when the build named one. */
export interface BuildError {
  readonly file: string | null;
  readonly message: string;
  /** The address of the page that broke, when the build's log names it (a URL path, see build-commit.ts). */
  readonly page?: string;
}

/**
 * The outcome of one build. `dir` is the bundle folder. A failed build's folder is removed, so check `ok` first.
 */
export interface BuildResult {
  readonly bundleId: string;
  readonly dir: string;
  readonly ok: boolean;
  readonly firstError: BuildError | null;
  /**
   * Set on a failed build that did not end by itself with an error: it ran over its time, was killed, or failed before
   * or around the child. The same commit may well build when it is tried again.
   */
  readonly interrupted?: boolean;
}

/** One build to run: the commit to build, and the id its bundle gets. */
export interface BuildJob {
  readonly commit: string;
  readonly bundleId: string;
}

/** Runs one build. A rejection is an error of the machinery around the build, not a failed build. */
export type BuildFn = (job: BuildJob) => Promise<BuildResult>;

export interface BuildRunner {
  /**
   * Asks for a build of `commit`. Resolves with the result of the build that runs it. With `rebuild`, a build of the
   * commit that already runs does not do: one that starts after this call is asked for.
   */
  request(
    commit: string,
    options?: { readonly rebuild?: boolean },
  ): Promise<BuildResult>;
  /**
   * Builds `commit` as a candidate: it takes the build slot after the builds already queued, and runs
   * `buildCandidate`. A request made after it queues behind it and is not merged into it.
   */
  candidate(commit: string): Promise<BuildResult>;
  /** True while no build runs and none waits. */
  idle(): boolean;
}

export interface BuildRunnerOptions {
  readonly build: BuildFn;
  /** The function a candidate runs. Default: `build`. The lifecycle passes its raw builder, without the request bookkeeping. */
  readonly buildCandidate?: BuildFn;
  /** The id of each new bundle. Default: a random UUID. */
  readonly newBundleId?: () => string;
}

// A build waiting in the queue: the commit to build, the function that runs it, and the promise of every caller that waits
// for it. A request merges only into the last waiting build, and only when that one is a request, never a candidate.
interface Waiting {
  commit: string;
  readonly kind: 'request' | 'candidate';
  readonly run: BuildFn;
  readonly done: PromiseWithResolvers<BuildResult>;
}

export function createBuildRunner({
  build,
  buildCandidate = build,
  newBundleId = randomUUID,
}: BuildRunnerOptions): BuildRunner {
  // The build that runs, set while a drain runs. `queue` holds the builds that wait behind it, in the order they were
  // asked for.
  let running: Waiting | undefined;
  const queue: Waiting[] = [];

  // Runs the queued builds in order, until none is left. A failed build rejects only its own callers.
  async function drain(): Promise<void> {
    let next = queue.shift();
    while (next !== undefined) {
      const current = next;
      running = current;
      try {
        const bundleId = newBundleId();
        current.done.resolve(
          await current.run({ commit: current.commit, bundleId }),
        );
      } catch (error: unknown) {
        current.done.reject(error);
      }
      next = queue.shift();
    }
    running = undefined;
  }

  // Queues `waiting` behind the builds already queued, and starts the drain when none runs.
  function enqueue(waiting: Waiting): Promise<BuildResult> {
    queue.push(waiting);
    // The drain takes the first build before it waits for anything, so `running` is set when it returns.
    if (running === undefined) void drain();
    return waiting.done.promise;
  }

  return {
    idle: () => running === undefined,
    request(commit, { rebuild = false } = {}) {
      // Not while another build waits: that one is served after the running one, so this request has to follow it.
      if (
        !rebuild &&
        queue.length === 0 &&
        running?.kind === 'request' &&
        running.commit === commit
      )
        return running.done.promise;
      const last = queue.at(-1);
      if (last?.kind === 'request') {
        last.commit = commit;
        return last.done.promise;
      }
      return enqueue({
        commit,
        kind: 'request',
        run: build,
        done: Promise.withResolvers<BuildResult>(),
      });
    },
    candidate(commit) {
      return enqueue({
        commit,
        kind: 'candidate',
        run: buildCandidate,
        done: Promise.withResolvers<BuildResult>(),
      });
    },
  };
}
