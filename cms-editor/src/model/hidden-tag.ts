// The "Hidden" tag of a document's row: on for a document the site hides. A document with an unsaved draft is read from the
// draft, so the tag follows the switch at once; any other from its list item, which the server computed from the saved value.
// Each document has one signal, which changes only when its answer does, so a keystroke does not draw the rows again.
import { computed, type ReadonlySignal } from '@preact/signals';
import {
  collectionOfKey,
  type DocumentListItem,
  isHidden,
  type SchemaBody,
  visibilityOf,
} from 'cms-contract';
import type { DraftStore } from './draft-store.ts';
import { dataOf, isMarkdown } from './field-values.ts';

export interface HiddenTagDeps {
  /** The list item of a document, as the names have it. Reading it inside a render subscribes the render. */
  readonly itemOf: (key: string) => DocumentListItem | undefined;
  /** The schema's collections by name, which hold each collection's switch. */
  readonly entries: ReadonlySignal<
    ReadonlyMap<string, SchemaBody['collections'][number]>
  >;
  readonly drafts: Pick<DraftStore, 'entry' | 'dirtyKeysChanged'>;
}

/** A function from a document's key to its tag's signal. The signal is made once per key. */
export function createHiddenTags(
  deps: HiddenTagDeps,
): (key: string) => ReadonlySignal<boolean> {
  const tags = new Map<string, ReadonlySignal<boolean>>();
  return (key) => {
    let tag = tags.get(key);
    if (tag === undefined) {
      tag = computed(() => isHiddenNow(deps, key));
      tags.set(key, tag);
    }
    return tag;
  };
}

function isHiddenNow(deps: HiddenTagDeps, key: string): boolean {
  // A document that becomes dirty is read from its draft; the dirty set is the signal that says it did.
  deps.drafts.dirtyKeysChanged().value;
  const item = deps.itemOf(key);
  const draft = deps.drafts.entry(key)?.value;
  if (draft === undefined || !draft.dirty || item === undefined)
    return item?.hidden === true;
  const collection = collectionOfKey(key);
  if (collection === undefined) return false;
  const data = dataOf(isMarkdown(item.format), draft.value);
  const rule = visibilityOf(deps.entries.value.get(collection), data);
  return rule !== undefined && isHidden(rule, data);
}
