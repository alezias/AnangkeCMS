// A value as the form shows it in its field, on one line: for the tag the preview draws on a setting and for the other
// version of a field that two changes touched. Pure.
import type { FieldNode } from 'cms-contract';
import { dateInputOf } from './date-value.ts';
import { fileNameOf } from './public-images.ts';
import { referenceIdOf } from './reference-choices.ts';

/** The text of a value in the field of this node: '' for an empty one, undefined for one the form has no line for (a list, a
 *  group, a block or an object). A switch reads as `words`, a reference as the name of its document, or its id while the name
 *  is not known, a date as its input shows it and an image by its file name. */
export function formTextOf(
  node: FieldNode | undefined,
  value: unknown,
  words: { readonly yes: string; readonly no: string },
  nameOf?: (key: string) => string | undefined,
): string | undefined {
  const kind = node?.kind;
  if (kind === 'list' || kind === 'group' || kind === 'union') return undefined;
  if (value === undefined || value === null || value === '') return '';
  if (node?.kind === 'reference') {
    const id = referenceIdOf(value);
    return id === undefined
      ? undefined
      : (nameOf?.(`${node.collection}/${id}`) ?? id);
  }
  if (kind === 'json') return JSON.stringify(value);
  if (typeof value === 'boolean') return words[value ? 'yes' : 'no'];
  if (typeof value === 'object') return undefined;
  let text = String(value);
  // The text of a date input, which the form of the value decides.
  if (kind === 'date')
    text = dateInputOf(value, false).input.replace('T', ' ') || text;
  if (kind === 'image' || (node?.kind === 'string' && node.publicImage))
    text = fileNameOf(text);
  return text;
}
