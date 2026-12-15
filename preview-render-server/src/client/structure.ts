// Whether a draft edit can change the page's element structure, as opposed to
// only a field's text. Locators stay valid across it only when the element tree
// cannot have moved; a value edit is checked on use instead.

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value holds nothing: a missing value, null, the empty text, or an empty list or object. */
function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isObject(value)) return Object.keys(value).length === 0;
  return false;
}

/** A stable text for deep equality, independent of object key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** Whether two equal-length lists hold the same items in a different order. */
function isReordered(before: readonly unknown[], after: readonly unknown[]) {
  const beforeKeys = before.map(canonical);
  const afterKeys = after.map(canonical);
  if (beforeKeys.every((key, index) => key === afterKeys[index])) return false;
  return [...beforeKeys].sort().join('\n') === [...afterKeys].sort().join('\n');
}

/** Whether a draft change is structural: a list or union-block item added,
 *  removed or moved, or a value going from empty to non-empty or back. A value
 *  edit that keeps the shape is not structural. */
export function structuralChange(before: unknown, after: unknown): boolean {
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) return true;
    if (isReordered(before, after)) return true;
    return before.some((item, index) => structuralChange(item, after[index]));
  }
  if (isObject(before) && isObject(after)) {
    if (isEmpty(before) !== isEmpty(after)) return true;
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const left = Object.hasOwn(before, key) ? before[key] : undefined;
      const right = Object.hasOwn(after, key) ? after[key] : undefined;
      if (structuralChange(left, right)) return true;
    }
    return false;
  }
  return isEmpty(before) !== isEmpty(after);
}
