// The status's mode across a node session that ends after a failed check. The modules are the ones run.ts wires: the
// warm-up (createWarmUp), the node client's answers (the tracker), and the poll. The node is a model of the pool.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../log.ts';
import { createModePoll } from './mode-poll.ts';
import { createWarmUp } from './preview-url.ts';
import { createRenderModeTracker } from './render-mode.ts';

const MINUTE = 60 * 1000;
/** The node's idle time, shortened for the test. The warm-up window is this less a minute. */
const IDLE_MS = 2 * MINUTE;
/** How long the node's check takes to decide. */
const CHECK_MS = 5_000;

type Verdict = 'failed' | 'shared';

/** The node as cms-server sees it. A warm answer carries the mode once the check decided, and no mode before. A failed check
 *  decides fresh for its session only; the session ends after the idle time with no call. */
class FakeNode {
  session = false;
  decided: 'fresh' | 'shared' | null = null;
  runs = 0;
  private outcome: Verdict = 'shared';
  private readonly outcomes: readonly Verdict[];
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(outcomes: readonly Verdict[]) {
    this.outcomes = outcomes;
  }

  /** A warm call: starts the session when none runs, and answers the decided mode, or null while the check runs. */
  warm(): 'fresh' | 'shared' | null {
    if (!this.session) this.startSession();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.endSession(), IDLE_MS);
    return this.decided;
  }

  private startSession(): void {
    this.session = true;
    this.outcome = this.outcomes[this.runs] ?? 'shared';
    this.runs += 1;
    this.decided = null;
    this.checkTimer = setTimeout(() => {
      this.decided = this.outcome === 'failed' ? 'fresh' : 'shared';
    }, CHECK_MS);
  }

  private endSession(): void {
    this.session = false;
    clearTimeout(this.checkTimer);
    // The verdict of a failed check is for its session only.
    if (this.decided === 'fresh') this.decided = null;
  }
}

function setup() {
  const node = new FakeNode(['failed', 'shared']);
  const tracker = createRenderModeTracker('auto');
  const warnings: string[] = [];
  const log: Logger = {
    info: () => undefined,
    warn: (message) => {
      warnings.push(message);
    },
    error: () => undefined,
  };
  /** The node client's warm answer, as run.ts records it: a mode, or no mode while the node has not decided. */
  const answer = async (): Promise<void> => {
    const mode = node.warm();
    if (mode === null) tracker.undecided();
    else tracker.record(mode);
  };
  const modePoll = createModePoll({
    ask: () => answer(),
    current: () => tracker.current(),
    active: () => node.session,
    log,
    intervalMs: 2_000,
  });
  const warmUp = createWarmUp({
    warm: async () => {
      await answer();
      modePoll.start();
    },
    now: () => Date.now(),
    idleMs: IDLE_MS,
    due: () => tracker.undecided(),
    log,
  });
  return { node, tracker, warmUp, warnings };
}

describe('the status across a failed check, the session end and a reopened preview', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('a failed check reports fresh; after the session ends, a reopened preview warms again and the status follows the new verdict', async () => {
    const { node, tracker, warmUp, warnings } = setup();

    // The first preview: the check runs, the warm answer has no mode, and the poll follows the verdict.
    await warmUp();
    expect(tracker.current()).toBe('auto (checking)');
    await advance(6_000);
    expect(node.decided).toBe('fresh');
    expect(tracker.current()).toBe('fresh');

    // The node's session ends after its idle time with no call; the polls touched it last at 6 s.
    await advance(IDLE_MS);
    expect(node.session).toBe(false);
    expect(node.decided).toBeNull();

    // The preview reopens. The warm-up window has passed, so the warm-up is due: the status clears, and the new check
    // answers no mode yet.
    await warmUp();
    expect(node.runs).toBe(2);
    expect(tracker.current()).toBe('auto (checking)');

    // The poll restarts through the normal path and follows the new verdict.
    await advance(6_000);
    expect(tracker.current()).toBe('shared');
    expect(warnings).toEqual([]);
  });
});
