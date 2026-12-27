// What a value still misses: the required fields that are empty, and the lists under their minimum. The form's marks and
// counts, and Save's own refusal, all read it, so they cannot disagree. Keys come from the site's content, so only an own
// property counts. Pure.
import {
  branchOf,
  type FieldNode,
  type FieldSegment,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import { isUnsavedAdd } from './add-numbers.ts';
import { sameValue } from './draft-store.ts';
import {
  isEmptyValue,
  isMissingRequired,
  isRemovable,
} from './field-values.ts';
import { keyOf, startOf, startOfFields } from './new-block.ts';

type Path = readonly FieldSegment[];

/** A list's item as a field of its own: an item that the site refuses empty (an image, a reference, a date, a number, a
 *  text with a rule) is required, as a field is. */
export function asItem(item: FieldNode): FieldNode {
  const needed =
    item.kind === 'image' ||
    item.kind === 'reference' ||
    item.kind === 'date' ||
    (item.kind === 'number' && item.inferred !== true) ||
    ((item.kind === 'string' ||
      item.kind === 'text' ||
      item.kind === 'markdown') &&
      Boolean(item.minLength || item.format || item.pattern));
  return needed ? { ...item, required: true } : item;
}

/** The places at and under this field that are still to fill in. `short` counts a list under its minimum too; without it
 *  only empty required fields count, which is what Save refuses before it asks the site. */
export function missingIn(
  node: FieldNode,
  value: unknown,
  path: Path,
  short: boolean,
): Path[] {
  const own =
    node.required === true && isMissingRequired(node, value) ? [path] : [];
  if (node.kind === 'group') {
    // An optional group with no value is absent, and null satisfies a nullable group as a whole.
    if (
      (node.required !== true && isEmptyValue(value)) ||
      (node.nullable === true && value === null)
    )
      return own;
    return [...own, ...inFields(node.fields, value, path, short)];
  }
  if (node.kind === 'union') {
    const branch = branchOf(node, value);
    return branch === undefined
      ? own
      : [...own, ...inFields(branch.fields, value, path, short)];
  }
  if (node.kind !== 'list' || !Array.isArray(value)) return own;
  const item = asItem(node.item);
  return [
    ...own,
    ...(short && value.length < (node.minItems ?? 0) ? [path] : []),
    ...value.flatMap((entry, index) =>
      missingIn(item, entry, [...path, index], short),
    ),
  ];
}

function inFields(
  fields: readonly FieldNode[],
  value: unknown,
  path: Path,
  short: boolean,
): Path[] {
  return fields.flatMap((child) => {
    const key = keyOf(child);
    // A refused key is shown read-only and not marked, so it cannot block a save either.
    if (child.hidden || isRefusedKey(key)) return [];
    return missingIn(child, read(value, key), [...path, key], short);
  });
}

/** The empty required fields of a document, by their paths in its value: `data` is under `prefix`, the body at `body`. A
 *  document edited as one json field has none. */
export function missingFields(
  tree: FieldTree,
  data: unknown,
  body: unknown,
  prefix: Path,
): Path[] {
  if (tree.fields.length === 1 && tree.fields[0]?.key === undefined) return [];
  return [
    ...inFields(tree.fields, data, prefix, false),
    ...(tree.body === undefined
      ? []
      : missingIn(tree.body, body, ['body'], false)),
  ];
}

/** For each row of a list, the row of the saved list it came from, or undefined for a row added since. A row that Add made
 *  and no save has stored is never paired, unless the whole list is the saved one; the other rows are told by their values.
 *  Editing or clearing the fields of a saved row never makes it an added one; where the values cannot tell the two apart, it is the saved one.
 *  A row equal to a saved one is that one, then one that shares a value with it (for a row of one value: any saved row, once
 *  it holds text); a value that Add would have given says nothing, unless the row holds something wherever the saved one
 *  did. A row still untold is the saved row at its own place, else any that is left, unless it stands where Add puts rows:
 *  after the last row that is told, in a list that has not become shorter. `item` is the list's item node. */
export function savedRowsOf(
  rows: readonly unknown[],
  saved: unknown,
  item?: FieldNode,
): unknown[] {
  const equal = sameValue(rows, saved);
  const added = (index: number) => !equal && isUnsavedAdd(rows, index);
  const found = pairedByValue(
    rows.filter((_, index) => !added(index)),
    saved,
    item,
  );
  return rows.map((_, index) => (added(index) ? undefined : found.shift()));
}

/** The pairs of `savedRowsOf` by values alone. */
function pairedByValue(
  rows: readonly unknown[],
  saved: unknown,
  item?: FieldNode,
): unknown[] {
  const left: unknown[] = Array.isArray(saved) ? [...saved] : [];
  const take = (matches: (row: unknown) => boolean): unknown => {
    const at = left.findIndex(matches);
    return at === -1 ? undefined : left.splice(at, 1)[0];
  };
  const same = rows.map((row) => take((old) => sameValue(old, row)));
  const paired = rows.map(
    (row, index) => same[index] ?? take((old) => kept(row, old, item)),
  );
  if (!Array.isArray(saved)) return paired;
  const end =
    rows.length < saved.length
      ? rows.length
      : paired.findLastIndex((found) => found !== undefined);
  const placed = paired.map(
    (found, index) =>
      found ??
      take((old) => old === saved[index] && kept(rows[index], old, item, true)),
  );
  return placed.map(
    (found, index) =>
      found ??
      (index < end
        ? take((old) => kept(rows[index], old, item, true))
        : undefined),
  );
}

/** Whether `row` can be `old` edited: by a value the two share, or with `byPlace` whatever it holds. */
function kept(
  row: unknown,
  old: unknown,
  item?: FieldNode,
  byPlace?: boolean,
): boolean {
  if (typeof row !== 'object' || row === null)
    return row !== '' && typeof row === typeof old;
  const type = item?.kind === 'union' ? item.discriminator : undefined;
  if (type !== undefined && read(row, type) !== read(old, type)) return false;
  // No edit takes out a switch, a hidden field or a key the schema does not name, among others: a row that lacks one
  // that the saved row has is not that row.
  const fields =
    item?.kind === 'union'
      ? branchOf(item, row)?.fields
      : item?.kind === 'group'
        ? item.fields
        : undefined;
  if (
    fields &&
    Object.keys((old ?? {}) as object).some(
      (key) =>
        !Object.hasOwn(row, key) &&
        !fields.some(
          (field) =>
            field.key === key &&
            !field.hidden &&
            field.kind !== 'boolean' &&
            isRemovable(field),
        ),
    )
  )
    return false;
  if (byPlace) return true;
  const held = Object.entries((old ?? {}) as object).filter(
    ([key, value]) => key !== type && !isEmptyValue(value),
  );
  const full = held.every(([key]) => !isEmptyValue(read(row, key)));
  // What Add gives a row. A block's type is not among the values compared.
  const start = full
    ? undefined
    : item?.kind === 'union'
      ? startOfFields(fields ?? [])
      : item && startOf(item);
  return held.some(
    ([key, value]) =>
      sameValue(value, read(row, key)) &&
      (full || !sameValue(value, read(start, key))),
  );
}

function read(value: unknown, key: string): unknown {
  return typeof value === 'object' &&
    value !== null &&
    Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
