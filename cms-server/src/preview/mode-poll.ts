// The poll that follows a warm-up while the node's render mode is undecided: under `auto` the status shows
// `auto (checking)` until the node's check decides, and each warm call answers with the mode the node has then. The poll
// asks again every few seconds and stops at the verdict, when the node is no longer ready, or at its ceiling. One poll is
// in flight at a time, and a start while a poll runs does nothing.
import type { Logger } from '../log.ts';
import type { RenderModeName } from './render-mode.ts';

/** How long the poll waits between two asks. */
const MODE_POLL_INTERVAL_MS = 2_000;
/** The node's step limit: the default `stepTimeoutMs` of its render pool. A load and a warm-up each take at most that. */
const NODE_STEP_LIMIT_MS = 30_000;
/** The margin on top of two step limits, for a check that is slower than its typical time. */
const MODE_POLL_MARGIN_MS = 10_000;
/** The longest a poll runs: two node step limits and a margin. A check that takes longer is reported, and the status stays undecided. */
export const MODE_POLL_CEILING_MS =
  2 * NODE_STEP_LIMIT_MS + MODE_POLL_MARGIN_MS;

export interface ModePollOptions {
  /** Asks the node once, with the longest the ask may take (the time left to the ceiling, at most the node client's limit). Its
   *  answer records the mode the node has; it rejects when the node does not answer. */
  readonly ask: (limitMs: number) => Promise<void>;
  /** The mode the status shows. */
  readonly current: () => RenderModeName;
  /** Whether the node is still ready. A poll stops when it is not. */
  readonly active: () => boolean;
  readonly log: Logger;
  readonly intervalMs?: number;
  readonly ceilingMs?: number;
  /** The clock, in milliseconds. */
  readonly now?: () => number;
}

export interface ModePoll {
  /** Starts a poll while the mode is undecided and no poll runs. Otherwise does nothing. */
  start(): void;
}

export function createModePoll(options: ModePollOptions): ModePoll {
  const { ask, current, active, log } = options;
  const intervalMs = options.intervalMs ?? MODE_POLL_INTERVAL_MS;
  const ceilingMs = options.ceilingMs ?? MODE_POLL_CEILING_MS;
  const now = options.now ?? Date.now;
  let polling = false;

  function undecided(): boolean {
    return active() && current() === 'auto (checking)';
  }

  /** The next tick: after the interval, but not after the ceiling. */
  function schedule(deadline: number): void {
    const wait = Math.min(intervalMs, Math.max(0, deadline - now()));
    const timer = setTimeout(() => void tick(deadline), wait);
    // A pending poll must not keep the process alive.
    timer.unref?.();
  }

  function atCeiling(): void {
    polling = false;
    log.warn('the render mode is still undecided after the poll ceiling', {
      ceilingSeconds: ceilingMs / 1000,
    });
  }

  async function tick(deadline: number): Promise<void> {
    if (!undecided()) {
      polling = false;
      return;
    }
    const left = deadline - now();
    if (left <= 0) {
      atCeiling();
      return;
    }
    try {
      // The ask may not outlast the ceiling: its limit is the time left.
      await ask(left);
    } catch {
      // The node did not answer: the next poll asks again, until the ceiling or the end of the session.
    }
    if (!undecided()) {
      polling = false;
      return;
    }
    if (deadline - now() <= 0) {
      atCeiling();
      return;
    }
    schedule(deadline);
  }

  return {
    start() {
      if (polling || !undecided()) return;
      polling = true;
      schedule(now() + ceilingMs);
    },
  };
}
