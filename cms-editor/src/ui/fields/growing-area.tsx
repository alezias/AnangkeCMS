// The text area of a string field that holds a long or a many-line text: it is one row when empty and grows with its text
// up to eight rows (the stylesheet caps the height and scrolls past it). A text area chosen by length alone, with no line
// break in its value, is a long one-line value: Enter does nothing and line breaks that arrive by paste or drop become spaces.
import { useLayoutEffect, useRef } from 'preact/hooks';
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

export interface GrowingAreaProps extends FieldProps {
  /** The value is one line: Enter is refused, and line breaks that come in are turned into spaces. */
  readonly singleLine: boolean;
}

export function GrowingArea(props: GrowingAreaProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  const text = textOf(props.value);
  useLayoutEffect(() => {
    if (area.current !== null) fit(area.current);
  }, [text]);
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
          write(target.value);
        }}
      />
    </FieldFrame>
  );
}
