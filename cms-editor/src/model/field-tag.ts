// The text of the tag that the preview draws on the outline of a field with no position of its own (`preview:highlight`):
// the field's label and its value as the form shows them, the value cut at 40 characters.
import type { FieldNode } from 'cms-contract';
import { referenceIdOf } from './reference-choices.ts';

/** Whether a field's tag may stand alone on the corner of the preview, for a field with no place on the page: not an
 *  image, which the page can show without the preview knowing where, nor a body (a Markdown field). */
export function standsAloneOf(node: FieldNode): boolean {
  return (
    node.kind !== 'image' &&
    node.kind !== 'markdown' &&
    !(node.kind === 'string' && node.publicImage === true)
  );
}

/** The text of a field's tag for a value: the label, then the value after a colon, an empty value leaving the label alone.
 *  A switch reads as its yes or no in lower case; a reference as the name of its document, or its id while the name is not
 *  known; a text or a number as it is. A value longer than 40 characters, counted as characters, not UTF-16 units, is cut
 *  to 40 and ends with an ellipsis; the label is never cut. */
export function tagTextOf(
  node: FieldNode,
  value: unknown,
  words: { readonly yes: string; readonly no: string },
  nameOf?: (key: string) => string | undefined,
): string {
  const shown = shownOf(node, value, words, nameOf);
  if (shown === '') return node.label;
  const characters = [...shown];
  const cut =
    characters.length > 40 ? `${characters.slice(0, 40).join('')}…` : shown;
  return `${node.label}: ${cut}`;
}

function shownOf(
  node: FieldNode,
  value: unknown,
  words: { readonly yes: string; readonly no: string },
  nameOf?: (key: string) => string | undefined,
): string {
  if (node.kind === 'boolean') {
    if (value === true) return words.yes.toLowerCase();
    return value === false || node.nullable !== true
      ? words.no.toLowerCase()
      : '';
  }
  if (node.kind === 'reference') {
    const id = referenceIdOf(value) ?? '';
    return id === '' ? '' : (nameOf?.(`${node.collection}/${id}`) ?? id);
  }
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}
