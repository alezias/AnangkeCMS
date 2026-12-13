// The open or closed state of the containers of the open document (groups, and later lists and blocks), in one map keyed by
// the field's segment path: the arrays the 422 paths use. A key may hold dots, so a path is never read back from dotted text;
// the map key is the JSON of the segments. One state is made for each document the form shows, so a collapse survives a
// re-render and a new document starts open (PHASE-3-TREES-DESIGN 3, WORKPLAN 3.11a).

import { type ReadonlySignal, type Signal, signal } from '@preact/signals';
import type { FieldSegment } from 'cms-contract';

/** What a container is now. A new object for each write, even of the same value, so a widget can tell a request to open from
 *  the state it is in: a group the user closed with the browser's own control is opened again by a new 422 (3.4e). */
interface Expansion {
  readonly open: boolean;
}

/** A path as the key of the map: JSON, so a segment with a dot, a bracket or a comma cannot run into another. */
export function pathKeyOf(path: readonly FieldSegment[]): string {
  return JSON.stringify(path);
}

/** The containers above a path, outermost first: `['a', 0, 'b']` has `['a']` and `['a', 0]`. The path itself is not one. */
export function ancestorsOf(
  path: readonly FieldSegment[],
): readonly (readonly FieldSegment[])[] {
  return path.slice(0, -1).map((_, index) => path.slice(0, index + 1));
}

export interface ExpandState {
  /** The state of the container at a path (open until something closes it). Reading `.value` in a render subscribes to it. */
  entryOf(path: readonly FieldSegment[]): ReadonlySignal<Expansion>;
  /** Sets the container at a path, and only it. */
  set(path: readonly FieldSegment[], open: boolean): void;
  /** Opens the container at a path and every container above it. */
  open(path: readonly FieldSegment[]): void;
  /** Opens every container above a path, and asks the form to scroll to the field and focus its first control. */
  reveal(path: readonly FieldSegment[]): void;
  /** The path `reveal` asked for, until the form has answered. */
  readonly request: ReadonlySignal<readonly FieldSegment[] | undefined>;
  /** The form answers a request: it is cleared only if no newer one has come. */
  answered(path: readonly FieldSegment[]): void;
  /** Forgets every state and request: the next document starts with every container open. */
  reset(): void;
}

/** A new state: every container is open. */
export function createExpandState(): ExpandState {
  const entries = new Map<string, Signal<Expansion>>();
  const request = signal<readonly FieldSegment[] | undefined>(undefined);
  const entryOf = (path: readonly FieldSegment[]): Signal<Expansion> => {
    const key = pathKeyOf(path);
    let entry = entries.get(key);
    if (entry === undefined) {
      entry = signal<Expansion>({ open: true });
      entries.set(key, entry);
    }
    return entry;
  };
  const set = (path: readonly FieldSegment[], open: boolean): void => {
    entryOf(path).value = { open };
  };
  const open = (path: readonly FieldSegment[]): void => {
    for (const ancestor of ancestorsOf(path)) set(ancestor, true);
    set(path, true);
  };
  return {
    entryOf,
    set,
    open,
    reveal(path) {
      open(path);
      request.value = path;
    },
    request,
    answered(path) {
      if (request.peek() === path) request.value = undefined;
    },
    reset() {
      entries.clear();
      request.value = undefined;
    },
  };
}
