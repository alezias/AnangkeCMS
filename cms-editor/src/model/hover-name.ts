// The name the preview shows for the field under a resting pointer (`preview:hover`). It is a lookup and nothing more: it
// reads the one document the page names, as a click does, and opens and searches none. Undefined where a click would not
// open that field.
import {
  type FieldSegment,
  MARK_NONE,
  markPathOf,
  parseMark,
} from 'cms-contract';
import { type AlsoLabels, fieldLabelOf, kindAt } from './click-also.ts';
import { isSiteWords, type PageClick, textIsIn } from './click-to-edit.ts';
import { sameFieldPath } from './field-map.ts';
import {
  bodyHolds,
  hasWords,
  type SearchableDocument,
} from './field-text-match.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';

/** What the page says of the place under the pointer. */
export interface PageHover {
  readonly document: string;
  readonly path: readonly FieldSegment[];
  /** For a body, the text of the block under the pointer. */
  readonly text?: string;
  /** What is under the pointer, as a click there would say. */
  readonly target?: PageClick['target'];
  /** The `data-cms` mark at the place. */
  readonly mark?: string;
  /** The text is the whole text of a link or a button, as the page says. */
  readonly whole?: true;
}

export interface HoverContext {
  /** The documents the page reads. */
  readonly reads: readonly string[];
  /** Reads a document once and keeps it; undefined when it cannot be read. It opens nothing. */
  readonly read: (key: string) => Promise<SearchableDocument | undefined>;
  readonly labels: AlsoLabels;
  /** The name of a whole document, with its kind. */
  readonly documentLabel: (document: SearchableDocument) => string;
}

/** Whether a click on a marked place still opens the field the page found there. */
function markAllows(
  mark: string,
  { document, path }: PageHover,
  read: SearchableDocument,
): boolean {
  const named = parseMark(mark);
  // A click ignores a mark that names nothing, and a mark of a whole document gives way to a field the page found.
  if (named === undefined || named.steps.length === 0) return true;
  if (named.document !== document) return false;
  const marked = markPathOf(
    named.steps,
    read.tree,
    dataOf(isMarkdown(read.format), read.value),
  );
  return marked !== undefined && sameFieldPath(marked, path);
}

export async function hoverNameOf(
  hover: PageHover,
  { reads, read, labels, documentLabel }: HoverContext,
): Promise<string | undefined> {
  const { document, path, text, target, mark, whole } = hover;
  // Only a document of the page is read, and none for a place where a click opens no field.
  if (mark === MARK_NONE || !reads.includes(document)) return undefined;
  const known = await read(document);
  if (known === undefined) return undefined;
  if (mark !== undefined && !markAllows(mark, hover, known)) return undefined;
  // The page names a body for what follows it too: a click on text the body does not hold searches for it.
  if (path.length === 1 && path[0] === 'body') {
    const body = getPath(known.value, ['body']);
    if (
      known.tree.body !== undefined &&
      typeof body === 'string' &&
      text !== undefined &&
      hasWords(text) &&
      !bodyHolds(body, text)
    )
      return undefined;
  }
  // The words of a link or a button that no field holds are not a field's: a click on them says so, so no box is drawn.
  // A mark that names a part opens the part whatever the words, so its box is drawn.
  const namesPart =
    mark !== undefined && (parseMark(mark)?.steps.length ?? 0) > 0;
  if (
    text !== undefined &&
    !namesPart &&
    isSiteWords({ whole, text }) &&
    kindAt(known, path) === 'part'
  )
    return undefined;
  // On a text of a part, a click opens the field that holds the text.
  if (
    target === 'text' &&
    text !== undefined &&
    kindAt(known, path) === 'part' &&
    textIsIn(known, path, text)
  )
    return undefined;
  return path.length === 0
    ? documentLabel(known)
    : fieldLabelOf(known, path, labels);
}
