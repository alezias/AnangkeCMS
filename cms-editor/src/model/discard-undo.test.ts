import { describe, expect, it, vi } from 'vitest';
import { createDiscardUndo, UNDO_WINDOW_MS } from './discard-undo.ts';
import { createDraftStore } from './draft-store.ts';

/** A clock the test moves by hand: `schedule` records the timers, `advance` runs those that are due. */
function clock() {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  return {
    schedule(run: () => void, ms: number) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
    },
    pending: () => timers.size,
  };
}

function rig() {
  const store = createDraftStore();
  store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
  store.set('blog/a', ['title'], 'B');
  const time = clock();
  const reinstated = vi.fn();
  const undo = createDiscardUndo({
    store,
    reinstated,
    schedule: time.schedule,
  });
  return { store, time, reinstated, undo };
}

describe('the undo of a discard', () => {
  it('offers nothing before a discard', () => {
    const { undo } = rig();
    expect(undo.offered.value).toBeUndefined();
    expect(undo.undo()).toBe(false);
  });

  it('offers the discarded draft, and puts back the same draft on undo', () => {
    const { store, undo, reinstated } = rig();
    const dropped = store.entry('blog/a')?.peek().value;
    const discarded = store.discard('blog/a');
    undo.offer(discarded);
    expect(undo.offered.value).toBe(discarded);
    expect(undo.undo()).toBe(true);
    expect(store.entry('blog/a')?.peek().value).toBe(dropped);
    expect(store.dirtyKeys()).toStrictEqual(['blog/a']);
    expect(reinstated).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(undo.offered.value).toBeUndefined();
  });

  it('can be undone once only', () => {
    const { store, undo, reinstated } = rig();
    undo.offer(store.discard('blog/a'));
    expect(undo.undo()).toBe(true);
    expect(undo.undo()).toBe(false);
    expect(reinstated).toHaveBeenCalledTimes(1);
  });

  it('can be undone at 4999 ms and not at 5000 ms', () => {
    const early = rig();
    early.undo.offer(early.store.discard('blog/a'));
    early.time.advance(UNDO_WINDOW_MS - 1);
    expect(early.undo.offered.value).toBeDefined();
    expect(early.undo.undo()).toBe(true);
    const late = rig();
    late.undo.offer(late.store.discard('blog/a'));
    late.time.advance(UNDO_WINDOW_MS);
    expect(late.undo.offered.value).toBeUndefined();
    expect(late.undo.undo()).toBe(false);
    expect(late.store.dirtyKeys()).toStrictEqual([]);
    expect(late.reinstated).not.toHaveBeenCalled();
  });

  it('is five seconds', () => {
    expect(UNDO_WINDOW_MS).toBe(5000);
  });

  it('keeps nothing waiting after the window, or after an undo', () => {
    const { store, undo, time } = rig();
    undo.offer(store.discard('blog/a'));
    expect(time.pending()).toBe(1);
    undo.undo();
    expect(time.pending()).toBe(0);
  });

  it('ends the offer when the document is edited again, and gives nothing back', () => {
    const { store, undo, reinstated } = rig();
    undo.offer(store.discard('blog/a'));
    store.set('blog/a', ['title'], 'C');
    expect(undo.offered.value).toBeUndefined();
    expect(undo.undo()).toBe(false);
    expect(store.entry('blog/a')?.peek().value).toStrictEqual({ title: 'C' });
    expect(reinstated).not.toHaveBeenCalled();
  });

  it('keeps the offer when another document is edited', () => {
    const { store, undo } = rig();
    store.open('blog/b', { revision: 'r1', value: { title: 'X' } });
    undo.offer(store.discard('blog/a'));
    store.set('blog/b', ['title'], 'Y');
    expect(undo.offered.value).toBeDefined();
  });

  it('replaces an earlier offer with the newest discard, and restarts the window', () => {
    const { store, undo, time } = rig();
    store.open('blog/b', { revision: 'r1', value: { title: 'X' } });
    store.set('blog/b', ['title'], 'Y');
    undo.offer(store.discard('blog/a'));
    time.advance(3000);
    const second = store.discard('blog/b');
    undo.offer(second);
    expect(undo.offered.value).toBe(second);
    time.advance(3000);
    expect(undo.offered.value).toBe(second);
    time.advance(2000);
    expect(undo.offered.value).toBeUndefined();
  });

  it('ends the offer on dispose, and stops watching the drafts', () => {
    const { store, undo, time } = rig();
    undo.offer(store.discard('blog/a'));
    undo.dispose();
    expect(undo.offered.value).toBeUndefined();
    expect(time.pending()).toBe(0);
  });

  it('uses the real timer by default', () => {
    vi.useFakeTimers();
    try {
      const store = createDraftStore();
      store.open('a', { revision: 'r1', value: 1 });
      store.set('a', [], 2);
      const undo = createDiscardUndo({ store, reinstated: vi.fn() });
      undo.offer(store.discard('a'));
      vi.advanceTimersByTime(UNDO_WINDOW_MS - 1);
      expect(undo.offered.value).toBeDefined();
      vi.advanceTimersByTime(1);
      expect(undo.offered.value).toBeUndefined();
      undo.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends the offer for a document that is forgotten, and keeps the offer for another', () => {
    const { store, undo, time } = rig();
    store.open('blog/b', { revision: 'r1', value: { title: 'X' } });
    undo.offer(store.discard('blog/a'));
    undo.forget('blog/b');
    expect(undo.offered.value).toBeDefined();
    undo.forget('blog/a');
    expect(undo.offered.value).toBeUndefined();
    expect(time.pending()).toBe(0);
  });
});
