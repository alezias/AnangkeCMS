// Click to edit. First, the preview's Edit or Browse choice, kept in localStorage on the editor origin: Edit is the
// default, a missing, unreadable or malformed value reads as Edit, and only the stored 'false' reads as Browse; a storage
// failure on write leaves the choice in memory for this page. Then, what a click on the page leads to: the field the page
// named, or else the fields that hold the clicked text, the best one first, in as few documents as can answer. When two
// documents are equally good, it is none: the user chooses.
import { type FieldSegment, markPathOf, parseMark } from 'cms-contract';
import type { NearPlace } from 'preview-protocol';
import { type ClickTarget, kindAt } from './click-also.ts';
import { splitDocuments } from './document-split.ts';
import { locatorsOf, type ShownFields } from './field-map.ts';
import {
  bodyHolds,
  closenessOf,
  filledMatchesOf,
  hasWords,
  numberMatchesOf,
  type SearchableDocument,
  type TextFieldMatch,
  textMatchesOf,
  textStartsOf,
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
  /** The clicked text is the whole text of a link or a button, as the page says. */
  readonly whole?: true;
}

/** Whether a click is on the whole text of a link or a button, and that text has no number in it: words the site wrote
 *  itself. A number is searched for as before, since a date or a price in a link can be a field's value. */
export function isSiteWords({
  whole,
  text,
}: {
  readonly whole?: true | undefined;
  readonly text: string;
}): boolean {
  return whole === true && !/\p{Nd}/u.test(text);
}

export interface ClickContext {
  /** The documents the page reads: the only ones the text is looked for in. */
  readonly documents: readonly string[];
  readonly read: (key: string) => Promise<SearchableDocument | undefined>;
  readonly openKey: string | undefined;
  /** The document that is the page. */
  readonly ownKey: string | undefined;
  /** The documents the side panel lists and the ones with changes: searched with the open and own ones, before the rest. */
  readonly likely: ReadonlySet<string>;
  /** The check of which fields the page shows, when it has answered. */
  readonly shown?: ShownFields | undefined;
  /** Called when a search leaves documents unread, so finding nothing does not say that no field holds the text. */
  readonly leftOut?: () => void;
  /** The document whose page the clicked link points to. */
  readonly linked?: string | undefined;
  /** Called when several documents are equally good, so no field is given. */
  readonly tied?: () => void;
}

/** The most other documents read when no likely one holds the exact text: each is a request. */
const MOST_OTHERS = 100;

/** How early a match comes among equally close ones: first by whether the page shows its field, then by its field (the
 *  text's for a click on text, the address's for one on an image), then by whether the clicked link points to its document,
 *  then by its document (the open one, the page's own, the page's other content, shared data). */
function rankOf(
  match: TextFieldMatch,
  target: PageClick['target'],
  { openKey, ownKey, shown, linked }: ClickContext,
): number {
  const seen = locatorsOf(shown, match.document, match.path).body ? 0 : 1;
  const field =
    target === 'other' || match.address === (target === 'image') ? 0 : 1;
  const link = match.document === linked ? 0 : 1;
  const document =
    match.document === openKey
      ? 0
      : match.document === ownKey
        ? 1
        : match.document.startsWith('data:')
          ? 3
          : 2;
  return seen * 16 + field * 8 + link * 4 + document;
}

function isInside(match: TextFieldMatch, part: ClickTarget): boolean {
  return (
    match.document === part.document &&
    part.path.every((segment, at) => match.path[at] === segment)
  );
}

/** What a search gives: the fields, the best one first, or undefined when documents tie. */
interface Found {
  readonly targets: readonly ClickTarget[] | undefined;
  /** Whether a field is the whole text. */
  readonly exact: boolean;
}

/** The matches in documents already read, the best one first: an exact value, then whole words, then a template the text
 *  fills or the number it shows, then parts of words. A template or a number counts only when it is the one match of its
 *  kind and no field holds the text as words; a number only in the page's own document. There are no targets when fields of
 *  different documents are equally good in the first place, which only the page's other content or shared data can be.
 *  `inside` keeps the search to the fields of a part, and leaves out the parts of words. */
