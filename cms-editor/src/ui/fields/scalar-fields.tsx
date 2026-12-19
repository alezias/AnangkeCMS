// The widgets of the scalar kinds: one line of text, a text area, Markdown, an enum's select, a number, a
// boolean and a date in the form its value has (the public image widget has its own file). Each writes through `onChange`.
// An empty value is null for a nullable field and the empty text for the others.
import { useRef } from 'preact/hooks';
import { dateInputOf, dateValueOf } from '../../model/date-value.ts';
import { FieldFrame } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';

/** The text a string field shows: the value when it is a string, else the empty text. */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The value of a typed text: null for an empty text of a nullable field. */
function textValue(text: string, nullable: boolean): string | null {
  return text === '' && nullable ? null : text;
}

export function TextLineField(props: FieldProps) {
  return (
    <FieldFrame {...props}>
      <input
        id={props.id}
        type="text"
        value={textOf(props.value)}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        onInput={(event) =>
          props.onChange(textValue(event.currentTarget.value, props.nullable))
        }
      />
    </FieldFrame>
  );
}

export function TextAreaField(props: FieldProps) {
  return (
    <FieldFrame {...props}>
      <textarea
        id={props.id}
        rows={4}
        value={textOf(props.value)}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        onInput={(event) =>
          props.onChange(textValue(event.currentTarget.value, props.nullable))
        }
      />
    </FieldFrame>
  );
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
        onInput={(event) =>
          props.onChange(textValue(event.currentTarget.value, props.nullable))
        }
      />
    </FieldFrame>
  );
}

export function SelectField(props: FieldProps) {
  return (
    <FieldFrame {...props}>
      <select
        id={props.id}
        value={textOf(props.value)}
        disabled={props.disabled}
        onChange={(event) => {
          const text = event.currentTarget.value;
          props.onChange(textValue(text, props.nullable));
        }}
      >
        {props.nullable && (
          <option value="">{props.strings.clearChoice}</option>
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

export function NumberField(props: FieldProps) {
  const input = useRef<HTMLInputElement>(null);
  // The box holds text typed since its last change event, such as a number and its decimal point before the digits that follow.
  // Another draw of the form, caused by a change elsewhere, must not put the draft's number over it, so the text it holds is the
  // text it is given again. It keeps the draft's number as it was when the typing began: when that number moves from outside
  // the box (a restore, another tab's choice), the new number wins and the held text is let go.
  const typing = useRef<{ readonly began: unknown } | undefined>(undefined);
  if (
    typing.current !== undefined &&
    !Object.is(typing.current.began, props.value)
  )
    typing.current = undefined;
  const shown = typeof props.value === 'number' ? String(props.value) : '';
  return (
    <FieldFrame {...props}>
      <input
        ref={input}
        id={props.id}
        type="number"
        value={
          typing.current !== undefined && input.current !== null
            ? input.current.value
            : shown
        }
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : 'true'}
        onInput={() => {
          typing.current ??= { began: props.value };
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
  return (
    <FieldFrame {...props}>
      <input
        id={props.id}
        type={type}
        value={input}
        disabled={props.disabled}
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
