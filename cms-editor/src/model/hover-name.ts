// The name the preview shows for the field under a resting pointer (`preview:hover`). It is a lookup and nothing more: no
// document is read, opened or searched. Undefined where a click would not open that field, or where saying so would take
// more than the editor holds. Pure.
import {
  type FieldSegment,
  fieldTree,
  MARK_NONE,
  markPathOf,
  parseMark,
  type SchemaBody,
} from 'cms-contract';
import { type AlsoLabels, fieldLabelOf } from './click-also.ts';
import { createFormatOf } from './document-actions.ts';
import { sameFieldPath } from './field-map.ts';
import {
  bodyHolds,
  hasWords,
  type SearchableDocument,
} from './field-text-match.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';

type SchemaEntry = SchemaBody['collections'][number];

/** What the page says of the place under the pointer. */
export interface PageHover {
  readonly document: string;
  readonly path: readonly FieldSegment[];
  /** For a body, the text of the block under the pointer. */
  readonly text?: string;
  /** The `data-cms` mark at the place. */
  readonly mark?: string;
}

export interface HoverContext {
  /** A document the editor has read already. */
  readonly loaded: (key: string) => SearchableDocument | undefined;
  /** The schema entries by collection, once read: they name the fields of a document that is not. */
  readonly entries: ReadonlyMap<string, SchemaEntry> | undefined;
  readonly labels: AlsoLabels;
}

/** Whether a click on a marked place still opens the field the page found there. */
function markAllows(
  mark: string,
  { document, path }: PageHover,
  read: SearchableDocument | undefined,
): boolean {
  if (mark === MARK_NONE) return false;
  const named = parseMark(mark);
  // A click ignores a mark that names nothing, and a mark of a whole document gives way to a field the page found.
  if (named === undefined || named.steps.length === 0) return true;
  if (named.document !== document || read === undefined) return false;
  const marked = markPathOf(
    named.steps,
    read.tree,
    dataOf(isMarkdown(read.format), read.value),
  );
  return marked !== undefined && sameFieldPath(marked, path);
}

/** A value with nothing but the shape of a path: what a data file with no schema gets its labels from, which are made of
 *  its keys alone. */
const shapeOf = (path: readonly FieldSegment[]): unknown =>
  path.reduceRight<unknown>(
    (inner, segment) =>
      typeof segment === 'number'
        ? [inner]
        : Object.fromEntries([[segment, inner]]),
    '',
  );

/** A document that is not read yet, as far as its labels go: a collection's from the schema, a data file's from the path.
 *  A block of a union has no label here, since its type is in the value. */
function unread(
  key: string,
  path: readonly FieldSegment[],
  entries: HoverContext['entries'],
): SearchableDocument | undefined {
  if (entries === undefined) return undefined;
  const entry = entries.get(key.split('/')[0] ?? '');
  const data = key.startsWith('data:');
  if (entry === undefined && !data) return undefined;
  const format = (entry && createFormatOf(entry)) ?? 'json';
  const value = entry === undefined ? shapeOf(path) : undefined;
  return {
    key,
    format,
    value,
    tree: fieldTree({ document: { format }, entry, value }),
  };
}

export function hoverNameOf(
  hover: PageHover,
  { loaded, entries, labels }: HoverContext,
): string | undefined {
  const { document, path, text, mark } = hover;
  const read = loaded(document);
  if (mark !== undefined && !markAllows(mark, hover, read)) return undefined;
  // The page names a body for what follows it too: a click on text the body does not hold searches for it.
  if (path.length === 1 && path[0] === 'body') {
    if (read === undefined) return undefined;
    const body = getPath(read.value, ['body']);
    if (
      read.tree.body !== undefined &&
      typeof body === 'string' &&
      text !== undefined &&
      hasWords(text) &&
      !bodyHolds(body, text)
    )
      return undefined;
  }
  const known = read ?? unread(document, path, entries);
  return known && fieldLabelOf(known, path, labels);
}
