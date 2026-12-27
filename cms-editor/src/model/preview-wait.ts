// The wait of a save the preview could not check. The server says so before it writes anything, so the same save can be
// sent again: once the status says the preview node is ready, or after a short pause when it already was. The wait ends
// when the node has failed, or is stopped after a failed build, after a limit in which the time of a running build does
// not count, or after a few sends in a row to a node that every read says is ready.
import type { StatusAnswerBody } from 'cms-contract';

/** The pause between two looks at the status, so also the shortest time before a save is sent again. */
export const PREVIEW_LOOK_MS = 1000;
/** The longest a save waits, not counting the time a build runs. */
export const PREVIEW_WAIT_MS = 60_000;
/** The most times in a row a save is sent again while every read says the node is ready: it then refuses the save for
 *  another reason than being away. */
export const READY_RESENDS = 5;
/** A status that says a build runs is believed this long: with no newer read, the server may be gone. */
export const STALE_STATUS_MS = 10_000;

/**
 * Starts the wait of one save, at its first refusal. Each call waits, then answers true when the save is to be sent
 * again, or false when the wait is over. The limit counts from the start, the requests in between included.
 */
export function createPreviewWait(deps: {
  /** The newest answer of GET /api/status; a new object for every read. */
  readonly status: () => StatusAnswerBody | undefined;
  /** Runs `run` after `ms`. */
  readonly schedule: (run: () => void, ms: number) => unknown;
  /** The time in milliseconds. */
  readonly now: () => number;
}): () => Promise<boolean> {
  let spent = 0;
  let counted = deps.now();
  let seen: StatusAnswerBody | undefined;
  let seenAt = counted;
  /** The sends in a row asked for with no read saying the node is anything but ready. */
  let resends = 0;
  return async () => {
    for (let looked = false; ; looked = true) {
      const status = deps.status();
      const now = deps.now();
      if (status !== seen) {
        seen = status;
        seenAt = now;
      }
      const building =
        status?.build?.state === 'building' && now - seenAt < STALE_STATUS_MS;
      if (!building) spent += now - counted;
      counted = now;
      // A restarting node still names the error that stopped it, so the states are read, not the errors. A failed build
      // stays failed while an older node goes on serving: it ends the wait only when no node is there to answer.
      const node = status?.node?.state;
      if (
        node === 'failed' ||
        (node === 'stopped' && status?.build?.state === 'failed')
      )
        return false;
      if (spent >= PREVIEW_WAIT_MS) return false;
      if (node !== 'ready') resends = 0;
      else if (resends >= READY_RESENDS) return false;
      else if (looked) {
        resends += 1;
        return true;
      }
      await new Promise<void>((resolve) => {
        deps.schedule(resolve, PREVIEW_LOOK_MS);
      });
    }
  };
}
