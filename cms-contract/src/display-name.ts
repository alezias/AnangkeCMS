// The names people read: a document's name in a list, a collection's name, and the readable form of a slug. cms-server computes
// a document's name for GET /api/documents and the editor shows it, so both use these functions and cannot differ.
// A document's value is its data, so every key is read as an own property (Object.hasOwn), never through the prototype.

/** The prefix of a key or a collection name that has no schema: a data file. */
const DATA_PREFIX = 'data:';

/**
 * The name of a document for a list. A data document (`data:src/config/menu.json`) is named by its file name made readable
 * ("Menu"), never by its values. Any other document is named by its `title`, else its `name`, else its first string field,
 * else its id (the key without its collection). An empty or blank string is not a name, so the next rule is tried.
 */
export function documentName(key: string, fields: unknown): string {
  if (key.startsWith(DATA_PREFIX)) return readableName(key);
  const id = key.slice(key.indexOf('/') + 1);
  if (!isRecord(fields)) return id;
  for (const field of ['title', 'name'] as const) {
    const named: unknown = Object.hasOwn(fields, field)
      ? fields[field]
      : undefined;
    if (isName(named)) return named;
  }
  return Object.values(fields).find(isName) ?? id;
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
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const words = stem.replaceAll(/[-_\s]+/g, ' ').trim();
  if (words === '') return slug.startsWith(DATA_PREFIX) ? 'Data' : slug;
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
