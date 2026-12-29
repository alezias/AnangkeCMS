// The open or closed state of the containers of the open document (groups, and later lists and blocks), in one map keyed by
// the field's segment path: the arrays the 422 paths use. A key may hold dots, so a path is never read back from dotted text;
// the map key is the JSON of the segments. One state is made for each document the form shows, so a collapse survives a
// re-render and a new document starts open.

import { type ReadonlySignal, type Signal, signal } from '@preact/signals';
import type { FieldSegment } from 'cms-contract';
import type { Origin } from './landing.ts';

/** What a container is now. A new object for each write, even of the same value, so a widget can tell a request to open from
 *  the state it is in: a group the user closed with the browser's own control is opened again by a new 422. */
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

/** What `reveal` asks the form for: a field by its draft-value segment path, or the Markdown body's own control; and the side the
 *  user acted on, which the form does not make move the page for. */
export type RevealRequest =
  | {
      readonly kind: 'field';
      readonly path: readonly FieldSegment[];
      readonly origin: Origin;
      /** The part itself is asked for, at its heading row, and no field in it. The empty path is the document. */
      readonly part?: true;
      /** Nothing in the part was aimed at: a row of a list is shown closed. */
      readonly shut?: true;
    }
  | { readonly kind: 'body'; readonly origin: Origin };

/** The index of the row of `list` that a path is in, or undefined when the path is not inside a row of that list. */
function rowOf(
  path: readonly FieldSegment[],
  list: readonly FieldSegment[],
): number | undefined {
  const row = path[list.length];
  return typeof row === 'number' &&
    list.every((segment, i) => path[i] === segment)
    ? row
    : undefined;
}

/** The paths a path inside a row moves to when the list is edited: `from[i]` is where the row now at index `i` was before
 *  (-1: a new row). A path in a row that is gone has none. Pure. */
function movedPathOf(
  path: readonly FieldSegment[],
  list: readonly FieldSegment[],
  from: readonly number[],
): readonly (readonly FieldSegment[])[] {
  const row = rowOf(path, list);
  if (row === undefined) return [path];
  return from.flatMap((before, index) =>
    before === row ? [[...list, index, ...path.slice(list.length + 1)]] : [],
  );
}

export interface ExpandState {
  /** The state of the container at a path. It is open until something closes it, unless the first reader says it starts closed
   *  (a list row does). Only the first reader decides: a state that exists is not changed by a later read. Reading `.value` in
   *  a render subscribes to it. */
  entryOf(
    path: readonly FieldSegment[],
    startsOpen?: boolean,
  ): ReadonlySignal<Expansion>;
  /** Sets the container at a path, and only it. */
  set(path: readonly FieldSegment[], open: boolean): void;
  /** Opens the container at a path and every container above it. */
  open(path: readonly FieldSegment[]): void;
  /** Opens every container above a path, and asks the form to bring the field into its band and focus its first control.
   *  Asked from the page, it first closes the other rows of each list on the way, so the form shows one item of each. */
  reveal(path: readonly FieldSegment[], origin: Origin): void;
  /** The same for a part, which is opened too: the form brings its heading row into the band and focuses that. With `shut`,
   *  a part that is a row of a list stays closed, and is the tinted one. */
  revealPart(
    path: readonly FieldSegment[],
    origin: Origin,
    shut?: boolean,
  ): void;
  /** The row that is tinted, until something else is chosen. */
  readonly tinted: ReadonlySignal<readonly FieldSegment[] | undefined>;
  untint(): void;
  /** Asks the form to bring the Markdown body into its band and focus it. */
  revealBody(origin: Origin): void;
  /** What `reveal` asked for, until the form has answered. */
  readonly request: ReadonlySignal<RevealRequest | undefined>;
  /** The form answers a request: it is cleared only if no newer one has come. */
  answered(request: RevealRequest): void;
  /** A list was edited: the state of each row follows the row to its new index, and the state of a removed row is dropped, so
   *  no row takes the state of another. `from[i]` is the index the row now at `i` had before (-1: a new row). */
  moveRows(list: readonly FieldSegment[], from: readonly number[]): void;
  /** Forgets every state and request: the next document starts again from the start state of each container. */
  reset(): void;
}

