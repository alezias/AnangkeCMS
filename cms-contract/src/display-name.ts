// The names people read: a document's name in a list, a collection's name, and the readable form of a slug. cms-server computes
// a document's name for GET /api/documents and the editor shows it, so both use these functions and cannot differ.
// A document's value is its data, so every key is read as an own property (Object.hasOwn), never through the prototype.

/** The prefix of a key or a collection name that has no schema: a data file. */
const DATA_PREFIX = 'data:';

/**
 * The name of a document for a list. A data document (`data:src/config/menu.json`) is named by its file name made readable
 * ("Menu"), never by its values. Any other document is named by its `title`, else its `name`, else its first string field,
 * else its id made readable: an id whose last segment is `index` or `-index` (Astro's index convention) takes the name of its
 * collection (`collectionLabel` when the site config gives one, else the collection's slug made readable), and any other id
 * its last segment as words (`blog-1` is "Blog 1"). An empty or blank string is not a name, so the next rule is tried.
 */
export function documentName(
  key: string,
  fields: unknown,
  collectionLabel?: string,
): string {
  if (key.startsWith(DATA_PREFIX)) return readableName(key);
  if (isRecord(fields)) {
    for (const field of ['title', 'name'] as const) {
      const named: unknown = Object.hasOwn(fields, field)
        ? fields[field]
        : undefined;
      if (isName(named)) return named;
    }
    const first = Object.values(fields).find(isName);
    if (first !== undefined) return first;
  }
  return idName(key, collectionLabel);
}

/** The name an id gives a document that has no text of its own to be named by. */
function idName(key: string, collectionLabel: string | undefined): string {
  const slash = key.indexOf('/');
  const id = key.slice(slash + 1);
  const last = id.slice(id.lastIndexOf('/') + 1);
  if (slash !== -1 && (last === 'index' || last === '-index'))
    return collectionName(key.slice(0, slash), collectionLabel);
  return wordsOf(last) || id;
}

/** The name of a collection: the `label` the site config gives it, else its slug made readable (`data:src/config` is "Config"). */
export function collectionName(name: string, label?: string): string {
  return isName(label) ? label : readableName(name);
}

/**
 * The collection a document key belongs to: the part before its first slash, or for a data document the `data:` folder of
 * its file (`data:src/config/menu.json` is in `data:src/config`). Undefined for a key with no collection.
 */
export function collectionOfKey(key: string): string | undefined {
  if (key.startsWith(DATA_PREFIX)) {
    const file = key.replaceAll('\\', '/');
    const folderEnd = file.lastIndexOf('/');
    return folderEnd === -1 ? DATA_PREFIX : file.slice(0, folderEnd);
  }
  const slash = key.indexOf('/');
  return slash === -1 ? undefined : key.slice(0, slash);
}

/**
 * A slug made readable: its last path segment, without the extension, with the separators as spaces and the first letter
 * in capitals (`homepage` is "Homepage", `data:src/config/menu.json` is "Menu", `data:src/site-info` is "Site info"). A
 * name with nothing readable in it (`data:`) is "Data".
 */
function readableName(slug: string): string {
  const path = (
    slug.startsWith(DATA_PREFIX) ? slug.slice(DATA_PREFIX.length) : slug
  ).replaceAll('\\', '/');
  const file = path.slice(path.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  const words = wordsOf(dot > 0 ? file.slice(0, dot) : file);
  if (words === '') return slug.startsWith(DATA_PREFIX) ? 'Data' : slug;
  return words;
}

/** Text with its separators (`-`, `_`, spaces) as single spaces and its first letter in capitals. Empty when nothing is left. */
function wordsOf(text: string): string {
  const words = text.replaceAll(/[-_\s]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A string with some text in it. */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** A JSON object: a plain object that is not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
