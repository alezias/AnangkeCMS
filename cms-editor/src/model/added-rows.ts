// The list items added since the last save, at any depth, with what each still misses: the same rows and counts that the
// form's chips say, for the preview to mark. Keys come from the site's content, so only an own property counts. Pure.
import {
  branchOf,
  type FieldNode,
  type FieldSegment,
  isRefusedKey,
} from 'cms-contract';
import { asItem, missingIn, savedRowsOf } from './missing.ts';
import { getPath } from './paths.ts';
import { hasRowBody } from './row-title.ts';

export interface AddedRow {
  /** Its path in the draft. */
  readonly at: readonly FieldSegment[];
  /** The list's item node, the row's value, its place (the first is 1) and the list's length: what names it. */
  readonly item: FieldNode;
  readonly value: unknown;
  readonly position: number;
  readonly count: number;
  /** The number of fields to fill in. */
  readonly missing: number;
  /** It has no tag: it is inside something added, whose tag covers it, or it is one value, which has no chip. */
  readonly plain: boolean;
}

/** The added rows under these fields of a value that is at `path` in the draft. `saved` is the value as it was saved;
 *  undefined for a new document, where every row is inside something added. */
export function addedRowsOf(
  fields: readonly FieldNode[],
  value: unknown,
  saved: unknown,
  path: readonly FieldSegment[],
): AddedRow[] {
  return inFields(fields, value, saved, path, saved === undefined);
}

function inFields(
  fields: readonly FieldNode[],
  value: unknown,
  saved: unknown,
  path: readonly FieldSegment[],
  nested: boolean,
): AddedRow[] {
  return fields.flatMap((field) => {
    const { key } = field;
    // A document edited as one json field is one node with no key: it has no rows of its own.
    return key === undefined || field.hidden || isRefusedKey(key)
      ? []
      : inNode(
          field,
          getPath(value, [key]),
          getPath(saved, [key]),
          [...path, key],
          nested,
        );
  });
}

function inNode(
  node: FieldNode,
  value: unknown,
  saved: unknown,
  path: readonly FieldSegment[],
  nested: boolean,
): AddedRow[] {
  const fields =
    node.kind === 'group'
      ? node.fields
      : node.kind === 'union'
        ? branchOf(node, value)?.fields
        : undefined;
  if (fields) return inFields(fields, value, saved, path, nested);
  if (node.kind !== 'list' || !Array.isArray(value)) return [];
  const { item } = node;
  const before = savedRowsOf(value, saved, item);
  return value.flatMap((row, index) => {
    const at = [...path, index];
    const added = before[index] === undefined;
    const inside = inNode(item, row, before[index], at, nested || added);
    if (!added) return inside;
    const missing = missingIn(asItem(item), row, [], true).length;
    const plain = nested || !hasRowBody(item);
    return [
      {
        at,
        item,
        value: row,
        position: index + 1,
        count: value.length,
        missing,
        plain,
      },
      ...inside,
    ];
  });
}
