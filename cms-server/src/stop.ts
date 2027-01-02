// The order of a stop, with one limit for all of it. Each step waits for the one before it. When the limit passes, the
// log says what the stop waited for, no later step starts, and the stop rejects, so the process ends.
import type { Logger } from './log.ts';

// A host kills a server that does not stop in time: Docker waits 10 s by default.
export const STOP_LIMIT_MS = 8_000;

export interface StopStep {
  /** What the log says the stop waited for. */
  readonly name: string;
  readonly run: () => unknown;
}

export interface StopOptions {
  /** Called once, when the stop begins. It may start work that the steps wait for. */
  readonly begin: () => readonly StopStep[];
  /** The requests that have not ended, for the log. */
  readonly running: () => string[];
  /** Ends what would outlive the process, without waiting, when the limit passes. */
  readonly abandon: () => void;
  readonly log: Logger;
  readonly limitMs?: number;
}

/** A stop that runs once: the first call does the work, and later calls return the same promise. */
export function createStop({
  begin,
  running,
  abandon,
  log,
  limitMs = STOP_LIMIT_MS,
}: StopOptions): () => Promise<void> {
  let stopping: Promise<void> | undefined;

  async function stop(): Promise<void> {
    const steps = begin();
    let waitingFor = '';
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        late = true;
        log.error('The stop passed its limit, so the server exits now', {
          limitMs,
          waitingFor,
          requests: running(),
        });
        abandon();
        reject(new Error(`The stop passed its limit of ${limitMs} ms`));
      }, limitMs);
    });
    const done = (async () => {
      for (const step of steps) {
        if (late) return;
        waitingFor = step.name;
        try {
          await step.run();
        } catch (error: unknown) {
          log.error('A step of the stop failed', { step: step.name });
          throw error;
        }
      }
    })();
    try {
      await Promise.race([done, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  return () => {
    stopping ??= stop();
    return stopping;
  };
}
