// The name of a list row: the title its item holds, so a collapsed row says which item it is. Pure. The values come from the
// site's content, so keys are looked up as own properties only.

import {
  branchOf,
  type FieldNode,
  readableLabel,
  type UnionBranch,
} from 'cms-contract';

/** The longest title: a longer text is cut, so a row never puts a whole paragraph in the page. The stylesheet folds the rest. */
const TITLE_LENGTH = 120;

/** The fields of an item that name it, the best first. A small line above the title often comes first in a schema, so these
 *  are looked for before the first text. */
const TITLE_KEYS = ['title', 'headline', 'heading', 'name'] as const;

/** A file name that says nothing to a reader: a long hash, a shorter one with digits and letters mixed, or a UUID. */
const HASH_NAME =
  /^(?:[0-9a-f]{16,}|(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{8,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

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

/** The last part of a path or an address: an image shows as its file name. Empty for a name that is only a hash. */
function fileNameOf(path: string): string {
  const name = path.split(/[/\\]/).findLast((part) => part !== '') ?? '';
  return HASH_NAME.test(name.replace(/\.[^.]*$/, '')) ? '' : name;
}

/** The first line of a text that is not blank, cut to the title length. */
function firstLineOf(text: string): string {
  const line = text.split(/\r?\n/).find((part) => part.trim() !== '') ?? '';
  return line.trim().slice(0, TITLE_LENGTH);
}

function isImage(node: FieldNode): boolean {
  return (
    node.kind === 'image' ||
    (node.kind === 'string' && node.publicImage === true)
  );
}

/** The title a field's text gives: the first line of a string or of a text. An image is no text. */
function textOf(node: FieldNode, value: unknown): string {
  if (typeof value !== 'string' || isImage(node)) return '';
  return node.kind === 'string' || node.kind === 'text'
    ? firstLineOf(value)
    : '';
}

/** The title an image gives: its file name. */
function imageNameOf(node: FieldNode, value: unknown): string {
  return typeof value === 'string' && isImage(node)
    ? fileNameOf(value).slice(0, TITLE_LENGTH)
    : '';
}

/** The object a value is, or undefined: only an object holds fields. */
function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The value of a field in an object, read as an own property. */
function valueAt(object: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

/** The first title `titleOf` finds among fields, in the schema's order. A group is searched where it stands; a list is not. */
function firstTitleIn(
  fields: readonly FieldNode[],
  value: unknown,
  titleOf: (node: FieldNode, value: unknown) => string,
): string {
  const object = objectOf(value);
  if (object === undefined) return '';
  for (const field of fields) {
    if (field.hidden || field.key === undefined) continue;
    const at = valueAt(object, field.key);
    const title =
      field.kind === 'group'
        ? firstTitleIn(field.fields, at, titleOf)
        : titleOf(field, at);
    if (title !== '') return title;
  }
  return '';
}

/** The title among an item's fields: its own naming field, else its first text, else the file name of its first image. */
function titleIn(fields: readonly FieldNode[], value: unknown): string {
  const object = objectOf(value);
  if (object === undefined) return '';
  for (const key of TITLE_KEYS) {
    const field = fields.find((one) => one.key === key && !one.hidden);
    const title =
      field === undefined ? '' : textOf(field, valueAt(object, key));
    if (title !== '') return title;
  }
  return (
    firstTitleIn(fields, value, textOf) ||
    firstTitleIn(fields, value, imageNameOf)
  );
}

/** The title of the row that holds `value`, an item of the node `item` (a block's own fields, for a union). Empty when the
 *  item holds no text and no image with a readable name, and the row is then named after the item or by its position. */
export function rowTitleOf(item: FieldNode, value: unknown): string {
  if (item.kind === 'group') return titleIn(item.fields, value);
  if (item.kind !== 'union') return '';
  const branch = branchOf(item, value);
  return branch === undefined ? '' : titleIn(branch.fields, value);
}

/** The number of rows of the list a row is in, read from the list's value. */
export function rowCountOf(list: unknown): number {
  return Array.isArray(list) ? list.length : 1;
}

/** The name of a row that nothing else names, at `position` (1-based) of a list of `count` rows: the label the schema gives
 *  its item, numbered when there are several, else the position's name from `itemTitle`. */
export function positionNameOf(
  item: FieldNode,
  position: number,
  count: number,
  itemTitle: (position: number) => string,
): string {
  if (item.named !== true) return itemTitle(position);
  return count === 1 ? item.label : `${item.label} ${position}`;
}

/** The name of the row that holds `value` at `position` (1-based) of a list of `count` rows: its title, else the words of
 *  its block, else `positionNameOf`. The form draws the same name on the row. */
export function rowNameOf(
  item: FieldNode,
  value: unknown,
  position: number,
  count: number,
  itemTitle: (position: number) => string,
): string {
  const title = rowTitleOf(item, value);
  if (title !== '') return title;
  const tag =
    item.kind === 'union' ? blockTagOf(branchOf(item, value)) : undefined;
  return tag ?? positionNameOf(item, position, count, itemTitle);
}
