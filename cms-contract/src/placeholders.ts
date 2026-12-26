// The codes a field's help text may name, `{name}`, and what each one draws as. The server reads a code's value from the
// document it names, and the editor draws it, so both use these functions and agree on what a value looks like.

/** A code in a help text: `{name}`, where the name is letters, digits, `_` or `-`. Split on it, the odd parts are the names. */
export const CODE_PATTERN = /\{([\w-]+)\}/;

/** The most characters of a value that a code draws. */
const CODE_VALUE_MAX = 40;

/** The names of the codes in a text, in order, with a repeated name once for each time it is written. */
export function codeNamesOf(text: string): string[] {
  return text.split(CODE_PATTERN).filter((_, index) => index % 2 === 1);
}

/** The document and the field a code reads from, from its `from` (`collection/name#field`), split at the `#`. */
export function codeSourceOf(from: string): { key: string; path: string } {
  const at = from.indexOf('#');
  return { key: from.slice(0, at), path: from.slice(at + 1) };
}

/** The text a code draws for a value: a string or a number, as it is stored, cut to 40 characters. Undefined for any other
 *  value and for an empty text, and the code is then drawn as it is written. */
export function codeTextOf(value: unknown): string | undefined {
  const text = typeof value === 'number' ? String(value) : value;
  return typeof text === 'string' && text !== ''
    ? [...text].slice(0, CODE_VALUE_MAX).join('')
    : undefined;
}

/** The value at a dotted path (`shipping.threshold`) of `value`, reading own properties only, so a name such as
 *  `constructor` finds nothing. Undefined when a step of the path is missing. */
export function valueAtPath(value: unknown, path: string): unknown {
  let current = value;
  for (const step of path.split('.')) {
    if (
      typeof current !== 'object' ||
      current === null ||
      !Object.hasOwn(current, step)
    )
      return undefined;
    current = (current as Record<string, unknown>)[step];
  }
  return current;
}
