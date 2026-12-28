// The text area of a string field that holds a long or a many-line text: it is one row when empty and grows with its text
// up to eight rows (the stylesheet caps the height and scrolls past it). A text area chosen by length alone, with no line
// break in its value, is a long one-line value: Enter does nothing and line breaks that arrive by paste or drop become spaces.
// A field that is hidden when it is drawn (a closed list item, a collapsed group) is fitted when it is shown, and a typed line
// that passes the limit of the form's visible height moves the form, so the caret stays in view.
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { BAND_BOTTOM } from '../../model/landing.ts';
import { oneLine } from '../../model/long-text.ts';
import { scrollerOf } from '../reveal-target.ts';
import { describedByOf, FieldFrame, requiredAttr } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';

/** The text a string field shows: the value when it is a string, else the empty text. */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The value of a typed text: null for an empty text of a nullable field. */
export function textValue(text: string, nullable: boolean): string | null {
  return text === '' && nullable ? null : text;
}

/** Sets the height of each area to its text; the stylesheet's maximum keeps it to eight rows. Every area is reset before any is
 *  measured, so a batch of areas is laid out once rather than once for each area. */
function fit(areas: readonly HTMLTextAreaElement[]): void {
  for (const area of areas) area.style.height = 'auto';
  const sizes = areas.map(
    (area) =>
      [
        area,
        area.scrollHeight + (area.offsetHeight - area.clientHeight),
      ] as const,
  );
  for (const [area, height] of sizes) area.style.height = `${height}px`;
}

/** Fits areas of one form and leaves the form scrolled where it was. The reset makes the form shorter for a moment, and the
 *  browser then moves a form that is scrolled near its end; it does not move it back when the heights return. */
function fitInPlace(areas: readonly HTMLTextAreaElement[]): void {
  const first = areas[0];
  if (first === undefined) return;
  const scroller = scrollerOf(first);
  const at = scroller.scrollTop;
  fit(areas);
  if (scroller.scrollTop !== at) scroller.scrollTop = at;
}

/** The selector of the text areas that grow: the class the component gives its area in the render below. */
const GROWING_AREA = 'textarea.grow';

/** Fits every growing area inside an element to its text now, so that the element can be measured at once. The form stays
 *  scrolled where it is. An area that is hidden (its width is 0) is left out: it has no lines to measure, and it is fitted
 *  when it shows. */
export function fitGrowingAreasIn(element: HTMLElement): void {
  fitInPlace(
    [...element.querySelectorAll<HTMLTextAreaElement>(GROWING_AREA)].filter(
      (area) => area.clientWidth > 0,
    ),
  );
}

/** The share of the form's visible height below which the caret line must stay after a typed line. */
const CARET_LIMIT = BAND_BOTTOM;

/** The smallest move of the form, in pixels: a smaller one shows nothing new and repaints the whole form on every key. */
const MIN_SCROLL = 1;

/** How far the form scrolls after a typed line: the growth of the field, or the part of the caret line below the limit
 *  when that is more. A field at its cap does not grow, and a caret placed low by a click is below the limit already. */
export function scrollAmount(
  caretBottom: number,
  limit: number,
  growth: number,
): number {
  const over = caretBottom - limit;
  if (over <= 0) return 0;
  const by = Math.max(growth, over);
  return by < MIN_SCROLL ? 0 : by;
}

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

/** Scrolls an area at its cap by as little as shows the whole line of its caret. */
function showCaretIn(area: HTMLTextAreaElement): void {
  if (area.scrollHeight <= area.clientHeight) return;
  const top = area.getBoundingClientRect().top + area.clientTop;
  const bottom = caretBottomOf(area);
  const line = parseFloat(getComputedStyle(area).lineHeight);
  const below = bottom - (top + area.clientHeight);
  if (below > 0) area.scrollTop += below;
  else if (bottom - line < top) area.scrollTop += bottom - line - top;
}

export interface GrowingAreaProps extends FieldProps {
  /** The value is one line: Enter is refused, and line breaks that come in are turned into spaces. */
  readonly singleLine: boolean;
}

export function GrowingArea(props: GrowingAreaProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  // The width the area was last fitted at: a hidden area has width 0, and its fit is made again when it shows.
  const width = useRef(0);
  // The text the user typed last, until the form draws it; a fit after a typed line may move the form.
  const typed = useRef<string | null>(null);
  // Text the field put in itself: the browser does not scroll the area to the caret for it, as it does for typed text.
  const inserted = useRef(false);
  const frame = useRef(0);
  const text = textOf(props.value);
  useLayoutEffect(() => {
    const el = area.current;
    if (el === null) return;
    const before = el.offsetHeight;
    fitInPlace([el]);
    width.current = el.clientWidth;
    if (inserted.current) showCaretIn(el);
    inserted.current = false;
    const afterTyping = typed.current === text;
    typed.current = null;
    if (!afterTyping) return;
    const scroller = scrollerOf(el);
    const page = scroller === document.documentElement;
    const top = page
      ? 0
      : scroller.getBoundingClientRect().top + scroller.clientTop;
    const height = page ? window.innerHeight : scroller.clientHeight;
    const limit = top + height * CARET_LIMIT;
    // The caret lies inside the area, so an area whose bottom edge is above the limit has no caret below it.
    if (el.getBoundingClientRect().bottom <= limit) return;
    const by = scrollAmount(caretBottomOf(el), limit, el.offsetHeight - before);
    if (by === 0) return;
    if (page) window.scrollBy(0, by);
    else scroller.scrollTop += by;
  }, [text]);
  // A change of the width (the area shown, or the window resized) changes its lines, so it is fitted again. The fit waits for
  // the next frame: a height set inside the observer's callback would be reported as a loop.
  useEffect(() => {
    const el = area.current;
    if (el === null) return;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width.current) return;
      width.current = el.clientWidth;
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => fitInPlace([el]));
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, []);
  const write = (value: string): void =>
    props.onChange(textValue(value, props.nullable));
  return (
    <FieldFrame {...props}>
      <textarea
        ref={area}
        id={props.id}
        class="grow"
        rows={1}
        value={text}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onKeyDown={(event) => {
          if (props.singleLine && event.key === 'Enter' && !event.isComposing)
            event.preventDefault();
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData?.getData('text') ?? '';
          const clean = oneLine(pasted);
          if (!props.singleLine || clean === pasted) return;
          event.preventDefault();
          inserted.current = true;
          const target = event.currentTarget;
          // The browser's own insertion keeps the undo history and fires the input event, which writes the value.
          if (document.execCommand?.('insertText', false, clean) === true)
            return;
          const { selectionStart: from, selectionEnd: to, value } = target;
          const next = value.slice(0, from) + clean + value.slice(to);
          target.value = next;
          target.setSelectionRange(from + clean.length, from + clean.length);
          write(next);
        }}
        onInput={(event) => {
          const target = event.currentTarget;
          if (props.singleLine && oneLine(target.value) !== target.value) {
            // Setting the value moves the caret to the end; the text keeps its length, so the caret goes back where it was.
            const { selectionStart: from, selectionEnd: to } = target;
            target.value = oneLine(target.value);
            target.setSelectionRange(from, to);
          }
          typed.current = target.value;
          write(target.value);
        }}
      />
    </FieldFrame>
  );
}
