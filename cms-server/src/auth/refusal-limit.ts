// How many refused links get an answer of their own and a line in the log. It is for the load only: a token is 256
// random bits, so there is nothing to guess. A good link is never counted nor held back, so nobody can lock the
// owner out by sending bad ones.

const MAX_REFUSALS = 30;
const WINDOW_MS = 60_000;

export interface RefusalLimit {
  /** Counts a refused link. False when there were too many in this minute. */
  allow(): boolean;
}

export function createRefusalLimit(
  now: () => number = Date.now,
  max: number = MAX_REFUSALS,
): RefusalLimit {
  let began = Number.NEGATIVE_INFINITY;
  let count = 0;
  return {
    allow() {
      const time = now();
      if (time - began >= WINDOW_MS) {
        began = time;
        count = 0;
      }
      count += 1;
      return count <= max;
    },
  };
}
