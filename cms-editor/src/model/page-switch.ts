// The switch between the page the person was on and the open document's own page: which page is the document's own, which
// page the person was on while the document is open, and the two names the switch shows. Pure.
import { normalizePagePath, pageTitleOf, samePage } from './page-owner.ts';
import { pagePathOfKey } from './permalink.ts';

/** A page the preview showed: its path without the site's base, and the document that is that page, when one is. */
export interface SeenPage {
  readonly path: string;
  readonly own: string | undefined;
}

/** What is remembered of the open document. */
export interface PageMemory {
  readonly key: string;
  /** The open the memory was last read in. */
  readonly opened: number | undefined;
  /** The page the preview was on when the document opened; undefined once forgotten. */
  readonly from: SeenPage | undefined;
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
  shown: SeenPage | undefined,
  ownPath: string | undefined,
  before: SeenPage | undefined = shown,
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
    !samePage(shown.path, memory.from.path) &&
    (ownPath === undefined || !samePage(shown.path, ownPath));
  return { key, opened, from: third ? undefined : memory.from };
}

/** The names of the two pages; two equal names are told apart by their addresses. */
export function switchNamesOf(
  from: SeenPage,
  own: SeenPage,
  nameOf: (key: string) => string | undefined,
  home: string,
): readonly [string, string] {
  const first = pageTitleOf(from.path, from.own, nameOf, home);
  const second = pageTitleOf(own.path, own.own, nameOf, home);
  return first === second
    ? [normalizePagePath(from.path), normalizePagePath(own.path)]
    : [first, second];
}