function matchesIn(
  documents: readonly SearchableDocument[],
  { text, target }: PageClick,
  context: ClickContext,
  notBody: string | undefined,
  inside?: ClickTarget,
): Found {
  const isWanted = (match: TextFieldMatch): boolean =>
    inside === undefined || isInside(match, inside);
  const literal = textMatchesOf(documents, text)
    .filter((match) => !(match.body && match.document === notBody))
    .filter(isWanted)
    .map((match) => {
      const read = documents.find((doc) => doc.key === match.document);
      const value = String(getPath(read?.value, match.path));
      const closeness = closenessOf(value, text);
      // Parts of words come after the templates and numbers.
      return { match, tier: closeness === 2 ? 3 : closeness };
    })
    .filter(({ tier }) => inside === undefined || tier < 3);
  const own = documents.find(
    (doc) => doc.key === (inside?.document ?? context.ownKey),
  );
  const written = literal.some(({ tier }) => tier < 2)
    ? []
    : [
        filledMatchesOf(documents, text),
        own === undefined ? [] : numberMatchesOf(own, text),
      ]
        .map((matches) => matches.filter(isWanted))
        .filter((matches) => matches.length === 1)
        .flatMap((matches) => matches.map((match) => ({ match, tier: 2 })));
  const ranked = [...literal, ...written]
    .map(({ match, tier }) => ({
      match,
      tier,
      rank: rankOf(match, target, context),
    }))
    .sort((a, b) => a.tier - b.tier || a.rank - b.rank);
  const [best] = ranked;
  const tied = ranked.some(
    ({ match, tier, rank }) =>
      tier === best?.tier &&
      rank === best.rank &&
      match.document !== best.match.document,
  );
  const targets = tied
    ? undefined
    : ranked.map(({ match: { document, path } }) => ({ document, path }));
  return { targets, exact: literal.some(({ tier }) => tier === 0) };
}

async function readAll(
  keys: readonly string[],
  { read }: ClickContext,
): Promise<readonly SearchableDocument[]> {
  const documents = await Promise.all(keys.map(read));
  return documents.filter((doc) => doc !== undefined);
}

/**
 * The fields of the page's documents that hold the clicked text. `notBody` names a document whose body
 * is already known not to hold it. After a finished check of the page, a document it does not show is not read, except the
 * page's own, which may show only what the check cannot find. Without one, the likely documents are read first, and some of
 * the others too when none of those has a field that is the text. The linked document is read with the likely ones.
 */
async function textTargetsOf(
  click: PageClick,
  context: ClickContext,
  notBody: string | undefined,
): Promise<Found> {
  if (click.text.trim() === '') return { targets: [], exact: false };
  const { documents, shown, ownKey, openKey, likely, linked } = context;
  if (shown?.complete === true) {
    const { listed } = splitDocuments(
      documents,
      shown,
      new Set(ownKey === undefined ? [] : [ownKey]),
    );
    return matchesIn(await readAll(listed, context), click, context, notBody);
  }
  const soon = new Set([...likely, openKey, ownKey]);
  const first = await readAll(
    documents.filter((key) => soon.has(key)),
    context,
  );
  const { exact } = matchesIn(first, click, context, notBody);
  const near = [
    ...first,
    ...(await readAll(
      documents.filter((key) => key === linked && !soon.has(key)),
      context,
    )),
  ];
  if (exact) return matchesIn(near, click, context, notBody);
  const rest = documents.filter((key) => !soon.has(key) && key !== linked);
  if (rest.length > MOST_OTHERS) context.leftOut?.();
  const others = await readAll(rest.slice(0, MOST_OTHERS), context);
  return matchesIn([...near, ...others], click, context, notBody);
}

/** `textTargetsOf`, with a tie told to the caller and given as no field. */
async function searchedTargetsOf(
  click: PageClick,
  context: ClickContext,
  notBody: string | undefined,
): Promise<readonly ClickTarget[] | undefined> {
  const { targets } = await textTargetsOf(click, context, notBody);
  if (targets === undefined) context.tied?.();
  return targets;
}

/** What a mark names: a field of a document, or the document itself at the empty path. Undefined for a mark that names
 *  nothing real, which is then ignored. */
export async function targetOfMark(
  mark: string,
  read: ClickContext['read'],
  draftRow?: DraftRow,
): Promise<ClickTarget | undefined> {
  const named = parseMark(mark);
  if (named === undefined) return undefined;
  const document = await read(named.document);
  if (document === undefined) return undefined;
  const { format, value, tree } = document;
  const data = dataOf(isMarkdown(format), value);
  const steps = [...named.steps];
  // A list position in a mark is the page's, which can lack rows that the draft has.
  if (draftRow)
    for (const [index, step] of steps.entries()) {
      if (typeof step !== 'number') continue;
      const list = markPathOf(steps.slice(0, index), tree, data);
      if (list) steps[index] = draftRow(document.key, list, step);
    }
  const path = markPathOf(steps, tree, data);
  return path && { document: document.key, path };
}

/** The position in the draft's list of a position in the page's. */
export type DraftRow = (
  document: string,
  list: readonly FieldSegment[],
  row: number,
) => number;

/** What a click says stands around it, as fields of the drafts: a mark is read here, and one that names nothing is left
 *  out. */
export async function nearTargetsOf(
  near: readonly NearPlace[],
  read: ClickContext['read'],
  draftRow?: DraftRow,
): Promise<readonly (ClickTarget & { readonly marked?: boolean })[]> {
  const targets = await Promise.all(
    near.map(async (one) => {
      if (!('mark' in one)) return one;
      const named = await targetOfMark(one.mark, read, draftRow);
      return named && { ...named, marked: true };
    }),
  );
  return targets.filter((one) => one !== undefined);
}

