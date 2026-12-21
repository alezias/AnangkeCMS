// The text of a list's add button. An item with its own label (its schema title) is named by it: "Add feature". An item
// without one takes the list's label: "Add to Features". The label is never a singular made up from the key.
import type { Strings } from '../strings/strings.ts';

/** A title in the middle of a sentence: its first letter in lower case, unless it starts with an acronym ("FAQ" stays). */
export function lowerInitial(text: string): string {
  if (/^\p{Lu}\p{Lu}/u.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** The add button's text for a list: the item's own label when it has one, else the list's label. */
export function addItemLabelOf(
  strings: Pick<Strings, 'addListItem' | 'addTitledItem'>,
  listLabel: string,
  itemLabel: string | undefined,
): string {
  return itemLabel === undefined
    ? strings.addListItem(listLabel)
    : strings.addTitledItem(lowerInitial(itemLabel));
}
