// The widgets of the scalar kinds: one line of text, a text area, Markdown, an enum's select, a number, a
// boolean and a date in the form its value has (the public image widget has its own file). Each writes through `onChange`.
// An empty value is null for a nullable field and the empty text for the others.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { dateInputOf, dateValueOf } from '../../model/date-value.ts';
import { describedByOf, FieldFrame, requiredAttr } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { GrowingArea, textOf, textValue } from './growing-area.tsx';

/** A string field: an input, or, when its saved value is long or has line breaks, a growing text area (`textShape`). */
export function TextLineField(props: FieldProps) {
  if (props.textShape === 'area' || props.textShape === 'area-one-line')
    return (
      <GrowingArea
        {...props}
        singleLine={props.textShape === 'area-one-line'}
      />
    );
  return (
    <FieldFrame {...props}>
      <input
        id={props.id}
        type="text"
        value={textOf(props.value)}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onInput={(event) =>
          props.onChange(textValue(event.currentTarget.value, props.nullable))
        }
      />
    </FieldFrame>
  );
}

/** A text field: a growing text area that keeps its line breaks. */
export function TextAreaField(props: FieldProps) {
  return <GrowingArea {...props} singleLine={false} />;
}

/** A Markdown field: the same text area, in a monospace face (the stylesheet names the class). */
export function MarkdownField(props: FieldProps) {
  return (
    <FieldFrame {...props}>
      <textarea
        id={props.id}
        class="markdown"
        rows={8}
        value={textOf(props.value)}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onInput={(event) =>
          props.onChange(textValue(event.currentTarget.value, props.nullable))
        }
      />
    </FieldFrame>
  );
}

export function SelectField(props: FieldProps) {
  const chosen = textOf(props.value);
  // With no choice made and no empty choice to stand for it, the select would show its first option as if it were chosen.
  // The placeholder is not a value: it cannot be picked, and showing it writes nothing.
  const unchosen = !props.nullable && chosen === '';
  return (
    <FieldFrame {...props}>
      <select
        id={props.id}
        value={chosen}
        disabled={props.disabled}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onChange={(event) => {
          const text = event.currentTarget.value;
          props.onChange(textValue(text, props.nullable));
        }}
      >
        {props.nullable && (
          <option value="">{props.strings.clearChoice}</option>
        )}
        {unchosen && (
          <option value="" disabled>
            {props.strings.chooseOption}
          </option>
        )}
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

/** The number a typed text is, or undefined for the empty text and for a text that is no finite number. */
function numberOf(text: string): number | undefined {
  if (text === '') return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

export function NumberField(props: FieldProps) {
  const input = useRef<HTMLInputElement>(null);
  // The box holds text typed since its last change event. A complete number is written as it is typed, and a partly typed one
  // ("-", "1.", "1e") waits for the change event, so the draft keeps the number it had. The held text stands for the draft's
  // number as the last typing left it. Another draw of the form, caused by a change elsewhere, must not put the draft's number
  // over it, so the text it holds is the text it is given again. When that number moves from outside the box (a restore,
  // another tab's choice), the new number wins and the held text is let go.
  const typing = useRef<{ readonly draft: unknown } | undefined>(undefined);
  // `!==` rather than Object.is: negative zero and zero are the same number to the draft, so a zero that reads back after a
  // negative zero was written is not an outside change.
  if (typing.current !== undefined && typing.current.draft !== props.value)
    typing.current = undefined;
  const shown = typeof props.value === 'number' ? String(props.value) : '';
  // A value that was put back shows, also over typed text that is no number: the box reports that as empty.
  useLayoutEffect(() => {
    if (!props.putBack || input.current === null) return;
    typing.current = undefined;
    input.current.value = shown;
  }, [props.putBack]);
  return (
    <FieldFrame {...props}>
      <input
        ref={input}
        id={props.id}
        type="number"
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        value={
          typing.current !== undefined && input.current !== null
            ? input.current.value
            : shown
        }
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        onInput={(event) => {
          const number = numberOf(event.currentTarget.value);
          // A text that is no number yet keeps the number the typing before it held: the form may not have been drawn since that
          // write, so its value is stale. The value the form drew is the fallback when nothing is held.
          const held = typing.current;
          typing.current = {
            draft: number ?? (held !== undefined ? held.draft : props.value),
          };
          if (number !== undefined) props.onChange(number);
        }}
        onChange={(event) => {
          typing.current = undefined;
          const text = event.currentTarget.value;
          if (text === '') props.onChange(props.nullable ? null : '');
          else if (Number.isFinite(Number(text))) props.onChange(Number(text));
        }}
      />
    </FieldFrame>
  );
}

/** A nullable boolean: a select with a clear choice that writes null, as a nullable enum has. */
function NullableBooleanField(props: FieldProps) {
  return (
    <FieldFrame {...props}>
      <select
        id={props.id}
        value={typeof props.value === 'boolean' ? String(props.value) : ''}
        disabled={props.disabled}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onChange={(event) => {
          const text = event.currentTarget.value;
          props.onChange(text === '' ? null : text === 'true');
        }}
      >
        <option value="">{props.strings.clearChoice}</option>
        <option value="true">{props.strings.yes}</option>
        <option value="false">{props.strings.no}</option>
      </select>
    </FieldFrame>
  );
}

export function CheckboxField(props: FieldProps) {
  if (props.nullable) return <NullableBooleanField {...props} />;
  return (
    <FieldFrame {...props}>
      <input
        id={props.id}
        type="checkbox"
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        checked={props.value === true}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
    </FieldFrame>
  );
}

/** A date field. The input is a date or a date-time, as the value is; a change is written when the input commits (a
 *  partly typed date-time is not a change yet). */
export function DateField(props: FieldProps) {
  const { type, input } = dateInputOf(props.value, props.dateTime);
  const box = useRef<HTMLInputElement>(null);
  // A value that was put back shows, also over a partly typed date: the box reports that as empty.
  useLayoutEffect(() => {
    if (props.putBack && box.current !== null) box.current.value = input;
  }, [props.putBack]);
  return (
    <FieldFrame {...props}>
      <input
        ref={box}
        id={props.id}
        type={type}
        value={input}
        disabled={props.disabled}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        onChange={(event) => {
          const next = dateValueOf(
            event.currentTarget.value,
            props.value,
            props.dateTime,
          );
          if (next !== undefined)
            props.onChange(next === null && !props.nullable ? '' : next);
        }}
      />
    </FieldFrame>
  );
}
