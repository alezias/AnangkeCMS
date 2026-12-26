// The title of a list row: the first text its item holds, so a collapsed row says which item it is. Pure. The values come from
// the site's content, so keys are looked up as own properties only.

import {
  branchOf,
  type FieldNode,
  readableLabel,
  type UnionBranch,
} from 'cms-contract';

/** The longest title: a longer text is cut, so a row never puts a whole paragraph in the page. The stylesheet folds the rest. */
const TITLE_LENGTH = 120;

/** Whether an item is drawn as a row with a header and a body: it holds fields of its own. A list item of one value is
 *  edited in place. */
export function hasRowBody(item: FieldNode): boolean {
  return item.kind === 'group' || item.kind === 'union';
}

/** Whether an item of one value is drawn by a field frame, which draws the buttons of its row at its end. Every scalar kind is;
 *  a list is drawn by the form itself, with no frame, so its row draws the buttons beside it. */
export function hasFieldFrame(item: FieldNode): boolean {
  return !hasRowBody(item) && item.kind !== 'list';
}

/** The tag of a block: the words its add button shows, its title when it has one, else its type's name as words. Undefined
 *  when there is no block, or no words for it. */
export function blockTagOf(
  branch: UnionBranch | undefined,
): string | undefined {
  if (branch === undefined) return undefined;
  const title = branch.title?.trim() ?? '';
  const words = title === '' ? readableLabel(branch.type) : title;
  return words === '' ? undefined : words;
}

/** Whether two names read the same, ignoring case and accents. */
export function sameNameOf(a: string, b: string): boolean {
  return fold(a) === fold(b);
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/** The last part of a path or an address: an image shows as its file name. */
function fileNameOf(path: string): string {
  return path.split(/[/\\]/).findLast((part) => part !== '') ?? '';
}

/** The first line of a text that is not blank, cut to the title length. */
function firstLineOf(text: string): string {
  const line = text.split(/\r?\n/).find((part) => part.trim() !== '') ?? '';
  return line.trim().slice(0, TITLE_LENGTH);
}

/** The text a field gives a title: a string or a text its first line, an image its file name; no other kind has one. */
function textOf(node: FieldNode, value: unknown): string {
  if (typeof value !== 'string') return '';
  if (node.kind === 'image' || (node.kind === 'string' && node.publicImage))
    return fileNameOf(value).slice(0, TITLE_LENGTH);
  return node.kind === 'string' || node.kind === 'text'
    ? firstLineOf(value)
    : '';
}

/** The first title among fields, in the schema's order. A group is searched where it stands; a list is not. */
function firstTitleIn(fields: readonly FieldNode[], value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return '';
  for (const field of fields) {
    if (field.hidden || field.key === undefined) continue;
    const at = Object.hasOwn(value, field.key)
      ? (value as Record<string, unknown>)[field.key]
      : undefined;
    const title =
      field.kind === 'group'
        ? firstTitleIn(field.fields, at)
        : textOf(field, at);
    if (title !== '') return title;
  }
  return '';
}

/** The title of the row that holds `value`, an item of the node `item`: the first non-empty string field in the schema's
 *  order (a block's own fields, for a union); an image path is its file name. Empty when the item holds no such text, and
 *  the row then shows its position. */
export function rowTitleOf(item: FieldNode, value: unknown): string {
  if (item.kind === 'group') return firstTitleIn(item.fields, value);
  if (item.kind !== 'union') return '';
  const branch = branchOf(item, value);
  return branch === undefined ? '' : firstTitleIn(branch.fields, value);
}

/** The name of the row that holds `value` at `position` (1-based) of a list: its title, else the words of its block, else
 *  the position's name from `itemTitle`. The form draws the same name on the row. */
export function rowNameOf(
  item: FieldNode,
  value: unknown,
  position: number,
  itemTitle: (position: number) => string,
): string {
  const title = rowTitleOf(item, value);
  if (title !== '') return title;
  const tag =
    item.kind === 'union' ? blockTagOf(branchOf(item, value)) : undefined;
  return tag ?? itemTitle(position);
}