/** A new state: every container is open, except the rows of a list, which start closed when their list reads them. */
export function createExpandState(): ExpandState {
  const entries = new Map<
    string,
    {
      readonly path: readonly FieldSegment[];
      readonly entry: Signal<Expansion>;
    }
  >();
  const request = signal<RevealRequest | undefined>(undefined);
  const tinted = signal<readonly FieldSegment[] | undefined>(undefined);
  const entryOf = (
    path: readonly FieldSegment[],
    startsOpen = true,
  ): Signal<Expansion> => {
    const key = pathKeyOf(path);
    let held = entries.get(key);
    if (held === undefined) {
      held = { path, entry: signal<Expansion>({ open: startsOpen }) };
      entries.set(key, held);
    }
    return held.entry;
  };
  const set = (path: readonly FieldSegment[], open: boolean): void => {
    entryOf(path).value = { open };
  };
  const open = (path: readonly FieldSegment[]): void => {
    for (const ancestor of ancestorsOf(path)) set(ancestor, true);
    set(path, true);
  };
  /** Closes every other row of each list that holds a row on the way to `path`. */
  const closeOthers = (path: readonly FieldSegment[]): void => {
    path.forEach((segment, depth) => {
      if (typeof segment !== 'number') return;
      const list = path.slice(0, depth);
      for (const held of entries.values()) {
        const row = rowOf(held.path, list);
        if (
          held.path.length === depth + 1 &&
          row !== undefined &&
          row !== segment &&
          held.entry.peek().open
        )
          held.entry.value = { open: false };
      }
    });
  };
  /** Leaves the containers as a request for `path` wants them. */
  const arrange = (path: readonly FieldSegment[], origin: Origin): void => {
    tinted.value = undefined;
    if (origin === 'page') closeOthers(path);
    open(path);
  };
  return {
    entryOf,
    set,
    open,
    reveal(path, origin) {
      arrange(path, origin);
      request.value = { kind: 'field', path, origin };
    },
    revealPart(path, origin, shut) {
      arrange(path, origin);
      const part = { kind: 'field', path, origin, part: true } as const;
      if (shut !== true) {
        request.value = part;
        return;
      }
      if (typeof path.at(-1) === 'number') {
        set(path, false);
        tinted.value = path;
      }
      request.value = { ...part, shut };
    },
    revealBody(origin) {
      tinted.value = undefined;
      request.value = { kind: 'body', origin };
    },
    tinted,
    untint() {
      tinted.value = undefined;
    },
    request,
    answered(answered) {
      if (request.peek() === answered) request.value = undefined;
    },
    moveRows(list, from) {
      const held = tinted.peek();
      // The tint goes with its row, and with a row that is removed.
      if (held !== undefined && rowOf(held, list) !== undefined)
        tinted.value = movedPathOf(held, list, from)[0];
      const inRows = [...entries.values()].filter(
        ({ path }) => rowOf(path, list) !== undefined,
      );
      // Rows that kept their places (an edit of a row) have nothing to move.
      if (
        inRows.every(
          ({ path }) => from[rowOf(path, list) ?? -1] === rowOf(path, list),
        )
      )
        return;
      const moved = inRows.flatMap(({ path, entry }) =>
        movedPathOf(path, list, from).map((to) => ({
          to,
          open: entry.peek().open,
        })),
      );
      for (const { path } of inRows) entries.delete(pathKeyOf(path));
      for (const { to, open: isOpen } of moved) set(to, isOpen);
    },
    reset() {
      entries.clear();
      request.value = undefined;
      tinted.value = undefined;
    },
  };
}
