// The rules of creating and deleting a document from the content tree: which collections take a new document, the id a
// title gives it, the format its file has, and the first value a new document holds. A collection's entries are files of
// their own only in a glob loader; a file() collection's entries share their file with the rest of it, so they can be edited
// but not created or deleted here. Pure: the session and the tree pass the schema entries in.
import {
  type DocumentBody,
  type FieldNode,
  fieldTree,
  NAMING_FIELDS,
  namingFieldOf,
  rootUnionOf,
  type SchemaBody,
  type UnionNode,
  visibilityOf,
  visibilityValue,
  writtenFields,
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
 * The first value of a copy of a document: what the source holds, under a new title. A copy is a file of the source's kind,
 * so its value keeps the source's shape. The frontmatter `slug` is left out: Astro takes it as the id, so the copy would
 * have the source's address. The title is written over the source's naming field (`namingFieldOf`), else into the field
 * where a new document of the type has it, when the source lacks that one. Any other value (a text for each language, say)
 * is the source's.
 */
export function copiedValueOf(
  format: DocumentFormat,
  source: unknown,
  title: string,
  schema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const data = recordOf(dataOf(isMarkdown(format), source));
  const root = rootUnionOf({ schema });
  const type = root === undefined ? undefined : data[root.discriminator];
  const fresh = newValueOf(
    format,
    title,
    schema,
    typeof type === 'string' ? type : undefined,
  );
  const added = recordOf(dataOf(isMarkdown(format), fresh));
  const nodes = fieldNodesOf(format, schema, type);
  const takes = titleRule(nodes, writtenFields({ schema }, data));
  // An empty value is written over where a title goes, or where the schema does not describe the field.
  const takesEmpty = (name: string): boolean =>
    takes(name) || !nodes.some((node) => node.key === name);
  const field =
    namingFieldOf(data, { schema }, takesEmpty) ??
    NAMING_FIELDS.find(
      (name) => added[name] === title && !Object.hasOwn(data, name),
    );
  const kept = Object.fromEntries(
    Object.entries(data).filter(([key]) => key !== 'slug'),
  );
  const fields = field === undefined ? kept : { ...kept, [field]: title };
  if (!isMarkdown(format)) return fields;
  const body = recordOf(source).body;
  return { data: fields, body: typeof body === 'string' ? body : '' };
}

/** The fields a document of the collection has: those of the type, in a collection whose root is a union. */
function fieldNodesOf(
  format: DocumentFormat,
  schema: Record<string, unknown> | undefined,
  type: unknown,
): readonly FieldNode[] {
  const root = rootUnionOf({ schema });
  return root === undefined
    ? fieldTree({ document: { format }, entry: { schema } }).fields
    : (root.branches.find((item) => item.type === type)?.fields ?? []);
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
  const extension = extensionOfPattern(pattern);
  return extension === undefined
    ? undefined
    : FORMAT_OF_EXTENSION.get(extension);
}

/** The first extension a glob pattern names, as it is written there. */
function extensionOfPattern(pattern: string): string | undefined {
  const brace = /\.\{([^}]*)\}$/.exec(pattern);
  return brace !== null
    ? brace[1]?.split(',')[0]
    : /\.([A-Za-z0-9]+)$/.exec(pattern)?.[1];
}

/**
 * The file, from the site folder, that the first save of a new document writes: its id under the loader's base, with the
 * extension the site config names, else the pattern's first (cms-server's rule). Undefined for a collection with none.
 */
export function newFileOf(
  entry: SchemaEntry | undefined,
  key: string,
): string | undefined {
  const loader = entry?.loader;
  if (loader?.kind !== 'glob') return undefined;
  const extension = entry?.newEntryFormat ?? extensionOfPattern(loader.pattern);
  if (extension === undefined) return undefined;
  const id = key.slice(key.indexOf('/') + 1);
  return `${loader.base ?? ''}/${id}.${extension}`
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/');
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
 * type (`type`): its discriminator and required fields. Otherwise it holds what the schema asks for, as a new item of a
 * list does. The title goes into `title`, else `name`, when the schema (or the branch) has it as a text. A Markdown
 * document keeps its fields under `data`, with an empty body. Undefined when the root is a union and `type` names none of
 * its branches.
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
      : unionFieldsOf(schema, root, type, title);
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

/** The fields of a new document of a collection whose root is not a union: what its schema asks for, and its title. */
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
  const field = titleFieldOf(tree.fields, writtenFields({ schema }, asked));
  return field === undefined ? asked : { ...asked, [field]: title };
}

/** The block of a root union's chosen type: `newBlockOf`, with its title. Undefined when `type` names no branch. */
function unionFieldsOf(
  schema: Record<string, unknown> | undefined,
  root: UnionNode,
  type: string | undefined,
  title: string,
): Record<string, unknown> | undefined {
  const branch = root.branches.find((item) => item.type === type);
  if (branch === undefined) return undefined;
  const block = newBlockOf(root, branch);
  // The type the block holds is a fixed value, so the title is never written over the discriminator.
  const field = titleFieldOf(branch.fields, writtenFields({ schema }, block));
  return field === undefined ? block : { ...block, [field]: title };
}

/** The field a new document's title goes into: the first naming field that takes one. */
function titleFieldOf(
  fields: readonly FieldNode[],
  writes: (field: string) => boolean,
): string | undefined {
  return NAMING_FIELDS.find(titleRule(fields, writes));
}

/**
 * The one rule for New page, New document and a copy: whether a title goes into the field `name`. The schema has it as a
 * text, and a person writes it (`writes` is `writtenFields`, which refuses a fixed value or a date that is a text too).
 */
function titleRule(
  fields: readonly FieldNode[],
  writes: (field: string) => boolean,
): (name: string) => boolean {
  return (name) =>
    writes(name) && fields.some((node) => node.key === name && takesText(node));
}

/** Whether a field's values are texts. A field of no single type takes one when a text is among what it allows (a text, or
 *  one for each language), or when its schema says nothing of the type. */
function takesText(node: FieldNode): boolean {
  if (node.kind === 'string') return true;
  if (node.kind === 'json')
    return (
      node.jsonType === 'string' ||
      (node.jsonType === undefined && node.textless !== true)
    );
  return node.kind === 'text' || node.kind === 'markdown';
}
