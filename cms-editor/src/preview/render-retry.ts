// A render the preview node did not answer. The node is stopped and started again when the served build changes
// (after a publish or an upstream change), and a render that meets that moment gets no answer. Such a failure is
// not shown at once: the draft is sent again until a page answers. A node that stays down has its failure shown
// after a while. An error the node itself answers with is a real one and never waits here.

/** The wait before the draft is sent again. */
export const RETRY_PAUSE_MS = 500;
/** How long renders may go unanswered before the failure is shown. A node's restart takes a few seconds. */
export const GIVE_UP_MS = 10_000;

/**
 * Whether a failed render got no answer from the preview node. A status of 0 is a request that reached nothing. A
 * 502 or a 503 is one from in front of the node when its body is not JSON: the node's own answers are.
 */
export function unanswered(status: number, body: string): boolean {
  if (status === 0) return true;
  if (status !== 502 && status !== 503) return false;
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed !== 'object' || parsed === null;
  } catch {
    return true;
  }
}

export interface RenderRetryOptions {
  /** Runs `run` after `ms` and returns a function that cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** Sends the draft again. */
  readonly resend: () => void;
}

export interface RenderRetry {
  /** A render got no answer. `show` shows that failure, now or once the wait is over. */
  failed(show: () => void): void;
  /** The wait is over with nothing to show: a page answered, or another page took its place. */
  settled(): void;
}

export function createRenderRetry({
  schedule,
  resend,
}: RenderRetryOptions): RenderRetry {
  let cancelResend: (() => void) | undefined;
  let cancelGiveUp: (() => void) | undefined;
  /** Shows the newest failure that waits. */
  let held: (() => void) | undefined;
  /** Set once a wait ran out: until a page answers, a failure shows at once. */
  let gaveUp = false;

  function giveUp(): void {
    cancelResend?.();
    gaveUp = true;
    held?.();
  }

  return {
    failed(show) {
      if (gaveUp) {
        show();
        return;
      }
      held = show;
      cancelGiveUp ??= schedule(giveUp, GIVE_UP_MS);
      cancelResend?.();
      cancelResend = schedule(resend, RETRY_PAUSE_MS);
    },
    settled() {
      cancelResend?.();
      cancelGiveUp?.();
      cancelGiveUp = undefined;
      held = undefined;
      gaveUp = false;
    },
  };
}
