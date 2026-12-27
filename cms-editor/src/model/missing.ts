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
import { sameValue } from './draft-store.ts';
import { isEmptyValue, isMissingRequired } from './field-values.ts';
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

/** For each row of a list, the row of the saved list it came from, or undefined for a row added since. A row that is equal
 *  to a saved one is that one. An edited row is the saved row it still shares a value with (for a row of one value: any saved
 *  row, once it holds text); a value that Add would have given it says nothing, unless the row holds something wherever the
 *  saved one did. A row of fields whose every value was changed is the saved row at its own place, if it holds something
 *  wherever that one did and the list has not become shorter: rows are added at its end. `item` is the list's item node. */
export function savedRowsOf(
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
  if (!Array.isArray(saved) || rows.length < saved.length) return paired;
  return paired.map((found, index) => {
    const old: unknown = saved[index];
    return (
      found ??
      (left.includes(old) && kept(rows[index], old, item, true)
        ? take((other) => other === old)
        : undefined)
    );
  });
}

/** Whether `row` can be `old` edited, by a value the two share, or with `atPlace` by what the row holds alone. */
function kept(
  row: unknown,
  old: unknown,
  item?: FieldNode,
  atPlace?: boolean,
): boolean {
  if (typeof row !== 'object' || row === null)
    return row !== '' && typeof row === typeof old;
  const type = item?.kind === 'union' ? item.discriminator : undefined;
  if (type !== undefined && read(row, type) !== read(old, type)) return false;
  const held = Object.entries((old ?? {}) as object).filter(
    ([key, value]) => key !== type && !isEmptyValue(value),
  );
  const full = held.every(([key]) => !isEmptyValue(read(row, key)));
  if (atPlace) return full;
  // What Add gives a row. A block's type is not among the values compared.
  const start = full
    ? undefined
    : item?.kind === 'union'
      ? startOfFields(branchOf(item, row)?.fields ?? [])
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
