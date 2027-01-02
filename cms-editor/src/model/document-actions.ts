// The rules of creating and deleting a document from the content tree: which collections take a new document, the id a
// title gives it, the format its file has, and the first value a new document holds. A collection's entries are files of
// their own only in a glob loader; a file() collection's entries share their file with the rest of it, so they can be edited
// but not created or deleted here. Pure: the session and the tree pass the schema entries in.
import {
  type DocumentBody,
  fieldTree,
  rootUnionOf,
  type SchemaBody,
  type UnionNode,
  visibilityOf,
  visibilityValue,
} from 'cms-contract';
import { dataOf, isMarkdown } from './field-values.ts';
import { newBlockOf, startOfFields } from './new-block.ts';

type SchemaEntry = SchemaBody['collections'][number];
type DocumentFormat = DocumentBody['format'];

/**
 * The formats a new document can be created in: the ones the server has a codec to write (cms-server's codec table). TOML
 * and any other format have none, so a create in them is refused, and the collection is not offered.
 */
const CREATABLE_FORMATS: ReadonlySet<DocumentFormat> = new Set<DocumentFormat>([
  'json',
  'md',
  'mdx',
  'yaml',
]);

/** The formats a new file can have, by the extension its glob pattern names. The server writes the same set. */
const FORMAT_OF_EXTENSION = new Map<string, DocumentFormat>([
  ['json', 'json'],
  ['md', 'md'],
  ['mdx', 'mdx'],
  ['yaml', 'yaml'],
  ['yml', 'yaml'],
  ['toml', 'toml'],
]);

/**
 * The id a title gives a new document: its ASCII letters and digits in lower case, with each run of other characters
 * made into one hyphen (`Crème brûlée!` is `creme-brulee`). The server saves a new file under the id only when the build
 * would give that file the same id, and an id made of these characters is one the build keeps as it is. Empty when the
 * title has no letter or digit in it.
 */
export function idOfTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The folder part of a document's id, with its closing slash: `es/` for `es/a-post`, empty for an id with none. */
export function folderOfId(id: string): string {
  return id.slice(0, id.lastIndexOf('/') + 1);
}

/**
 * The first value of a copy of a document: what the source holds, under a new title, in the shape a new file of `format`
 * takes. The frontmatter `slug` is left out: Astro takes it as the id, so the copy would have the source's address. The
 * title is set where a new document of the type would have one, or where the source holds one.
 */
export function copiedValueOf(
  source: { readonly format: DocumentFormat; readonly value: unknown },
  format: DocumentFormat,
  title: string,
  schema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const data = recordOf(dataOf(isMarkdown(source.format), source.value));
  const root = rootUnionOf({ schema });
  const type =
    root === undefined ? undefined : recordOf(data)[root.discriminator];
  const fresh = newValueOf(
    format,
    title,
    schema,
    typeof type === 'string' ? type : undefined,
  );
  const titled =
    root?.discriminator !== 'title' &&
    (Object.hasOwn(data, 'title') ||
      Object.hasOwn(recordOf(dataOf(isMarkdown(format), fresh)), 'title'));
  const kept = Object.fromEntries(
    Object.entries(data).filter(([key]) => key !== 'slug'),
  );
  const fields = titled ? { ...kept, title } : kept;
  if (!isMarkdown(format)) return fields;
  const body = isMarkdown(source.format)
    ? recordOf(source.value).body
    : undefined;
  return { data: fields, body: typeof body === 'string' ? body : '' };
}

/** A value as a record of its fields; one that is no object has none. */
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The format a glob pattern's new file has: the first extension it names (`*.{md,mdx}` is md, `*.json` is json).
 * Undefined when that extension is not one the editor can write.
 */
export function formatOfPattern(pattern: string): DocumentFormat | undefined {
  const brace = /\.\{([^}]*)\}$/.exec(pattern);
  const extension =
    brace !== null
      ? brace[1]?.split(',')[0]
      : /\.([A-Za-z0-9]+)$/.exec(pattern)?.[1];
  return extension === undefined
    ? undefined
    : FORMAT_OF_EXTENSION.get(extension);
}

/**
 * Whether a collection's entries are files of their own, so that one entry can be deleted without touching another: a glob
 * loader, and a collection that is not read-only. A collection with no entry (a `data:` folder) is not.
 */
export function entriesOwnFiles(entry: SchemaEntry | undefined): boolean {
  return (
    entry !== undefined &&
    entry.readOnly !== true &&
    entry.loader !== undefined &&
    entry.loader.kind === 'glob'
  );
}

/**
 * Whether a collection's documents are a fixed set: the site config lists it in `fixedCollections`, so a document of it is
 * edited but never created, deleted or moved. A read-only collection is not fixed: read-only already says more.
 */
