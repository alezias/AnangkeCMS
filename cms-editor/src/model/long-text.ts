// How a one-line string field is drawn, decided from the value the document was saved with. The choice is made once, when
// the field first appears, and never while the user types: a control that swapped under the cursor would lose it.

/** A saved text longer than this many characters is drawn in a text area. */
export const LONG_TEXT_OVER = 60;

/** `line`: an input. `area`: an auto-growing text area that takes line breaks. `area-one-line`: the same area for a long
 *  one-line value; it refuses Enter and turns pasted line breaks into spaces, so the value stays one line. */
export type TextShape = 'line' | 'area' | 'area-one-line';

const LINE_BREAK = /\r\n|[\r\n]/g;

/** The shape a string field takes for the value it was saved with (anything that is not a string is an empty line). */
export function textShapeOf(saved: unknown): TextShape {
  if (typeof saved !== 'string') return 'line';
  if (/[\r\n]/.test(saved)) return 'area';
  return saved.length > LONG_TEXT_OVER ? 'area-one-line' : 'line';
}

/** The text with each line break (a CR LF pair counts once) turned into one space. */
export function oneLine(text: string): string {
  return text.replace(LINE_BREAK, ' ');
}
