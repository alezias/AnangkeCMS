// What the preview shows in place of what a new element still misses. The samples are only ever in the copy that the preview
// is sent, never in the draft. Keys come from the site's content, so they are read by `getPath`. Pure.
import {
  branchOf,
  type FieldNode,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import { isEmptyValue } from './field-values.ts';
import { savedRowsOf } from './missing.ts';
import { keyOf } from './new-block.ts';
import { getPath } from './paths.ts';

/** The id of a document of a collection, for an empty reference to it. */
type FirstOf = (collection: string) => string;

/** The sample of one empty value. An image has none: the preview draws its own placeholder. */
function sampleOf(node: FieldNode, firstOf: FirstOf): unknown {
  switch (node.kind) {
    case 'string':
    case 'text':
    case 'markdown': {
      if (node.kind === 'string' && node.publicImage) return '';
      if (node.format === 'uri') return 'https://example.com';
      if (node.format === 'email') return 'name@example.com';
      const { label, minLength = 0, maxLength } = node;
      return label.padEnd(minLength, ` ${label}`).slice(0, maxLength);
    }
    case 'number': {
      const { minimum, exclusiveMinimum: over } = node;
      const { maximum = 1, exclusiveMaximum = 2 } = node;
      return (
        minimum ??
        (over === undefined
          ? Math.min(1, maximum, exclusiveMaximum - 1)
          : over + 1)
      );
    }
    case 'enum':
      return node.options[0];
    case 'date':
      return (
        new Date().toISOString().slice(0, 10) +
        (node.dateTime ? 'T00:00:00Z' : '')
      );
    case 'boolean':
      return false;
    case 'reference':
      return firstOf(node.collection);
    default:
      return '';
  }
}

/** The value with a sample in each empty required field of what is new in it: `added` says that all of it is; else the
 *  rows that `saved` lacks are. */
function filled(
  node: FieldNode,
  value: unknown,
  saved: unknown,
  added: boolean,
  firstOf: FirstOf,
): unknown {
  if (value === null && node.nullable) return value;
  switch (node.kind) {
    case 'group':
      return filledFields(node.fields, value, saved, added, firstOf);
    case 'union': {
      const block =
        added && isEmptyValue(value)
          ? { [node.discriminator]: node.branches[0]?.type }
          : value;
      const branch = branchOf(node, block);
      return branch === undefined
        ? value
        : filledFields(branch.fields, block, saved, added, firstOf);
    }
    case 'list': {
      if (!added && !Array.isArray(value)) return value;
      const rows: readonly unknown[] = Array.isArray(value) ? value : [];
      const { item } = node;
      // The list itself, not a copy: the rows that Add made are kept by it.
      const before = savedRowsOf(rows, saved, item);
      const all = [...rows];
      while (added && all.length < (node.minItems ?? 0)) all.push(undefined);
      return all.map((row, index) =>
        filled(
          item,
          row,
          before[index],
          added || before[index] === undefined,
          firstOf,
        ),
      );
    }
    case 'json':
      return value;
    default:
      return added && isEmptyValue(value) ? sampleOf(node, firstOf) : value;
  }
}

function filledFields(
  fields: readonly FieldNode[],
  value: unknown,
  saved: unknown,
  added: boolean,
  firstOf: FirstOf,
): unknown {
  if (typeof value !== 'object' && !(added && isEmptyValue(value)))
    return value;
  return {
    ...(value as object | undefined),
    ...Object.fromEntries(
      fields.flatMap((child) => {
        const key = keyOf(child);
        const held = getPath(value, [key]);
        // An empty optional field misses nothing, and an emptied field of an old element is shown empty.
        return isRefusedKey(key) ||
          (isEmptyValue(held) && !(added && child.required))
          ? []
          : [[key, filled(child, held, getPath(saved, [key]), added, firstOf)]];
      }),
    ),
  };
}

/** The data of a document as the preview is sent it. `saved` is undefined for a document that was never saved: all of it
 *  is new. A document edited as one json field is sent as it is. */
export function withSamples(
  tree: FieldTree,
  data: unknown,
  saved: unknown,
  firstOf: FirstOf,
): unknown {
  return tree.fields.some((field) => field.key === undefined)
    ? data
    : filledFields(tree.fields, data, saved, saved === undefined, firstOf);
}
