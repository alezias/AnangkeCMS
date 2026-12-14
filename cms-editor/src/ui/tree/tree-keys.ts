// The keyboard of the tree view (W3C APG tree view pattern): a pure reducer over the visible rows, and the typeahead match.
// The reducer keeps no state. The view holds the focus and the expansion, and the typeahead buffer with its timeout.
// Selection is a separate id from focus.
import type { TreeNode } from './tree-nodes.ts';

export interface TreeKeyState {
  readonly focusedId: string | undefined;
  readonly expanded: ReadonlySet<string>;
  readonly selectedId: string | undefined;
}

const TREE_KEYS: ReadonlySet<string> = new Set([
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'Enter',
  ' ',
  '*',
]);

/** The keys the reducer acts on (`KeyboardEvent.key` values). */
export function isTreeKey(key: string): boolean {
  return TREE_KEYS.has(key);
}

/** A printable character for typeahead. Space selects and `*` expands siblings, so neither is one. */
export function isTypeaheadKey(key: string): boolean {
  return key.length === 1 && key !== ' ' && key !== '*';
}

/** The row with focus. A focus that is not visible, or none, falls back to the first row. */
export function activeNode(
  state: TreeKeyState,
  nodes: readonly TreeNode[],
): TreeNode | undefined {
  return nodes.find((node) => node.id === state.focusedId) ?? nodes[0];
}

export function focusNode(state: TreeKeyState, id: string): TreeKeyState {
  return { ...state, focusedId: id };
}

function withId(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return new Set(set).add(id);
}

function withoutId(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

/**
 * The next state after a key, over the visible rows in document order. A key the tree does not act on, or a tree with no
 * rows, gives back `state`. Printable characters are typeahead: the view calls `typeahead` for them.
 */
export function reduceTreeKey(
  state: TreeKeyState,
  key: string,
  nodes: readonly TreeNode[],
): TreeKeyState {
  const current = activeNode(state, nodes);
  if (current === undefined || !isTreeKey(key)) return state;
  const index = nodes.indexOf(current);
  switch (key) {
    case 'ArrowDown':
      return focusNode(state, (nodes[index + 1] ?? current).id);
    case 'ArrowUp':
      return focusNode(state, (nodes[index - 1] ?? current).id);
    case 'Home':
      return focusNode(state, (nodes[0] ?? current).id);
    case 'End':
      return focusNode(state, (nodes[nodes.length - 1] ?? current).id);
    case 'ArrowRight': {
      if (!current.hasChildren) return state;
      if (!state.expanded.has(current.id)) {
        return {
          ...focusNode(state, current.id),
          expanded: withId(state.expanded, current.id),
        };
      }
      // An open parent's first child is the row after it.
      const first = nodes[index + 1];
      return first?.parentId === current.id
        ? focusNode(state, first.id)
        : state;
    }
    case 'ArrowLeft': {
      if (current.hasChildren && state.expanded.has(current.id)) {
        return {
          ...focusNode(state, current.id),
          expanded: withoutId(state.expanded, current.id),
        };
      }
      // A root has no parent row: the key does nothing.
      const parent = nodes.find((node) => node.id === current.parentId);
      return focusNode(state, (parent ?? current).id);
    }
    case '*': {
      const opening = nodes.filter(
        (node) =>
          node.parentId === current.parentId &&
          node.hasChildren &&
          !state.expanded.has(node.id),
      );
      if (opening.length === 0) return focusNode(state, current.id);
      return {
        ...focusNode(state, current.id),
        expanded: new Set([
          ...state.expanded,
          ...opening.map((node) => node.id),
        ]),
      };
    }
    default: {
      // Enter or Space (the guard above admits no other key here): select the row. A parent also opens or closes, as
      // the APG allows for Enter.
      let expanded = state.expanded;
      if (current.hasChildren) {
        expanded = state.expanded.has(current.id)
          ? withoutId(state.expanded, current.id)
          : withId(state.expanded, current.id);
      }
      return {
        focusedId: current.id,
        expanded,
        selectedId: current.id,
      };
    }
  }
}

/** Case- and accent-insensitive form of a label or a typed text: 'Ábaco' and 'abaco' are the same. */
function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The id of the row that typed text moves focus to, or undefined. The text must match the start of a label. A text of one
 * character repeated ("a", "aa", "aaa") moves on from the focused row to the next row that starts with that character, and
 * wraps round; any other text may match the focused row itself.
 */
export function typeahead(
  nodes: readonly TreeNode[],
  focusedId: string | undefined,
  buffer: string,
): string | undefined {
  const wanted = foldText(buffer);
  if (wanted === '') return undefined;
  const letters = [...wanted];
  const first = letters[0] ?? '';
  const repeated = letters.every((letter) => letter === first);
  const probe = repeated ? first : wanted;
  const found = nodes.findIndex((node) => node.id === focusedId);
  const base = Math.max(found, 0);
  const start = repeated && found >= 0 ? base + 1 : base;
  for (let step = 0; step < nodes.length; step += 1) {
    const node = nodes[(start + step) % nodes.length];
    if (node !== undefined && foldText(node.label).startsWith(probe)) {
      return node.id;
    }
  }
  return undefined;
}
