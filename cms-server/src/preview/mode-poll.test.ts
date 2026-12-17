import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../log.ts';
import { createModePoll, MODE_POLL_CEILING_MS } from './mode-poll.ts';
import { createRenderModeTracker } from './render-mode.ts';

const INTERVAL = 2_000;

/** A poll over a tracker that starts undecided. `onAsk` runs on each ask (the n-th from 1) and may decide the mode. */
function setup(
  options: {
    readonly onAsk?: (n: number) => Promise<void> | void;
    readonly ceilingMs?: number;
  } = {},
) {
  const tracker = createRenderModeTracker('auto');
  const warnings: string[] = [];
  const log: Logger = {
    info: () => undefined,
    warn: (message) => {
      warnings.push(message);
    },
    error: () => undefined,
  };
  const state = { ready: true, asks: 0 };
  const poll = createModePoll({
    ask: async () => {
      state.asks += 1;
      await options.onAsk?.(state.asks);
    },
    current: () => tracker.current(),
    active: () => state.ready,
    log,
    intervalMs: INTERVAL,
    ...(options.ceilingMs === undefined
      ? {}
      : { ceilingMs: options.ceilingMs }),
  });
  return { poll, tracker, warnings, state };
}

describe('createModePoll', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('asks every 2 s until the node decides, and stops at the verdict', async () => {
    const { poll, tracker, state } = setup({
      onAsk: (n) => {
        if (n === 2) tracker.record('shared');
      },
    });
    poll.start();
    await advance(INTERVAL);
    expect(state.asks).toBe(1);
    await advance(INTERVAL);
    expect(state.asks).toBe(2);
    expect(tracker.current()).toBe('shared');
    await advance(10 * INTERVAL);
    expect(state.asks).toBe(2);
  });

  it('keeps one ask in flight: the next waits for the answer of the last', async () => {
    let answer: (() => void) | undefined;
    const { poll, state } = setup({
      onAsk: () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    });
    poll.start();
    await advance(10 * INTERVAL);
    expect(state.asks).toBe(1);
    answer?.();
    await advance(INTERVAL);
    expect(state.asks).toBe(2);
  });

  it('does not start a second poll while one runs', async () => {
    const { poll, state } = setup();
    poll.start();
    poll.start();
    await advance(INTERVAL);
    expect(state.asks).toBe(1);
  });

  it('does nothing when the mode is decided already', async () => {
    const { poll, tracker, state } = setup();
    tracker.record('fresh');
    poll.start();
    await advance(10 * INTERVAL);
    expect(state.asks).toBe(0);
  });

  it('stops when the node is no longer ready', async () => {
    const { poll, state } = setup();
    poll.start();
    await advance(INTERVAL);
    expect(state.asks).toBe(1);
    state.ready = false;
    await advance(10 * INTERVAL);
    expect(state.asks).toBe(1);
  });

  it('does not start when the node is not ready, and a later start does', async () => {
    const { poll, state } = setup();
    state.ready = false;
    poll.start();
    await advance(10 * INTERVAL);
    expect(state.asks).toBe(0);
    state.ready = true;
    poll.start();
    await advance(INTERVAL);
    expect(state.asks).toBe(1);
  });

  it('stops at the ceiling and warns once, and the status stays undecided', async () => {
    const { poll, tracker, warnings, state } = setup({
      ceilingMs: 10_000,
    });
    poll.start();
    await advance(60_000);
    // Asks at 2, 4, 6 and 8 s; the tick at the ceiling (10 s) warns and stops.
    expect(state.asks).toBe(4);
    expect(warnings).toEqual([
      'the render mode is still undecided after the poll ceiling',
    ]);
    expect(tracker.current()).toBe('auto (checking)');
  });

  it('cuts an ask that is still running at the ceiling to the time left, and warns at the ceiling', async () => {
    const tracker = createRenderModeTracker('auto');
    const warnings: string[] = [];
    const limits: number[] = [];
    const log: Logger = {
      info: () => undefined,
      warn: (message) => {
        warnings.push(message);
      },
      error: () => undefined,
    };
    // An ask that never answers on its own: it ends when its limit runs out.
    const poll = createModePoll({
      ask: (limitMs) => {
        limits.push(limitMs);
        return new Promise<void>((_resolve, reject) => {
          setTimeout(
            () => reject(new Error('the node did not answer')),
            limitMs,
          );
        });
      },
      current: () => tracker.current(),
      active: () => true,
      log,
      intervalMs: INTERVAL,
      ceilingMs: 5_000,
    });
    poll.start();
    // The first ask starts at 2 s with 3 s left: it ends at the ceiling, and no ask follows.
    await advance(4_999);
    expect(warnings).toEqual([]);
    await advance(1);
    expect(limits).toEqual([3_000]);
    expect(warnings).toEqual([
      'the render mode is still undecided after the poll ceiling',
    ]);
    await advance(60_000);
    expect(limits).toEqual([3_000]);
    expect(warnings).toHaveLength(1);
  });

  it('keeps asking after an ask that did not answer, until the verdict', async () => {
    const { poll, tracker, state } = setup({
      onAsk: (n) => {
        if (n === 1) throw new Error('the node did not answer');
        if (n === 2) tracker.record('shared');
      },
    });
    poll.start();
    await advance(2 * INTERVAL);
    expect(state.asks).toBe(2);
    expect(tracker.current()).toBe('shared');
  });

  it('gives a check the ceiling of two node step limits and a margin', () => {
    expect(MODE_POLL_CEILING_MS).toBe(70_000);
  });
});
