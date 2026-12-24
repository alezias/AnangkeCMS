import { describe, expect, it, vi } from 'vitest';
import {
  createRenderRetry,
  GIVE_UP_MS,
  RETRY_PAUSE_MS,
  unanswered,
} from './render-retry.ts';

function setup() {
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  const resend = vi.fn();
  const retry = createRenderRetry({
    schedule(run, ms) {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    resend,
  });
  const live = () =>
    timers.filter((timer) => !timer.cancelled).map((timer) => timer.ms);
  /** Runs the newest live timer of this delay, once. */
  const elapse = (ms: number) => {
    const timer = timers.findLast((t) => t.ms === ms && !t.cancelled);
    if (timer === undefined) return;
    timer.cancelled = true;
    timer.run();
  };
  return { retry, resend, live, elapse };
}

describe('unanswered', () => {
  it.each([
    [0, 'TypeError: Failed to fetch', true],
    [503, 'The preview is not available yet. Try again.', true],
    [502, '<html>Bad Gateway</html>', true],
    [503, 'null', true],
    [503, '"down"', true],
    [503, '{"code":"render-worker-failed","message":"boom"}', false],
    [502, '{"message":"x"}', false],
    [500, 'x', false],
    [501, 'x', false],
    [504, 'x', false],
    [404, 'x', false],
    [422, 'x', false],
    [1, 'x', false],
  ])('reads %i %s as %s', (status, body, expected) => {
    expect(unanswered(status, body)).toBe(expected);
  });
});

describe('createRenderRetry', () => {
  it('has the waits it says', () => {
    expect([RETRY_PAUSE_MS, GIVE_UP_MS]).toStrictEqual([500, 10_000]);
  });

  it('keeps one resend and one end of wait, however many failures come', () => {
    const { retry, resend, live, elapse } = setup();
    const show = vi.fn();
    retry.failed(show);
    retry.failed(show);
    expect(live()).toStrictEqual([GIVE_UP_MS, RETRY_PAUSE_MS]);
    elapse(RETRY_PAUSE_MS);
    expect(resend).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
  });

  it('shows the newest failure when the wait runs out, and later ones at once', () => {
    const { retry, live, elapse } = setup();
    const first = vi.fn();
    const second = vi.fn();
    retry.failed(first);
    retry.failed(second);
    elapse(GIVE_UP_MS);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(live()).toStrictEqual([]);
    const third = vi.fn();
    retry.failed(third);
    expect(third).toHaveBeenCalledTimes(1);
    expect(live()).toStrictEqual([]);
  });

  it('forgets the wait when a page answers, and starts a new one after it', () => {
    const { retry, live, elapse } = setup();
    const show = vi.fn();
    retry.failed(show);
    retry.settled();
    expect(live()).toStrictEqual([]);
    retry.failed(show);
    expect(live()).toStrictEqual([GIVE_UP_MS, RETRY_PAUSE_MS]);
    elapse(GIVE_UP_MS);
    retry.settled();
    retry.failed(show);
    expect(show).toHaveBeenCalledTimes(1);
    expect(live()).toStrictEqual([GIVE_UP_MS, RETRY_PAUSE_MS]);
  });
});
