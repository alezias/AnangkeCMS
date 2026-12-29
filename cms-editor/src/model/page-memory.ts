// The pages of the open document: which page is its own, and which page the person was on while the document is open, where
// the back button returns. Paths are without the site's base. Pure.
import { samePage } from './page-owner.ts';
import { pagePathOfKey } from './permalink.ts';

/** What is remembered of the open document. */
export interface PageMemory {
  readonly key: string;
  /** The open the memory was last read in. */
  readonly opened: number | undefined;
  /** The page the preview was on when the document opened; undefined once forgotten. */
  readonly from: string | undefined;
}

/** A document's own page: the address the settings file names it for first, else what its permalink gives. */
export function ownPagePathOf(
  key: string,
  named: ReadonlyMap<string, string>,
  permalinks: ReadonlyMap<string, string>,
): string | undefined {
  return (
    [...named].find(([, document]) => document === key)?.[0] ??
    pagePathOfKey(permalinks, key)
  );
}

/**
 * The memory after a draw. A document just opened takes the page the preview is on; it keeps it while it stays open, also
 * after the preview moved to the document's own page and back. A move to a third page forgets it, until the document is
 * opened again. A closed form forgets all. `before` is the page an open that moved the preview itself left, which the
 * preview may have left before the document arrived.
 */
export function pageMemoryOf(
  memory: PageMemory | undefined,
  open:
    | { readonly key: string; readonly opened?: number | undefined }
    | undefined,
  shown: string | undefined,
  ownPath: string | undefined,
  before: string | undefined = shown,
): PageMemory | undefined {
  if (open === undefined) return undefined;
  const { key, opened } = open;
  if (
    memory?.key !== key ||
    (memory.from === undefined && memory.opened !== opened)
  )
    return { key, opened, from: before };
  const third =
    memory.from !== undefined &&
    shown !== undefined &&
    !samePage(shown, memory.from) &&
    (ownPath === undefined || !samePage(shown, ownPath));
  return { key, opened, from: third ? undefined : memory.from };
}
