import type { StatusAnswerBody } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import {
  createPreviewWait,
  PREVIEW_LOOK_MS,
  PREVIEW_WAIT_MS,
  READY_RESENDS,
  STALE_STATUS_MS,
} from './preview-wait.ts';

type Node = NonNullable<StatusAnswerBody['node']>['state'];
type Build = NonNullable<StatusAnswerBody['build']>['state'];

function body(node: Node, build: Build = 'idle', error: string | null = null) {
  return {
    node: { state: node, bundleId: 'b', error },
    build: { state: build, error: null, failedCommit: null },
  } as unknown as StatusAnswerBody;
}

/** A wait on a clock that only its own pauses move. `read` gives the status at each look, a new object per read. */
function rig(read: (time: number) => StatusAnswerBody | undefined) {
  let time = 0;
  const pauses: number[] = [];
  const schedule = (run: () => void, ms: number) => {
    pauses.push(ms);
    time += ms;
    queueMicrotask(run);
  };
  const wait = createPreviewWait({
    status: () => read(time),
    schedule,
    now: () => time,
  });
  return { wait, pauses, time: () => time };
}

describe('createPreviewWait', () => {
  it('pauses once before it says to send again, though the node is ready', async () => {
    const { wait, pauses } = rig(() => body('ready'));
    await expect(wait()).resolves.toBe(true);
    expect(pauses).toStrictEqual([PREVIEW_LOOK_MS]);
  });

  it.each<Node>(['starting', 'restarting', 'stopped'])(
    'waits while the node is %s, even one that names the error that stopped it',
    async (node) => {
      const { wait, time } = rig((now) =>
        body(now < 5000 ? node : 'ready', 'idle', 'exit 1'),
      );
      await expect(wait()).resolves.toBe(true);
      expect(time()).toBe(5000);
    },
  );

  it('waits while the status is not known, or names no node', async () => {
    const { wait, time } = rig((now) => {
      if (now < 2000) return undefined;
      if (now < 4000) return {} as StatusAnswerBody;
      return body('ready');
    });
    await expect(wait()).resolves.toBe(true);
    expect(time()).toBe(4000);
  });

  it.each<[string, Node, Build]>([
    ['a node stopped after a failed build', 'stopped', 'failed'],
    ['a failed node', 'failed', 'idle'],
  ])('ends at once on %s', async (_name, node, build) => {
    const { wait, pauses } = rig(() => body(node, build));
    await expect(wait()).resolves.toBe(false);
    expect(pauses).toStrictEqual([]);
  });

  it('says to send again to a ready node, though a build has failed', async () => {
    const { wait } = rig(() => body('ready', 'failed'));
    await expect(wait()).resolves.toBe(true);
  });

  it.each<Node>(['starting', 'restarting'])(
    'waits while the node is %s, though a build has failed',
    async (node) => {
      const { wait, time } = rig((now) =>
        body(now < 5000 ? node : 'ready', 'failed'),
      );
      await expect(wait()).resolves.toBe(true);
      expect(time()).toBe(5000);
    },
  );

  it('sends again five times to a node that stays ready, then ends at once', async () => {
    const { wait, pauses } = rig(() => body('ready'));
    for (let resend = 1; resend <= READY_RESENDS; resend += 1)
      await expect(wait()).resolves.toBe(true);
    await expect(wait()).resolves.toBe(false);
    expect(READY_RESENDS).toBe(5);
    expect(pauses).toHaveLength(READY_RESENDS);
  });

  it('counts the sends again after a read that says anything but ready', async () => {
    let starting = false;
    const { wait, time } = rig((now) => {
      if (now >= 6000) starting = false;
      return body(starting ? 'starting' : 'ready');
    });
    for (let resend = 1; resend <= 4; resend += 1) await wait();
    starting = true;
    for (let resend = 1; resend <= READY_RESENDS; resend += 1)
      await expect(wait()).resolves.toBe(true);
    await expect(wait()).resolves.toBe(false);
    expect(time()).toBe(10_000);
  });

  it('ends at the limit when the requests to a ready node are slow', async () => {
    let time = 0;
    const wait = createPreviewWait({
      status: () => body('ready'),
      schedule: (run, ms) => {
        time += ms;
        queueMicrotask(run);
      },
      now: () => time,
    });
    let sends = 0;
    while (await wait()) {
      sends += 1;
      time += 20_000;
    }
    expect(sends).toBe(3);
    expect(time).toBe(63_000);
  });

  it('ends at the limit, and not before it', async () => {
    const { wait, time } = rig(() => body('starting'));
    await expect(wait()).resolves.toBe(false);
    expect(time()).toBe(PREVIEW_WAIT_MS);
  });

  it('counts the time between two calls, so a slow request uses up the limit', async () => {
    let time = 0;
    const schedule = vi.fn((run: () => void, ms: number) => {
      time += ms;
      queueMicrotask(run);
    });
    const wait = createPreviewWait({
      status: () => body('ready'),
      schedule,
      now: () => time,
    });
    await expect(wait()).resolves.toBe(true);
    time += PREVIEW_WAIT_MS - PREVIEW_LOOK_MS - 1;
    await expect(wait()).resolves.toBe(false);
    expect(time).toBeGreaterThanOrEqual(PREVIEW_WAIT_MS);
  });

  it('does not count the time a build runs, a first preparation too', async () => {
    const built = 3 * PREVIEW_WAIT_MS;
    const { wait, time } = rig((now) =>
      now < built ? body('stopped', 'building') : body('ready'),
    );
    await expect(wait()).resolves.toBe(true);
    expect(time()).toBe(built);
  });

  it('starts counting when the build ends', async () => {
    const built = 2 * PREVIEW_WAIT_MS;
    const { wait, time } = rig((now) =>
      body('starting', now < built ? 'building' : 'idle'),
    );
    await expect(wait()).resolves.toBe(false);
    // The look that first finds no build counts the pause before it.
    expect(time()).toBe(built + PREVIEW_WAIT_MS - PREVIEW_LOOK_MS);
  });

  it('stops believing a build runs when no newer status is read', async () => {
    const stale = body('stopped', 'building');
    const { wait, time } = rig(() => stale);
    await expect(wait()).resolves.toBe(false);
    expect(time()).toBe(PREVIEW_WAIT_MS + STALE_STATUS_MS - PREVIEW_LOOK_MS);
  });
});
