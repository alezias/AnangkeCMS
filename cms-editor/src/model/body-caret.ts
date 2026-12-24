// Where the text of a clicked block stands in the Markdown source of a body. The page has only the rendered text, so the
// two are compared by their letters and digits alone, with what Markdown does not show taken out of the source first:
// curly quotes, links, bold text and list markers do not fail the comparison. Pure.

/** What the source holds and the page does not show, read from left to right so that code is taken as it stands: the
 *  `code` and `keep` groups are shown, every other match is not. */
const MARKUP = new RegExp(
  [
    // A fenced block: the fence lines are not shown, the code between them is.
    /^[ \t]*(?<fence>`{3,}|~{3,})[^\n]*\n(?<code>[\s\S]*?)(?:^[ \t]*\k<fence>[`~]*[ \t]*$|(?![\s\S]))/,
    // Inline code and an escaped character are shown.
    /(?<keep>(?<ticks>`+)[\s\S]*?\k<ticks>|\\[!-/:-@[-`{-~])/,
    // A comment, in HTML or in MDX.
    /<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}/,
    // An image: its alternative text is not part of the text of the block.
    /!\[[^\]\n]*\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])/,
    // The address of a link, or the name of its definition; its text stays.
    /\]\((?:[^()\n]|\([^()\n]*\))*\)|\]\[[^\]\n]*\]/,
    // The definition of a reference link.
    /^ {0,3}\[[^\]^\n]+\]:[^\n]*/,
    // A tag, but not an address in angle brackets, which is shown.
    /<\/?[A-Za-z][\w.-]*(?=[\s/>])[^<>]*>/,
    // A character reference.
    /&(?:#\d+|#x[\da-fA-F]+|[A-Za-z][A-Za-z\d]*);/,
    // The number of an ordered list item.
    /^[ \t>]*\d{1,9}[.)](?=[ \t])/,
  ]
    .map((part) => part.source)
    .join('|'),
  'gm',
);

const WORD = /[\p{L}\p{N}]/u;

/** The text block of the preview's click is cut at this length, so a text this long can end inside a word. */
const CUT_LENGTH = 200;

/** The letters and digits of a text, in lower case, each with the place it has in the source. */
interface Letters {
  readonly text: string;
  readonly at: readonly number[];
}

function lettersOf(text: string, at: (index: number) => number): Letters {
  let found = '';
  const places: number[] = [];
  let index = 0;
  for (const char of text) {
    if (WORD.test(char)) {
      const low = char.toLowerCase();
      found += low;
      for (let unit = 0; unit < low.length; unit += 1)
        places.push(at(index + Math.min(unit, char.length - 1)));
    }
    index += char.length;
  }
  return { text: found, at: places };
}

/** The source as the page shows it, and the place of each of its characters in the source. */
function shownOf(source: string): { text: string; at: readonly number[] } {
  const hidden = new Uint8Array(source.length);
  for (const match of source.matchAll(MARKUP)) {
    const { code, keep } = match.groups ?? {};
    if (keep !== undefined) continue;
    const end = match.index + match[0].length;
    hidden.fill(1, match.index, end);
    if (code !== undefined) {
      const start = match.index + match[0].indexOf('\n') + 1;
      hidden.fill(0, start, start + code.length);
    }
  }
  let text = '';
  const at: number[] = [];
  for (let index = 0; index < source.length; index += 1) {
    if (hidden[index] === 1) continue;
    text += source.charAt(index);
    at.push(index);
  }
  return { text, at };
}

/** Whether a text has a letter or a digit, without which it cannot be looked for. */
export function hasWords(text: string): boolean {
  return WORD.test(text);
}

/**
 * The place in `source` of the clicked `text`, at its character `offset` (its start without one), or undefined when the
 * text is not there. A match begins and ends at the edge of a word. One that fills its lines wins over one inside a
 * longer line, so a paragraph that repeats the end of another is found where it is; else the first one wins. The place
 * counts the line breaks of the source as one character each, as a text area does.
 */
export function caretInBody(
  source: string,
  text: string,
  offset = 0,
): number | undefined {
  const needle = lettersOf(text, (index) => index).text;
  if (needle === '') return undefined;
  const shown = shownOf(source.replace(/\r\n?/g, '\n'));
  const hay = lettersOf(shown.text, (index) => index);
  const isWordAt = (index: number): boolean =>
    WORD.test(shown.text.charAt(index));
  const endsAnywhere = text.length >= CUT_LENGTH;
  let first: number | undefined;
  let found: number | undefined;
  for (
    let start = hay.text.indexOf(needle);
    start !== -1;
    start = hay.text.indexOf(needle, start + 1)
  ) {
    const from = hay.at[start] ?? 0;
    const to = hay.at[start + needle.length - 1] ?? 0;
    if (isWordAt(from - 1) || (!endsAnywhere && isWordAt(to + 1))) continue;
    first ??= start;
    const lineStart = shown.text.lastIndexOf('\n', from) + 1;
    const lineEnd = shown.text.indexOf('\n', to);
    if (
      !WORD.test(shown.text.slice(lineStart, from)) &&
      !WORD.test(shown.text.slice(to + 1, lineEnd === -1 ? undefined : lineEnd))
    ) {
      found = start;
      break;
    }
  }
  const start = found ?? first;
  if (start === undefined) return undefined;
  // The letters before the click say how far into the match it is. Right after a letter, the caret follows that letter;
  // after a space or a mark, it stands before the next one.
  const ahead = text.slice(0, offset);
  const count = Math.min(
    lettersOf(ahead, (index) => index).text.length,
    needle.length,
  );
  const afterWord = count > 0 && WORD.test(ahead.slice(-1));
  const index = start + count - (afterWord || count === needle.length ? 1 : 0);
  const place = shown.at[hay.at[index] ?? 0] ?? 0;
  return afterWord || count === needle.length ? place + 1 : place;
}
