// The line of a text area's caret: where it is, and a caret put at a place with its line brought into view. A text area
// does not tell either, so the text before the caret is laid out in a hidden box of the same width and styles.

/** The styles that set where the text of an area breaks into lines, copied to the mirror of the area. */
const MIRROR_STYLES = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-stretch',
  'font-variant',
  'letter-spacing',
  'line-height',
  'tab-size',
  'text-indent',
  'text-transform',
  'word-spacing',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
] as const;

/** The box that lays out the text before a caret. It is one box for every area, kept in the page: a typed line changes its
 *  text instead of adding and removing a node of the page. It is fixed, hidden and contained, so it takes no room. */
let mirror: HTMLDivElement | undefined;

function mirrorOf(): HTMLDivElement {
  if (mirror === undefined) {
    mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.position = 'fixed';
    mirror.style.top = '0';
    mirror.style.left = '0';
    mirror.style.visibility = 'hidden';
    mirror.style.contain = 'strict';
    mirror.style.boxSizing = 'content-box';
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.overflowWrap = 'break-word';
  }
  if (!mirror.isConnected) document.body.append(mirror);
  return mirror;
}

/** The bottom of the caret's line in viewport coordinates. A copy of the text before the caret, laid out with the area's
 *  styles and width, gives the line; the area's own scroll is taken off. */
export function caretBottomOf(area: HTMLTextAreaElement): number {
  const computed = getComputedStyle(area);
  const box = mirrorOf();
  for (const name of MIRROR_STYLES)
    box.style.setProperty(name, computed.getPropertyValue(name));
  const padding =
    parseFloat(computed.paddingLeft) + parseFloat(computed.paddingRight);
  box.style.width = `${area.clientWidth - padding}px`;
  box.textContent = area.value.slice(0, area.selectionEnd);
  const marker = document.createElement('span');
  // A zero-width space gives the caret a line of its own when the text ends with a line break.
  marker.textContent = '\u200b';
  box.append(marker);
  const lineHeight = parseFloat(computed.lineHeight) || marker.offsetHeight;
  // The marker's box is centred in its line, so the line's bottom is half a line below the box's centre.
  const bottom = marker.offsetTop + marker.offsetHeight / 2 + lineHeight / 2;
  return (
    area.getBoundingClientRect().top + area.clientTop + bottom - area.scrollTop
  );
}

/** Puts the caret at `at` in the text and scrolls the area so that the caret's line is in its middle. An area that is not
 *  drawn has no lines: only the caret is set. */
export function placeCaret(area: HTMLTextAreaElement, at: number): void {
  area.setSelectionRange(at, at);
  if (area.clientHeight === 0) return;
  const from = area.getBoundingClientRect().top + area.clientTop;
  const line = caretBottomOf(area) - from + area.scrollTop;
  area.scrollTop = line - area.clientHeight / 2;
}
