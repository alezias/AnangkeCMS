// Whether a change to a document left every field where it was. The "Also" line holds its fields by their places, so a list
// item moved, added or removed, or a block of another type, would leave it naming one field and opening another. A text
// typed in a field moves nothing. Pure.
import type { FieldNode, FieldTree } from 'cms-contract';

/** The keys that name the type of a block, in any union of the tree. */
export function discriminatorsOf(tree: FieldTree): ReadonlySet<string> {
  const found = new Set<string>();
  const visit = (node: FieldNode): void => {
    if (node.kind === 'group') node.fields.forEach(visit);
    if (node.kind === 'list') visit(node.item);
    if (node.kind !== 'union') return;
    found.add(node.discriminator);
    for (const branch of node.branches) branch.fields.forEach(visit);
  };
  tree.fields.forEach(visit);
  return found;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether two values hold the same, which tells a moved item from an edited one even when it was read again. */
function isSame(one: unknown, other: unknown): boolean {
  if (one === other) return true;
  if (Array.isArray(one))
    return (
      Array.isArray(other) &&
      one.length === other.length &&
      one.every((item, at) => isSame(item, other[at]))
    );
  if (!isRecord(one) || !isRecord(other)) return false;
  const keys = Object.keys(one);
  return (
    keys.length === Object.keys(other).length &&
    keys.every((key) => isSame(one[key], other[key]))
  );
}

/** Whether an item of the list `before` now stands at a place that held another. */
function isMoved(
  before: readonly unknown[],
  after: readonly unknown[],
): boolean {
  return after.some(
    (item, at) =>
      !isSame(before[at], item) && before.some((old) => isSame(old, item)),
  );
}

/** Whether every field of `before` is still at its place in `after`. A list or group that was absent moves nothing. */
export function layoutKept(
  before: unknown,
  after: unknown,
  discriminators: ReadonlySet<string>,
): boolean {
  if (before === after) return true;
  if (Array.isArray(before))
    return (
      Array.isArray(after) &&
      before.length === after.length &&
      !isMoved(before, after) &&
      before.every((item, at) => layoutKept(item, after[at], discriminators))
    );
  if (!isRecord(before)) return true;
  if (!isRecord(after)) return false;
  return Object.entries(before).every(([key, value]) =>
    discriminators.has(key)
      ? value === after[key]
      : layoutKept(value, after[key], discriminators),
  );
}
