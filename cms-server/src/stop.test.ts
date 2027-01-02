import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStop, STOP_LIMIT_MS, type StopStep } from './stop.ts';

function fakeLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** A promise that the test settles. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('createStop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps 8 s, below the 10 s that Docker waits', () => {
    expect(STOP_LIMIT_MS).toBe(8_000);
  });

  it('runs each step after the one before it has ended, once', async () => {
    const first = gate();
    const ran: string[] = [];
    const begin = vi.fn((): StopStep[] => [
      {
        name: 'first',
        run: () => {
          ran.push('first');
          return first.promise;
        },
      },
      { name: 'second', run: () => ran.push('second') },
    ]);
    const abandon = vi.fn();
    const log = fakeLog();
    const stop = createStop({ begin, running: () => [], abandon, log });
    expect(begin).not.toHaveBeenCalled();
    const stopped = stop();
    expect(stop()).toBe(stopped);
    expect(ran).toEqual(['first']);
    first.open();
    await stopped;
    expect(ran).toEqual(['first', 'second']);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(abandon).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('leaves no timer behind when it ends in time', async () => {
    vi.useFakeTimers();
    const stop = createStop({
      begin: () => [],
      running: () => [],
      abandon: vi.fn(),
      log: fakeLog(),
    });
    await stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says what it waited for when the limit passes, and starts no later step', async () => {
    vi.useFakeTimers();
    const never = gate();
    const later = vi.fn();
    const abandon = vi.fn();
    const log = fakeLog();
    const stop = createStop({
      begin: () => [
        { name: 'requests', run: () => never.promise },
        { name: 'later', run: later },
      ],
      running: () => ['POST /api/publish id-1'],
      abandon,
      log,
    });
    const failed = expect(stop()).rejects.toThrow(
      new Error('The stop passed its limit of 8000 ms'),
    );
    await vi.advanceTimersByTimeAsync(STOP_LIMIT_MS - 1);
    expect(log.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    expect(log.error.mock.calls).toEqual([
      [
        'The stop passed its limit, so the server exits now',
        {
          limitMs: 8_000,
          waitingFor: 'requests',
          requests: ['POST /api/publish id-1'],
        },
      ],
    ]);
    expect(abandon).toHaveBeenCalledTimes(1);
    // The handler ends after all: nothing that follows may run on a server that gave up.
    never.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(later).not.toHaveBeenCalled();
  });

  it('rejects with the failure of a step, and logs which step it was', async () => {
    const log = fakeLog();
    const stop = createStop({
      begin: () => [
        {
          name: 'the preview node',
          run: () => Promise.reject(new Error('node did not stop')),
        },
      ],
      running: () => [],
      abandon: vi.fn(),
      log,
    });
    await expect(stop()).rejects.toThrow(new Error('node did not stop'));
    expect(log.error.mock.calls).toEqual([
      ['A step of the stop failed', { step: 'the preview node' }],
    ]);
  });
});
