// The button that puts a changed field or list back to its saved value: which one shows, and how long its Redo lasts.
// Saved values are found by position, so a field has its own button only while the places still match: once the items of a
// list were moved, added or removed, a field inside would be given another item's text. The list then has the one button.

import { effect, type ReadonlySignal, signal } from '@preact/signals';
import { sameValue } from './draft-store.ts';

interface ListPlaces {
  /** The list in the draft, and as it was saved. */
  readonly current: unknown;
  readonly saved: unknown;
  /** The key of each row now, and the keys as they stood when the rows were last at the saved places. */
  readonly keys: readonly number[];
  readonly placed: readonly number[];
  /** The block type of a row, for a list of blocks. */
  readonly typeOf?: ((row: unknown) => unknown) | undefined;
}

/** Whether a changed list no longer holds its saved items at their saved places. */
function isRearranged(list: ListPlaces): boolean {
  const { current, saved, keys, placed, typeOf } = list;
  if (!Array.isArray(current) || !Array.isArray(saved)) return true;
  if (current.length !== saved.length) return true;
  // As many keys as rows, so both lists of keys are as long.
  if (keys.some((key, i) => key !== placed[i])) return true;
  // With no row keys to go by, as after a reload, the values say it.
  return current.some(
    (row: unknown, i) =>
      !sameValue(row, saved[i]) &&
      (typeOf?.(row) !== typeOf?.(saved[i]) ||
        saved.some((other: unknown) => sameValue(row, other))),
  );
}

/** The row keys a list needs for the check (see `RowKeys`). */
interface KeySource {
  keysOf(rows: readonly unknown[]): readonly number[];
  recordedFor(rows: readonly unknown[]): readonly number[] | undefined;
}

/** Follows one list, keeping the row keys that stand at the saved places. Call it with each new value of the list. */
export function createPlaceCheck(
  rows: KeySource,
): (
  current: unknown,
  saved: unknown,
  changed: boolean,
  typeOf?: (row: unknown) => unknown,
) => boolean {
  let last:
    | { readonly saved: unknown; readonly keys: readonly number[] }
    | undefined;
  return (current, saved, changed, typeOf) => {
    const keys = Array.isArray(current) ? rows.keysOf(current) : [];
    if (!changed) {
      last = { saved, keys };
      return false;
    }
    if (last === undefined || last.saved !== saved)
      last = {
        saved,
        // The keys the saved array had as a draft, when it was one: a save makes the draft it sent the saved value.
        keys: rows.recordedFor(saved as readonly unknown[]) ?? keys,
      };
    return isRearranged({
      current,
      saved,
      keys,
      placed: last.keys,
      typeOf,
    });
  };
}

export type UndoButtonKind = 'undo' | 'redo' | 'none';

export interface UndoButtonState {
  /** A list above is rearranged. */
  readonly covered: boolean;
  /** A Redo is offered for this field or list. */
  readonly redo: boolean;
  /** The value differs from the saved one. */
  readonly changed: boolean;
  /** The document has been saved, so there is something to go back to. */
  readonly stored: boolean;
  /** For a list, whether it is rearranged; a field leaves it out. */
  readonly rearranged?: boolean | undefined;
}

export function undoButtonOf(state: UndoButtonState): UndoButtonKind {
  if (state.covered) return 'none';
  if (state.redo) return 'redo';
  return state.stored && state.changed && state.rearranged !== false
    ? 'undo'
    : 'none';
}

/** How long a Redo stays once nothing holds it. */
export const REDO_MS = 5000;

export interface RedoOffer {
  /** The field or list the offer belongs to: an identity that stays while its rows move. */
  readonly owner: object;
  /** The open of the document the undo was made in. */
  readonly generation: number;
  /** The value the undo replaced. */
  readonly replaced: unknown;
  /** The focus was on the button when it was pressed. */
  readonly focused: boolean;
}

/** The one Redo a form offers at a time. */
export interface RedoSlot {
  readonly offered: ReadonlySignal<RedoOffer | undefined>;
  /** Offers a Redo in place of any other. It ends when one of `watched` changes, or once its time has passed and nothing
   *  holds it. */
  offer(offer: RedoOffer, watched: readonly ReadonlySignal<unknown>[]): void;
  /** The pointer or the focus left the Redo button. */
  release(owner: object): void;
  /** Ends the offer of `owner`, or any offer. */
  end(owner?: object): void;
}

/** `held` says whether the pointer or the focus is on the Redo button now. */
export function createRedoSlot(held: () => boolean): RedoSlot {
  const offered = signal<RedoOffer | undefined>(undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  let expired = false;
  function end(owner?: object): void {
    if (owner !== undefined && offered.peek()?.owner !== owner) return;
    clearTimeout(timer);
    stop?.();
    stop = undefined;
    offered.value = undefined;
  }
  return {
    offered,
    offer(next, watched) {
      end();
      expired = false;
      offered.value = next;
      const written = watched.map((value) => value.peek());
      stop = effect(() => {
        const now = watched.map((value) => value.value);
        // The first run finds the values as they were written, so it never ends the offer.
        if (now.some((value, i) => !Object.is(value, written[i]))) end();
      });
      timer = setTimeout(() => {
        expired = true;
        if (!held()) end(next.owner);
      }, REDO_MS);
    },
    release(owner) {
      if (expired && !held()) end(owner);
    },
    end,
  };
}
