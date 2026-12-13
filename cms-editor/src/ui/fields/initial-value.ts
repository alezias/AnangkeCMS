// The value a new row or a new block starts from, by the kind of its node (WORKPLAN 3.4b, 3.4c, 3.4e). Pure.
import type { FieldNode, JsonType } from 'cms-contract';
import { isRefusedKey } from '../../model/paths.ts';

/** The value a new row of this node starts from: empty for text and dates, zero, false, the first option of an enum, and
 *  for a json field the empty value of its JSON type (3.4e). */
export function initialValue(node: FieldNode): unknown {
  switch (node.kind) {
    case 'group':
      return node.inferred === true ? startOfInferred(node.fields) : {};
    case 'list':
      return [];
    case 'boolean':
      return false;
    case 'number':
      return 0;
    case 'enum':
      return node.options[0] ?? '';
    case 'json':
      return startOfJson(node.jsonType);
    case 'union':
      return null;
    default:
      return '';
  }
}

/** The value a new item of an inferred group starts from: each field at the empty value of its kind (3.10b). A field that
 *  stayed json (its values had no one kind) is left out. */
function startOfInferred(fields: readonly FieldNode[]): unknown {
  return Object.fromEntries(
    fields.flatMap((field) =>
      field.key === undefined ||
      field.kind === 'json' ||
      isRefusedKey(field.key)
        ? []
        : [[field.key, initialValue(field)]],
    ),
  );
}

/** The value a json field of this JSON type starts from. A field whose schema names no single type starts at null. */
function startOfJson(type: JsonType | undefined): unknown {
  switch (type) {
    case 'object':
      return {};
    case 'array':
      return [];
    case 'string':
      return '';
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return false;
    case undefined:
      return null;
  }
}
