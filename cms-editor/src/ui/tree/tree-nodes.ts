// The tree's data and its visible rows (W3C APG tree view pattern). A caller passes nested items with an id, a label and
// optional children. The view shows the roots and the children of each open parent, in order: those rows are what the
// keyboard walks (tree-keys.ts). Ids must be unique across the whole tree.

/** One item of the caller's tree. `Self` is the caller's own item type, so `children` keeps it. */
export interface TreeItem<Self> {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly Self[];
  /** A parent whose children are not known yet (they are read when it opens). It is a parent with no rows until then. */
  readonly expandable?: boolean;
}

/** True for an item that has, or may have, children: it gets an expansion state and `aria-expanded`. */
export function isParent(item: TreeItem<unknown>): boolean {
  return (item.children?.length ?? 0) > 0 || item.expandable === true;
}

/** One visible row. `level`, `posInSet` and `setSize` are the values the ARIA attributes show. */
export interface TreeNode {
  readonly id: string;
  readonly parentId: string | undefined;
  readonly hasChildren: boolean;
  readonly label: string;
  readonly level: number;
  readonly posInSet: number;
  readonly setSize: number;
}

/** The ids of the ancestors of `id`, nearest first. Empty for a root, and for an id the items do not hold. */
export function ancestorIds<T extends TreeItem<T>>(
  items: readonly T[],
  id: string,
): string[] {
  // The ancestors from the roots down, or undefined when `id` is not below `list`.
  const walk = (list: readonly T[]): string[] | undefined => {
    for (const item of list) {
      if (item.id === id) return [];
      const below = walk(item.children ?? []);
      if (below !== undefined) return [item.id, ...below];
    }
    return undefined;
  };
  return (walk(items) ?? []).reverse();
}

/** The visible rows in document order. A parent's children follow it only when the parent is in `expanded`. */
export function visibleNodes<T extends TreeItem<T>>(
  items: readonly T[],
  expanded: ReadonlySet<string>,
): TreeNode[] {
  const nodes: TreeNode[] = [];
  const walk = (
    list: readonly T[],
    parentId: string | undefined,
    level: number,
  ): void => {
    list.forEach((item, index) => {
      const children = item.children ?? [];
      const hasChildren = isParent(item);
      nodes.push({
        id: item.id,
        parentId,
        hasChildren,
        label: item.label,
        level,
        posInSet: index + 1,
        setSize: list.length,
      });
      if (hasChildren && expanded.has(item.id)) {
        walk(children, item.id, level + 1);
      }
    });
  };
  walk(items, undefined, 1);
  return nodes;
}
