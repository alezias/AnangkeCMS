// The names people read: a document's name in a list, a collection's name, and the readable form of a slug. cms-server computes
// a document's name for GET /api/documents and the editor shows it, so both use these functions and cannot differ.
// A document's value is its data, so every key is read as an own property (Object.hasOwn), never through the prototype.
import { writtenFields } from './field-tree.ts';

/** The prefix of a key or a collection name that has no schema: a data file. */
const DATA_PREFIX = 'data:';

/** The fields that name a document before any other text of it, the strongest first. */
export const NAMING_FIELDS: readonly string[] = ['title', 'name'];

/** What is known about a document beside its own values. */
export interface NameContext {
  /** The name the settings file gives the document, which wins over everything. */
  readonly label?: string | undefined;
  /** The name of the document's collection, when the site gives one. */
  readonly collectionLabel?: string | undefined;
  /** The collection's schema entry: it says which fields a person writes. */
  readonly entry?: unknown;
}

/**
 * The name of a document, as people read it everywhere. The settings file's label wins. A data document
 * (`data:src/config/menu.json`) is named by its file name made readable ("Menu"), never by its values. Any other document is
 * named by its `title`, else its `name`, else its first string field, counting only texts a person writes (writtenFields),
 * else its id made readable: an id whose last segment is `index` or `-index` (Astro's index convention) takes the name of its
 * collection (`collectionLabel` when the site gives one, else the collection's slug made readable), and any other id its last
 * segment as words (`blog-1` is "Blog 1"). An empty or blank string is not a name, so the next rule is tried. A label is the
 * site's choice of words and is shown as written; a text of the document loses its paired Markdown emphasis (plainName).
 */
export function documentName(
  key: string,
  fields: unknown,
  context: NameContext = {},
): string {
  if (isName(context.label)) return context.label;
  const own = ownText(key, fields, context.entry);
  return own === undefined ? fallbackName(key, context) : plainName(own);
}

/**
 * The text of the document that names it when it has no label, as it is written, Markdown marks and all. Undefined when it has
 * none, as a data file does, which is never named by its values.
 */
export function ownText(
  key: string,
  fields: unknown,
  entry?: unknown,
): string | undefined {
  if (key.startsWith(DATA_PREFIX) || !isRecord(fields)) return undefined;
  const writes = writtenFields(entry, fields);
  for (const field of [...NAMING_FIELDS, ...Object.keys(fields)]) {
    const text: unknown = Object.hasOwn(fields, field)
      ? fields[field]
      : undefined;
    if (isName(text) && writes(field)) return text;
  }
  return undefined;
}

/**
 * The field of a document that a new name is written over: the first naming field that holds a text a person writes, or
 * nothing (null or a blank text). Undefined when neither naming field does: one the document lacks, or one with another
 * form of value. A null says nothing of its form: `takesEmpty` says whether a text belongs in that field.
 */
export function namingFieldOf(
  fields: Record<string, unknown>,
  entry?: unknown,
  takesEmpty: (field: string) => boolean = () => true,
): string | undefined {
  const writes = writtenFields(entry, fields);
  return NAMING_FIELDS.find((field) => {
    if (!Object.hasOwn(fields, field)) return false;
    const value = fields[field];
    const held = value === null ? takesEmpty(field) : typeof value === 'string';
    return held && writes(field);
  });
}

function fallbackName(key: string, { collectionLabel }: NameContext): string {
  return key.startsWith(DATA_PREFIX)
    ? readableName(key)
    : idName(key, collectionLabel);
}

/** Emphasis of asterisks and of underscores: a run of one to three marks, closed by the same run, at the edges of words. */
const EMPHASIS = [
  /(?<![\p{L}\p{N}*])(\*{1,3})(?![\s*])(.+?)(?<![\s*])\1(?![\p{L}\p{N}*])/gu,
  /(?<![\p{L}\p{N}_])(_{1,3})(?![\s_])(.+?)(?<![\s_])\1(?![\p{L}\p{N}_])/gu,
];

/** The longest text whose marks are looked for: the search for a closing run takes quadratic time when many runs open and
 *  none closes, and no name is this long. */
const LONGEST_MARKED_NAME = 500;

/** A text without its paired Markdown emphasis (`*a*`, `**a**`, `_a_`, `__a__`). `snake_case` and `5 * 3 * 2` stay, and a
 *  text that would end up blank, or is longer than a name can be, stays as it is. */
export function plainName(text: string): string {
  if (text.length > LONGEST_MARKED_NAME) return text;
  let plain = text;
  let before: string;
  do {
    before = plain;
    for (const marks of EMPHASIS) plain = plain.replace(marks, '$2');
  } while (plain !== before);
  return plain.trim() === '' ? text : plain;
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
