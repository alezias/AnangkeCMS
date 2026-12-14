// The keys the editor refuses in any path (3.4a review): assigning through one would change a prototype or call an
// Object.prototype member. cms-contract owns the list so that the editor's reads and writes and the field tree's
// "can the form edit this field" rule cannot disagree.

/** Keys refused in any path. */
const REFUSED_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'toString',
]);

/** Whether a key is refused in any path. A field with such a key is shown read-only, since the editor cannot write it. */
export function isRefusedKey(name: string): boolean {
  return REFUSED_KEYS.has(name);
}
