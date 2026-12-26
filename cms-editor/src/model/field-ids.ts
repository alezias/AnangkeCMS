// The ids of the form's controls, from a field's place in the document. One place builds every id, and
// every lookup of one (the focus of a new block, `reveal`) uses the same functions, so a key that needs encoding is found.
// Pure.

import type { FieldSegment } from 'cms-contract';

/** A key or path for an id: URI-encoded, with the hyphen too, since the hyphen joins the parts of an id. */
function encodeKey(text: string): string {
  return encodeURIComponent(text).replaceAll('-', '%2D');
}

/** The id of a field's control, from its path: unique in the form, and a valid id for any key. */
export function idOf(path: string): string {
  return `field-${encodeKey(path)}`;
}

/** The id of a list row: its list's id and the row's position. Every row id, and every lookup of one, uses this. */
export function idOfRow(list: string, index: number): string {
  return `${list}-${index}`;
}

/** The id of the body of a list row (the element its toggle controls): the row's id and `%body`. A `%` in an id is always the
 *  start of two hex digits (every key is URI-encoded), and `bo` is not two, so no field has this id. */
export function idOfRowBody(row: string): string {
  return `${row}%body`;
}

/** The id of a child field: the parent's id, and the child's key encoded (the parent's id is encoded already; a hyphen in a
 *  key is encoded too, so a key like `a-b` cannot take the id of `a` and `b`). Every child id, and every lookup of one (the
 *  focus of a new block), uses this, so a key that needs encoding is found. */
export function idOfChild(parent: string, key: string): string {
  return `${parent}-${encodeKey(key)}`;
}

/** The id of the field at a segment path: the first segment is a top-level key, a number then names a row, a string a child.
 *  The empty path (a document edited as one field) has the id of the empty key. */
export function idOfPath(path: readonly FieldSegment[]): string {
  const [first, ...rest] = path;
  const top = idOf(first === undefined ? '' : String(first));
  return rest.reduce<string>(
    (id, segment) =>
      typeof segment === 'number'
        ? idOfRow(id, segment)
        : idOfChild(id, segment),
    top,
  );
}

/** The id of the Markdown body's control. Every id of a path starts with `field-`, so no key has this one. */
export function idOfBody(): string {
  return 'body-field';
}

/** The id of the help text under a field's label (or a group's heading): the field's id and `%help`. `he` is not two hex digits,
 *  so no encoded key has this id. A control names it in `aria-describedby`. */
export function idOfDescription(field: string): string {
  return `${field}%help`;
}

/** The id of the help text of a list of simple values' item, drawn once under the list's own: the list's id and `%item`. `it`
 *  is not two hex digits, so no encoded key has this id. */
export function idOfItemDescription(list: string): string {
  return `${list}%item`;
}

/** The id of the help text of a union's chosen block (its branch's description), beside the union field's own: the field's id
 *  and `%block`. `bl` is not two hex digits, so no encoded key has this id. */
export function idOfBlockDescription(field: string): string {
  return `${field}%block`;
}
