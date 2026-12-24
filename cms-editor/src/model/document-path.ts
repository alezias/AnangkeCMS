// The muted path a list shows next to a document's name, to tell apart two documents with the same name.

/** A document's path as a row shows it: its key, and for a data file the file's path in the site, without `data:` and a
 *  leading `src/`. */
export function documentPathOf(key: string): string {
  return key.startsWith('data:') ? key.slice(5).replace(/^src\//, '') : key;
}

/** The documents whose name another document of the list has too: only these need their path to be told apart. A document
 *  without a known name goes by its key, which no other has. */
export function namesakesOf(
  keys: readonly string[],
  nameOf: (key: string) => string | undefined,
): ReadonlySet<string> {
  const seen = new Map<string, string>();
  const namesakes = new Set<string>();
  for (const key of keys) {
    const name = nameOf(key) ?? key;
    const first = seen.get(name);
    if (first === undefined) seen.set(name, key);
    else namesakes.add(first).add(key);
  }
  return namesakes;
}
