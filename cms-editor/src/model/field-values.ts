// What a form needs from a document's value: where a field's value sits in the draft, the keys
// the schema does not name ("Other fields"), the empty check of a required field and the text of a json field. Pure. Keys
// come from the site's content, so they are hostile: lookups go through Map.

import type { FieldNode } from 'cms-contract';
import type { FieldPath } from './paths.ts';

/** A Markdown or MDX document: its value is `{ data, body }`, and its fields are in `data`. */
export function isMarkdown(format: string): boolean {
  return format === 'md' || format === 'mdx';
}

/** The path of a field's value in the draft, from the field's own key. A field with no key is the whole file: the
 *  value itself, at the empty path; for a Markdown document it is the whole frontmatter, `data`, since the body has its own field. A key of '' is a field like any other. */
export function fieldPathOf(
  markdown: boolean,
  key: string | undefined,
): FieldPath {
  if (key === undefined) return markdown ? ['data'] : [];
  return markdown ? ['data', key] : [key];
}

/** The data of a document's value: a Markdown document's `data`, else the value itself. */
export function dataOf(markdown: boolean, value: unknown): unknown {
  if (!markdown) return value;
  return isRecord(value) ? value.data : undefined;
}

/** The keys of the data that the schema does not name, in the data's order. Data that is not an object has none. */
export function otherKeysOf(
  data: unknown,
  named: ReadonlySet<string>,
): string[] {
  if (!isRecord(data)) return [];
  return Object.keys(data).filter((key) => !named.has(key));
}

/** Whether a required field is empty: nothing, null or the empty text. A zero or a false is a value. */
export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Whether a required field is missing: empty by `isEmptyValue`, except null in a nullable field, which its schema accepts and
 *  which clearing the field writes. */
export function isMissingRequired(
  node: { readonly nullable?: true },
  value: unknown,
): boolean {
  return value === null && node.nullable === true ? false : isEmptyValue(value);
}

/** Whether Save refuses an empty text in this field: an image() always, and a public-image text that the schema requires,
 *  or that is a list item. A list item has no key, so Clear cannot take it out. An optional public-image text is saved as
 *  it is, empty. The preview's Save check (`preview-render-server/src/overlay/public-images.ts`) has the same rule. */
export function refusesEmptyText(node: FieldNode): boolean {
  if (node.kind === 'image') return true;
  return (
    node.kind === 'string' &&
    node.publicImage === true &&
    (node.required === true || node.key === undefined)
  );
}

/** Whether clearing a field may take its key out: an optional field the schema names under a key. A plain text with a
 *  default keeps its empty text, so that it can be left blank: a missing key would bring the default back. */
export function isRemovable(node: FieldNode): boolean {
  if (
    node.key === undefined ||
    node.required === true ||
    node.inferred === true
  )
    return false;
  return node.default === undefined || !isPlainText(node);
}

/** The schema's default of a checkbox or a choice, as the widget shows it while the key is missing: a boolean for a
 *  checkbox, one of the options for a choice. Undefined for the other kinds and for a default that is not one of the
 *  field's values. */
export function schemaDefaultOf(node: FieldNode): boolean | string | undefined {
  if (node.kind === 'boolean')
    return typeof node.default === 'boolean' ? node.default : undefined;
  if (node.kind === 'enum')
    return typeof node.default === 'string' &&
      node.options.includes(node.default)
      ? node.default
      : undefined;
  return undefined;
}

/** A text the schema accepts empty as far as the form knows: no format, pattern or shortest length. */
function isPlainText(node: FieldNode): boolean {
  if (node.kind !== 'text' && (node.kind !== 'string' || node.publicImage))
    return false;
  return !(node.format || node.pattern || node.minLength);
}

/** What clearing a field writes: null when its schema allows null; else undefined, which removes the key, for a field
 *  that can be absent and was not saved as the empty text; else the empty text, which Save refuses in a required field. */
export function clearedValueOf(field: {
  readonly nullable: boolean;
  readonly removable?: boolean | undefined;
  readonly saved?: unknown;
}): null | '' | undefined {
  if (field.nullable) return null;
  return field.removable === true && field.saved !== '' ? undefined : '';
}

/** Whether an image field has something to clear: a text that clearing would change. An empty text left by an
 *  earlier draft or file counts where clearing takes it away. */
export function canClearImage(
  value: unknown,
  cleared: null | '' | undefined,
): boolean {
  return typeof value === 'string' && value !== cleared;
}

/** The text of a json field: the value, pretty-printed. An absent value is the empty text. */
export function jsonTextOf(value: unknown): string {
  return value === undefined ? '' : (JSON.stringify(value, null, 2) ?? '');
}

/** A json field's text, parsed. The message is the parser's, for the field to show. */
export function parseJsonText(
  text: string,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string } {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
