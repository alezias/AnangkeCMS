// Holds the Undo window while the save bar hides the Undo for a higher notice (a conflict, an error): the offer waits, and
// the time it had left runs again once the Undo shows. It renders nothing; it only starts and stops the window.
import { useEffect } from 'preact/hooks';
import type { DiscardUndo } from '../model/discard-undo.ts';
import type { DiscardedDraft } from '../model/draft-store.ts';

export interface UndoHoldProps {
  readonly undo: DiscardUndo;
  /** The discard the Undo would put back, or undefined when there is none. */
  readonly offered: DiscardedDraft | undefined;
  /** Whether the Undo is on screen. */
  readonly shown: boolean;
}

export function UndoHold({ undo, offered, shown }: UndoHoldProps) {
  useEffect(() => {
    if (offered === undefined) return;
    if (shown) undo.resume();
    else undo.pause();
  }, [undo, offered, shown]);
  return null;
}
