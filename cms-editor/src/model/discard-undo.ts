// The undo of a discard: after "Discard changes" the dropped draft is offered back for a few seconds, and then forgotten. The
// offer is a signal, so the live line under Save shows an Undo while it holds a draft. An edit of the same document ends the
// offer, and a later discard replaces it, so an undo never overwrites newer work.

import {
  effect,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals';
import type { DiscardedDraft, DraftStore } from './draft-store.ts';

/** How long a discard can be undone. */
export const UNDO_WINDOW_MS = 5000;

export interface DiscardUndo {
  /** The discard that can be undone now, or undefined. */
  readonly offered: ReadonlySignal<DiscardedDraft | undefined>;
  /** Offers a discard for the window. A discard offered before it is no longer offered. */
  offer(discarded: DiscardedDraft): void;
  /** Puts the offered draft back and ends the offer. False when nothing is offered, or the document was edited since. */
  undo(): boolean;
  /** Ends the offer when it is for this document (it was deleted: there is nothing to put back). */
  forget(documentKey: string): void;
  /** Holds the window while the offer is not on screen: a higher notice of the save bar hides it. The time left is kept. */
  pause(): void;
  /** Runs the window again from the time it had left, once the offer is on screen again. */
  resume(): void;
  /** Ends the offer and stops watching the drafts. */
  dispose(): void;
}

export interface DiscardUndoDeps {
  readonly store: Pick<DraftStore, 'reinstate' | 'dirtyKeysChanged'>;
  /** Called with the key after a draft was put back: the draft is stored again, sent to the preview, and its form is drawn. */
  readonly reinstated: (documentKey: string) => void;
  /** Runs `run` after `ms` and returns a function that cancels it. The default is `setTimeout`. */
  readonly schedule?: (run: () => void, ms: number) => () => void;
  /** The current time in milliseconds, to measure how much of the window a pause used. The default is `Date.now`. */
  readonly now?: () => number;
}

/** The real timer: `setTimeout`, cancelled with `clearTimeout`. */
function scheduleTimeout(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
}

export function createDiscardUndo(deps: DiscardUndoDeps): DiscardUndo {
  const schedule = deps.schedule ?? scheduleTimeout;
  const now = deps.now ?? Date.now;
  const offered: Signal<DiscardedDraft | undefined> = signal(undefined);
  let cancel: (() => void) | undefined;
  // The time the window has left, and when its running part began. A paused window keeps what it had left.
  let left = UNDO_WINDOW_MS;
  let since = 0;
  let paused = false;
  function run(): void {
    since = now();
    cancel = schedule(end, left);
  }
  function end(): void {
    cancel?.();
    cancel = undefined;
    offered.value = undefined;
    left = UNDO_WINDOW_MS;
    paused = false;
  }
  // A document edited again after its discard has newer work than the offered draft: the offer ends.
  const stopWatching = effect(() => {
    const keys = deps.store.dirtyKeysChanged().value;
    const current = offered.peek();
    if (current !== undefined && keys.includes(current.documentKey)) end();
  });
  return {
    offered,
    offer(discarded) {
      end();
      offered.value = discarded;
      run();
    },
    pause() {
      if (offered.peek() === undefined || paused) return;
      paused = true;
      left -= now() - since;
      cancel?.();
      cancel = undefined;
    },
    resume() {
      if (offered.peek() === undefined || !paused) return;
      paused = false;
      run();
    },
    undo() {
      const current = offered.peek();
      if (current === undefined) return false;
      end();
      if (!deps.store.reinstate(current)) return false;
      deps.reinstated(current.documentKey);
      return true;
    },
    forget(documentKey) {
      if (offered.peek()?.documentKey === documentKey) end();
    },
    dispose() {
      end();
      stopWatching();
    },
  };
}
