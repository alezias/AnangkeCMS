// Click to edit. First, the preview's Edit or Browse choice, kept in localStorage on the editor origin: Edit is the
// default, a missing, unreadable or malformed value reads as Edit, and only the stored 'false' reads as Browse; a storage
// failure on write leaves the choice in memory for this page. Then, what a click on the page leads to: the field the page
// named, or else the fields that hold the clicked text, the best one first.
import { type FieldSegment, markPathOf, parseMark } from 'cms-contract';
import {
  bodyHolds,
  hasWords,
  type SearchableDocument,
  type TextFieldMatch,
  textMatchesOf,
} from './field-text-match.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';

/** The localStorage key of the preview's Edit or Browse choice. The stored values are 'true' (Edit) and 'false' (Browse). */
export const CLICK_TO_EDIT_KEY = 'avc:v1:click-to-edit';

/** The part of Storage this setting uses. */
export type SettingStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether the preview is in Edit (a click on the page opens its field) rather than Browse; true when there is no storage. */
export function readClickToEdit(storage: SettingStorage | null): boolean {
  if (storage === null) return true;
  try {
    return storage.getItem(CLICK_TO_EDIT_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** Writes the Edit or Browse choice to storage. A failed write leaves the choice as the page holds it. */
export function writeClickToEdit(
  storage: SettingStorage | null,
  on: boolean,
): void {
  if (storage === null) return;
  try {
    storage.setItem(CLICK_TO_EDIT_KEY, on ? 'true' : 'false');
  } catch {
    // The choice still changes in this page; the next write may succeed.
  }
}

/** What a click on the page tells: the field its element stands for, when the page knows it, and what was clicked. */
export interface PageClick {
  readonly document?: string;
  readonly path?: readonly FieldSegment[];
  readonly text: string;
  readonly target: 'text' | 'image' | 'other';
  /** The click's place in `text`: there for a click in the text of a body's block. */
  readonly offset?: number;
  /** The `data-cms` mark at the clicked place. */
  readonly mark?: string;
}

/** A field a click leads to. */
export interface ClickTarget {
  readonly document: string;
  readonly path: readonly FieldSegment[];
}

export interface ClickContext {
  /** The documents the page reads: the only ones the text is looked for in. */
  readonly documents: readonly string[];
  readonly read: (key: string) => Promise<SearchableDocument | undefined>;
  readonly openKey: string | undefined;
  /** The document that is the page. */
  readonly ownKey: string | undefined;
}

/** How early a match comes: first by its field (the text's for a click on text, the address's for one on an image), then
 *  by its document (the open one, the page's own, the page's other content, shared data). */
function rankOf(
  match: TextFieldMatch,
  target: PageClick['target'],
  { openKey, ownKey }: ClickContext,
): number {
  const field =
    target === 'other' || match.address === (target === 'image') ? 0 : 1;
  const document =
    match.document === openKey
      ? 0
      : match.document === ownKey
        ? 1
        : match.document.startsWith('data:')
          ? 3
          : 2;
  return field * 4 + document;
}

/** The fields of the page's documents that hold the clicked text, the best one first. `notBody` names a document whose
 *  body is already known not to hold it. */
async function textTargetsOf(
  click: PageClick,
  context: ClickContext,
  notBody: string | undefined,
): Promise<readonly ClickTarget[]> {
  const read = await Promise.all(context.documents.map(context.read));
  return textMatchesOf(
    read.filter((doc) => doc !== undefined),
    click.text,
  )
    .filter((match) => !(match.body && match.document === notBody))
    .sort(
      (a, b) =>
        rankOf(a, click.target, context) - rankOf(b, click.target, context),
    )
    .map(({ document, path }) => ({ document, path }));
}

/** What a mark names: a field of a document, or the document itself at the empty path. Undefined for a mark that names
 *  nothing real, which is then ignored. */
export async function targetOfMark(
  mark: string,
  read: ClickContext['read'],
): Promise<ClickTarget | undefined> {
  const named = parseMark(mark);
  if (named === undefined) return undefined;
  const document = await read(named.document);
  if (document === undefined) return undefined;
  const { format, value, tree } = document;
  const path = markPathOf(named.steps, tree, dataOf(isMarkdown(format), value));
  return path && { document: document.key, path };
}

/**
 * The fields a click leads to: one to open, several to choose from (the best first), or none. A field the page named is
 * the only one. The page names a body for whatever follows it in the same container, so a text the body does not hold,
 * clicked at a place in it, is looked for as if nothing was named; found nowhere else, it is the body's.
 */
export async function targetsOfClick(
  click: PageClick,
  context: ClickContext,
): Promise<readonly ClickTarget[]> {
  const { document, path, text, offset } = click;
  if (document === undefined || path === undefined)
    return textTargetsOf(click, context, undefined);
  const named = [{ document, path }];
  if (path.length !== 1 || path[0] !== 'body') return named;
  if (offset === undefined || !hasWords(text)) return named;
  const read = await context.read(document);
  // A field named `body` of a data file is a field like any other.
  if (read?.tree.body === undefined) return named;
  const body = getPath(read.value, ['body']);
  if (typeof body !== 'string' || bodyHolds(body, text)) return named;
  const elsewhere = await textTargetsOf(click, context, document);
  // The page can show what the source writes another way, so a text found nowhere is still the body's.
  return elsewhere.length > 0 ? elsewhere : named;
}
