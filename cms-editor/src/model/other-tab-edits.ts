// The documents another tab has written while this tab holds them dirty. The flag is a notice, not a lock: both tabs
// keep editing, and the last tab to write wins. A flag ends when this tab's copy stops being dirty (saved, discarded or
// deleted), because then there is no local edit left for the notice to warn about.

import { effect, type ReadonlySignal, signal } from '@preact/signals';
import { editedInAnotherTab } from './other-tab.ts';

/** What the flags read: the site, the window whose storage events come from other tabs, and this tab's dirty documents. */
export interface OtherTabEditsDeps {
  readonly site: string;
  readonly target: EventTarget;
  /** The keys of the documents this tab holds dirty. A change clears the flag of each flagged document that is no longer dirty. */
  readonly dirtyKeys: ReadonlySignal<readonly string[]>;
}

export interface OtherTabEdits {
  /** Whether a document is flagged. It reads the flagged set, so a component that calls it renders again when a flag changes. */
  has(documentKey: string): boolean;
  /** Flags a document as edited in another tab. Ignored when no document is named (undefined), or when this tab does not hold it dirty. */
  flag(documentKey: string | undefined): void;
  /** Drops a document's flag. */
  clear(documentKey: string): void;
}

/** Flags the documents that another tab writes while this tab holds them dirty, and drops each flag when its document
 *  stops being dirty here. Storage events come only from other tabs, so this tab's own writes never flag. The listener
 *  stays on `target` until the page closes; the page has no teardown that would remove it. */
export function createOtherTabEdits(deps: OtherTabEditsDeps): OtherTabEdits {
  const { site, target, dirtyKeys } = deps;
  const flagged = signal<ReadonlySet<string>>(new Set());

  const has = (documentKey: string): boolean => flagged.value.has(documentKey);

  const flag = (documentKey: string | undefined): void => {
    if (documentKey === undefined) return;
    if (flagged.peek().has(documentKey)) return;
    if (!dirtyKeys.peek().includes(documentKey)) return;
    flagged.value = new Set([...flagged.peek(), documentKey]);
  };

  const clear = (documentKey: string): void => {
    if (!flagged.peek().has(documentKey)) return;
    flagged.value = new Set(
      [...flagged.peek()].filter((key) => key !== documentKey),
    );
  };

  // Runs at once and after each change of the dirty keys. It reads the flagged set with peek, so it does not subscribe
  // to the set it clears from.
  effect(() => {
    const dirty = dirtyKeys.value;
    for (const key of flagged.peek()) if (!dirty.includes(key)) clear(key);
  });

  // A storage event names a key, not an event type: `editedInAnotherTab` checks the key only, so a removal in the other
  // tab (its draft saved or discarded) flags the same way a write does.
  const onStorage = (event: StorageEvent): void => {
    flag(editedInAnotherTab(event, site, dirtyKeys.peek()));
  };
  target.addEventListener('storage', onStorage as EventListener);

  return { has, flag, clear };
}