/** Whether a field of a part holds a text as whole words. */
export function textIsIn(
  document: SearchableDocument,
  path: readonly FieldSegment[],
  text: string,
): boolean {
  const part = { document: document.key, path };
  return (
    hasWords(text) &&
    textMatchesOf([document], text).some(
      (match) =>
        isInside(match, part) &&
        closenessOf(String(getPath(document.value, match.path)), text) < 2,
    )
  );
}

/** The ending a site cuts a text short with: an ellipsis mark or three dots. */
const CUT_ENDING = /(?:…|\.{3})\s*$/u;

/** The start of a text the site cut short, without its ending; undefined for a text that is not cut, or that has no
 *  letters left. */
function cutStartOf(text: string): string | undefined {
  if (!CUT_ENDING.test(text)) return undefined;
  const start = text.replace(CUT_ENDING, '');
  return hasWords(start) ? start : undefined;
}

/** The fields of a part that start with the text a site cut short, the best first. Only the part's own document is read. */
function cutTargetsOf(
  click: PageClick,
  context: ClickContext,
  part: ClickTarget,
  document: SearchableDocument,
): readonly ClickTarget[] {
  const start = cutStartOf(click.text);
  if (start === undefined) return [];
  return textStartsOf([document], start)
    .filter((match) => isInside(match, part))
    .sort(
      (a, b) =>
        rankOf(a, click.target, context) - rankOf(b, click.target, context),
    )
    .map(({ document: key, path }) => ({ document: key, path }));
}

/**
 * The fields a click in a part leads to, where the page knows no closer field. A click on a text there looks for the text in
 * the part, then for a field that is the whole text and that the page shows nowhere else. On anything else, and for a text
 * that is in neither, it is the part. A click on its empty space aims at no value, and says so; one on a text or an image
 * does, also when no field is found for it. The words of a link or a button (`isSiteWords`) that no field holds are
 * nothing: no field and no part, so the click says so; a tie among the documents' exact matches is told as one. Those words
 * cut short with an ending (`…`, `...`) are first looked for without it, in fields of the part that start with them.
 */
async function targetsInPart(
  click: PageClick,
  context: ClickContext,
  document: SearchableDocument,
  path: readonly FieldSegment[],
): Promise<readonly ClickTarget[]> {
  const part = { document: document.key, path, part: true } as const;
  if (click.target === 'other') return [{ ...part, shut: true }];
  if (click.target !== 'text' || !hasWords(click.text)) return [part];
  const { targets = [] } = matchesIn(
    [document],
    click,
    context,
    undefined,
    part,
  );
  if (targets.length) return targets;
  const found = await textTargetsOf(click, context, undefined);
  const [first] = found.targets ?? [];
  if (
    first &&
    found.exact &&
    !locatorsOf(context.shown, first.document, first.path).body
  )
    return [first];
  if (!isSiteWords(click)) return [part];
  const cut = cutTargetsOf(click, context, part, document);
  if (cut.length) return cut;
  // Only a tie among exact matches is a tie of documents: partial matches are no field's whole text, so none is told.
  if (found.targets === undefined && found.exact) context.tied?.();
  return [];
}

/**
 * The fields a click leads to: one to open, several to choose from (the best first), or none. A field the page named is
 * the only one. The page names a body for whatever follows it in the same container, so a text the body does not hold,
 * clicked at a place in it, is looked for as if nothing was named; found nowhere else, it is the body's. A mark can make
 * the page name what is in no document: the text is then looked for too.
 */
export async function targetsOfClick(
  click: PageClick,
  context: ClickContext,
): Promise<readonly ClickTarget[]> {
  const { document, path, text, offset } = click;
  if (document === undefined || path === undefined)
    return (await searchedTargetsOf(click, context, undefined)) ?? [];
  const named = [{ document, path }];
  // Such a document is not asked for.
  const isMadeUp =
    click.mark !== undefined && !context.documents.includes(document);
  const read = isMadeUp ? undefined : await context.read(document);
  const kind = read && kindAt(read, path);
  if (read && kind === 'part') return targetsInPart(click, context, read, path);
  if (click.mark !== undefined && kind === undefined)
    return (await searchedTargetsOf(click, context, undefined)) ?? [];
  if (path.length !== 1 || path[0] !== 'body') return named;
  if (offset === undefined || !hasWords(text)) return named;
  // A field named `body` of a data file is a field like any other.
  if (read?.tree.body === undefined) return named;
  const body = getPath(read.value, ['body']);
  if (typeof body !== 'string' || bodyHolds(body, text)) return named;
  const elsewhere = await searchedTargetsOf(click, context, document);
  if (elsewhere === undefined) return [];
  // The page can show what the source writes another way, so a text found nowhere is still the body's.
  return elsewhere.length > 0 ? elsewhere : named;
}
