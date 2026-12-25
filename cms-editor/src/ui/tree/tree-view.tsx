// The tree view (W3C APG tree view pattern): a role=tree list of treeitems, and each open parent owns a role=group. The keys
// go through the reducer in tree-keys.ts, and the roving tabindex follows its focus. Expansion is the caller's when it passes
// `expanded`, and the tree's own otherwise. Selection is always the caller's (`selectedId`, `onSelect`).
import type { ComponentChildren, JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.tsx';
import {
  activeNode,
  focusNode,
  isTreeKey,
  isTypeaheadKey,
  reduceTreeKey,
  type TreeKeyState,
  typeahead,
} from './tree-keys.ts';
import {
  ancestorIds,
  isParent,
  type TreeItem,
  visibleNodes,
} from './tree-nodes.ts';

/** How long a typed text waits for its next character before it starts over (the 500 ms of most listboxes). */
const TYPEAHEAD_MS = 500;

interface TreeViewProps<T extends TreeItem<T>> {
  /** The tree's accessible name. */
  readonly 'aria-label': string;
  readonly items: readonly T[];
  /** What a row shows: the label, or the label with a badge. The row's `title` is always the label. */
  readonly renderLabel?: (item: T) => ComponentChildren;
  /** What a row shows at its end, after the label: outside the part of the label that is cut. Nothing for a row it gives none. */
  readonly renderEnd?: (item: T) => ComponentChildren;
  /** The open parents, when the caller keeps the expansion. */
  readonly expanded?: ReadonlySet<string>;
  /** The open parents at first, when the tree keeps its own expansion. */
  readonly defaultExpanded?: ReadonlySet<string>;
  readonly onExpandedChange?: (expanded: ReadonlySet<string>) => void;
  readonly selectedId?: string | undefined;
  /** Enter, Space and a click select a row. */
  readonly onSelect?: (id: string) => void;
}

const labelText = (item: { readonly label: string }): string => item.label;

export function TreeView<T extends TreeItem<T>>({
  'aria-label': ariaLabel,
  items,
  renderLabel = labelText,
  renderEnd,
  expanded: controlledExpanded,
  defaultExpanded,
  onExpandedChange,
  selectedId,
  onSelect,
}: TreeViewProps<T>) {
  const [ownExpanded, setOwnExpanded] = useState<ReadonlySet<string>>(
    defaultExpanded ?? new Set<string>(),
  );
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);
  // Whether focus is on a row of this tree (set by the rows' focus and blur).
  const [inside, setInside] = useState(false);
  const typed = useRef({ text: '', at: 0 });
  const treeEl = useRef<HTMLDivElement>(null);
  // Read before this render changes the DOM: a row removed while it had focus takes the focus with it.
  const focusWasInside =
    treeEl.current?.contains(document.activeElement) ?? false;

  const expanded = controlledExpanded ?? ownExpanded;
  const nodes = visibleNodes(items, expanded);
  const state: TreeKeyState = { focusedId, expanded, selectedId };
  // The one row that takes Tab (roving tabindex). Focus in the tree: the focused row. Otherwise the selected row, as the
  // APG has focus enter a single-select tree on the selected item; a hidden selection enters at the first row.
  const entryId = nodes.some((node) => node.id === selectedId)
    ? selectedId
    : nodes[0]?.id;
  const tabStop = inside ? activeNode(state, nodes)?.id : entryId;

  function rowElement(id: string): HTMLElement | undefined {
    const rows =
      treeEl.current?.querySelectorAll<HTMLElement>('[data-tree-id]');
    return rows === undefined
      ? undefined
      : Array.from(rows).find((row) => row.dataset.treeId === id);
  }

  /** True when focus moving to `next` leaves the tree (nothing, or an element outside it). */
  function leavesTree(next: EventTarget | null): boolean {
    return !(next instanceof Node) || treeEl.current?.contains(next) !== true;
  }

  // Focus in the tree, whose row has gone with a collapse: the nearest row still shown takes it (or the first row, when the
  // data no longer has the row at all). Focus that was outside the tree stays where it is.
  useLayoutEffect(() => {
    if (!focusWasInside || focusedId === undefined) return;
    if (rowElement(focusedId) !== undefined) return;
    const target =
      ancestorIds(items, focusedId).find((id) =>
        nodes.some((node) => node.id === id),
      ) ?? nodes[0]?.id;
    if (target === undefined) return;
    setFocusedId(target);
    rowElement(target)?.focus();
  });

  /** Applies a new state from the keys or a click: the focus moves, and the expansion is kept or reported. */
  function commit(next: TreeKeyState): void {
    setFocusedId(next.focusedId);
    if (next.expanded !== expanded) {
      if (controlledExpanded === undefined) setOwnExpanded(next.expanded);
      onExpandedChange?.(next.expanded);
    }
    if (next.focusedId !== undefined) rowElement(next.focusedId)?.focus();
  }

  /**
   * A key in the tree. A tree key or a typed letter stops here, whether or not it found a row: an ancestor listener must
   * not act on it again (nor add it to the typeahead buffer a second time).
   */
  function onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Keys of an IME composition (keyCode 229 in older browsers) are not navigation: an Enter that confirms a word is not a select.
    if (event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (isTypeaheadKey(key)) {
      event.stopPropagation();
      const now = Date.now();
      const text =
        (now - typed.current.at <= TYPEAHEAD_MS ? typed.current.text : '') +
        key;
      typed.current = { text, at: now };
      const id = typeahead(nodes, focusedId, text);
      if (id === undefined) return;
      event.preventDefault();
      commit(focusNode(state, id));
      return;
    }
    if (!isTreeKey(key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = reduceTreeKey(state, key, nodes);
    commit(next);
    if ((key === 'Enter' || key === ' ') && next.selectedId !== undefined) {
      onSelect?.(next.selectedId);
    }
  }

  /** A click on a row: a child's row is handled by the child, and stops here. */
  function onRowClick(event: MouseEvent, id: string): void {
    event.stopPropagation();
    commit(reduceTreeKey(focusNode(state, id), 'Enter', nodes));
    onSelect?.(id);
  }

  /** The id of the row an event came from: the nearest treeitem, which is the row itself for an event on it. */
  function rowIdOf(target: EventTarget | null): string | undefined {
    if (!(target instanceof Element)) return undefined;
    return target.closest<HTMLElement>('[role="treeitem"]')?.dataset.treeId;
  }

  // One listener of each kind on the tree, not one per row: a list of a thousand documents then adds no listeners.
  function onTreeClick(event: MouseEvent): void {
    const id = rowIdOf(event.target);
    if (id !== undefined) onRowClick(event, id);
  }

  function onTreeFocusIn(event: FocusEvent): void {
    const id = rowIdOf(event.target);
    if (id === undefined) return;
    setInside(true);
    setFocusedId(id);
  }

  function onTreeFocusOut(event: FocusEvent): void {
    if (leavesTree(event.relatedTarget)) setInside(false);
  }

  function renderItems(list: readonly T[], level: number): JSX.Element[] {
    return list.map((item, index) => {
      const children = item.children ?? [];
      const hasChildren = isParent(item);
      const open = hasChildren && expanded.has(item.id);
      const selected = item.id === selectedId;
      const end = renderEnd?.(item);
      const toggle = hasChildren
        ? open
          ? 'tree-toggle is-open'
          : 'tree-toggle'
        : 'tree-toggle is-leaf';
      return (
        <div
          key={item.id}
          role="treeitem"
          class="tree-item"
          data-tree-id={item.id}
          aria-level={level}
          aria-setsize={list.length}
          aria-posinset={index + 1}
          aria-expanded={hasChildren ? open : undefined}
          aria-selected={selected ? 'true' : 'false'}
          tabIndex={item.id === tabStop ? 0 : -1}
        >
          <div
            class={selected ? 'tree-row is-selected' : 'tree-row'}
            style={{ paddingInlineStart: `${level - 1 + 0.25}rem` }}
          >
            <span class={toggle} aria-hidden="true">
              {hasChildren && <Icon name="chevron" class="chevron" />}
            </span>
            <span class="tree-label" title={item.label}>
              {renderLabel(item)}
            </span>
            {end && <span class="tree-end">{end}</span>}
          </div>
          {open && (
            <fieldset class="tree-group">
              {renderItems(children, level + 1)}
            </fieldset>
          )}
        </div>
      );
    });
  }

  return (
    <div
      ref={treeEl}
      class="tree"
      role="tree"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      onClick={onTreeClick}
      onFocusIn={onTreeFocusIn}
      onFocusOut={onTreeFocusOut}
    >
      {renderItems(items, 1)}
    </div>
  );
}