export function isFixedCollection(entry: SchemaEntry | undefined): boolean {
  return entry !== undefined && entry.fixed === true && entry.readOnly !== true;
}

/** The fixed collections, in the schema's order: the new document form names them as not offered. */
export function fixedCollections(
  entries: readonly SchemaEntry[],
): readonly string[] {
  return entries.filter(isFixedCollection).map((entry) => entry.name);
}

/**
 * The collections a new document can be created in: each entry owns its file, the file's id is not a custom one (its
 * name is the id), the editor knows the file's format, and the set of documents is not fixed. Keeps the schema's order.
 */
export function creatableCollections(
  entries: readonly SchemaEntry[],
): readonly string[] {
  return entries
    .filter(
      (entry) =>
        entriesOwnFiles(entry) &&
        !isFixedCollection(entry) &&
        entry.loader?.customId !== true &&
        createFormatOf(entry) !== undefined,
    )
    .map((entry) => entry.name);
}

/**
 * The format a new document of a collection is written in: the one the site config names (`newEntryFormat`, which the
 * schema answer carries), else the first extension of the loader's pattern. This is the format the server writes. Undefined
 * when neither names a format the editor can write.
 */
export function createFormatOf(entry: SchemaEntry): DocumentFormat | undefined {
  const format =
    entry.newEntryFormat ??
    (entry.loader === undefined
      ? undefined
      : formatOfPattern(entry.loader.pattern));
  return format !== undefined && CREATABLE_FORMATS.has(format)
    ? format
    : undefined;
}

/**
 * The types a new document of a collection can take: the branch types of its root union, in the schema's order. Empty for
 * a collection whose root is not a union.
 */
export function rootTypesOf(entry: SchemaEntry): readonly string[] {
  return rootUnionOf(entry)?.branches.map((branch) => branch.type) ?? [];
}

/**
 * The first value of a new document. In a collection whose root is a discriminated union, it is a block of the chosen
 * type (`type`): its discriminator and required fields, plus `title` when that branch has a `title` field. Otherwise it
 * holds what the schema asks for, as a new item of a list does, plus `title` when the collection's schema has one. A
 * Markdown document keeps its fields under `data`, with an empty body. Undefined when the root is a union and `type` names none of its branches.
 *
 * The field that hides a document (`entry` says which) takes the value that shows it when the schema requires the field
 * and gives no default.
 */
export function newValueOf(
  format: DocumentFormat,
  title: string,
  schema: Record<string, unknown> | undefined,
  type?: string,
  entry?: Pick<SchemaEntry, 'visibility' | 'fixed' | 'readOnly'>,
): Record<string, unknown> | undefined {
  const root = rootUnionOf({ schema });
  const own =
    root === undefined
      ? titledFields(format, schema, title)
      : unionFieldsOf(root, type, title);
  if (own === undefined) return undefined;
  const rule = visibilityOf({ ...entry, schema }, own);
  // The field that hides a document is the rule's to write: a default of the site's own is not written over.
  if (rule?.writeOnCreate === false) delete own[rule.field];
  const fields =
    rule?.writeOnCreate === true
      ? { ...own, [rule.field]: visibilityValue(rule, true) }
      : own;
  return isMarkdown(format) ? { data: fields, body: '' } : fields;
}

/** The fields of a new document of a collection whose root is not a union: what its schema asks for, and its `title`,
 *  when the schema has one. */
function titledFields(
  format: DocumentFormat,
  schema: Record<string, unknown> | undefined,
  title: string,
): Record<string, unknown> {
  const tree = fieldTree({ document: { format }, entry: { schema } });
  const asked =
    tree.fields.length === 1 && tree.fields[0]?.key === undefined
      ? {}
      : startOfFields(tree.fields);
  return hasTitleField(schema) ? { ...asked, title } : asked;
}

/** The block of a root union's chosen type: `newBlockOf`, with `title` when that branch has a `title` field. Undefined when
 *  `type` names no branch. */
function unionFieldsOf(
  root: UnionNode,
  type: string | undefined,
  title: string,
): Record<string, unknown> | undefined {
  const branch = root.branches.find((item) => item.type === type);
  if (branch === undefined) return undefined;
  const block = newBlockOf(root, branch);
  // When the title is the discriminator, the block already holds the type in that field, so the title is not written over it.
  return root.discriminator !== 'title' &&
    branch.fields.some((child) => child.key === 'title')
    ? { ...block, title }
    : block;
}

/** Whether a JSON schema names a `title` property. */
function hasTitleField(schema: Record<string, unknown> | undefined): boolean {
  if (schema === undefined || !Object.hasOwn(schema, 'properties'))
    return false;
  const properties = schema.properties;
  return (
    typeof properties === 'object' &&
    properties !== null &&
    Object.hasOwn(properties, 'title')
  );
}
