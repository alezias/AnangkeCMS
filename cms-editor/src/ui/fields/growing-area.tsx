// The text area of a string field that holds a long or a many-line text: it is one row when empty and grows with its text
// up to eight rows (the stylesheet caps the height and scrolls past it). A text area chosen by length alone, with no line
// break in its value, is a long one-line value: Enter does nothing and line breaks that arrive by paste or drop become spaces.
// A field that is hidden when it is drawn (a closed list item, a collapsed group) is fitted when it is shown, and a typed line
// that passes the limit of the form's visible height moves the form, so the caret stays in view.
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { oneLine } from '../../model/long-text.ts';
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

/** Sets the height of the area to its text; the stylesheet's maximum keeps it to eight rows. */
function fit(area: HTMLTextAreaElement): void {
  area.style.height = 'auto';
  area.style.height = `${area.scrollHeight + (area.offsetHeight - area.clientHeight)}px`;
}

/** The share of the form's visible height below which the caret line must stay after a typed line. */
const CARET_LIMIT = 0.75;

/** How far the form scrolls after a typed line: the growth of the field, or the part of the caret line below the limit
 *  when that is more. A field at its cap does not grow, and a caret placed low by a click is below the limit already. */
export function scrollAmount(
  caretBottom: number,
  limit: number,
  growth: number,
): number {
  const over = caretBottom - limit;
  return over <= 0 ? 0 : Math.max(growth, over);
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

/** The element that scrolls the form: the nearest ancestor that scrolls vertically, or undefined for the window. */
export function scrollerOf(area: HTMLTextAreaElement): HTMLElement | undefined {
  for (let el = area.parentElement; el !== null; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return el;
  }
  return undefined;
}

/** The bottom of the caret's line in viewport coordinates. A copy of the text before the caret, laid out with the area's
 *  styles and width, gives the line; the area's own scroll is taken off. */
export function caretBottomOf(area: HTMLTextAreaElement): number {
  const computed = getComputedStyle(area);
  const mirror = document.createElement('div');
  for (const name of MIRROR_STYLES)
    mirror.style.setProperty(name, computed.getPropertyValue(name));
  const padding =
    parseFloat(computed.paddingLeft) + parseFloat(computed.paddingRight);
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '0';
  mirror.style.boxSizing = 'content-box';
  mirror.style.width = `${area.clientWidth - padding}px`;
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.textContent = area.value.slice(0, area.selectionEnd);
  const marker = document.createElement('span');
  // A zero-width space gives the caret a line of its own when the text ends with a line break.
  marker.textContent = '\u200b';
  mirror.append(marker);
  document.body.append(mirror);
  const lineHeight = parseFloat(computed.lineHeight) || marker.offsetHeight;
  // The marker's box is centred in its line, so the line's bottom is half a line below the box's centre.
  const bottom = marker.offsetTop + marker.offsetHeight / 2 + lineHeight / 2;
  mirror.remove();
  return (
    area.getBoundingClientRect().top + area.clientTop + bottom - area.scrollTop
  );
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
  const frame = useRef(0);
  const text = textOf(props.value);
  useLayoutEffect(() => {
    const el = area.current;
    if (el === null) return;
    const before = el.offsetHeight;
    fit(el);
    width.current = el.clientWidth;
    const afterTyping = typed.current === text;
    typed.current = null;
    if (!afterTyping) return;
    const scroller = scrollerOf(el);
    const top =
      scroller === undefined
        ? 0
        : scroller.getBoundingClientRect().top + scroller.clientTop;
    const height =
      scroller === undefined ? window.innerHeight : scroller.clientHeight;
    const by = scrollAmount(
      caretBottomOf(el),
      top + height * CARET_LIMIT,
      el.offsetHeight - before,
    );
    if (by === 0) return;
    if (scroller === undefined) window.scrollBy(0, by);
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
      frame.current = requestAnimationFrame(() => fit(el));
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
