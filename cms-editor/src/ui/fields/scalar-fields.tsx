// The widgets of the scalar kinds: one line of text, a text area, Markdown, an enum's select, a number, a
// boolean and a date in the form its value has (the public image widget has its own file). Each writes through `onChange`.
// An empty value is null for a nullable field and the empty text for the others.
import { type ComponentChildren, Fragment } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { dateInputOf, dateValueOf } from '../../model/date-value.ts';
import {
  numberText,
  readNumber,
  steppedNumber,
  valueRead,
} from '../../model/number-text.ts';
import { describedByOf, FieldFrame, requiredAttr } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { GrowingArea, textOf, textValue } from './growing-area.tsx';

/** The way an arrow key moves a number. */
const ARROWS: ReadonlyMap<string, number> = new Map([
  ['ArrowUp', 1],
  ['ArrowDown', -1],
]);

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

/** What a boolean or choice widget shows: the value, or the schema's default while the key is missing. */
function shownOf(props: FieldProps): unknown {
  return props.value === undefined ? props.schemaDefault : props.value;
}

export function SelectField(props: FieldProps) {
  // With the key missing, the schema's default is the choice. Clearing would take the key away, which brings the default
  // back, so no clear choice is offered then.
  const onDefault =
    props.value === undefined && props.schemaDefault !== undefined;
  const chosen = textOf(shownOf(props));
  // An optional choice can be cleared as a nullable one can.
  const clearable = !onDefault && (props.nullable || props.removable === true);
  // With no choice made and no empty choice to stand for it, the select would show its first option as if it were chosen.
  // The placeholder is not a value: it cannot be picked, and showing it writes nothing.
  const unchosen = !clearable && chosen === '';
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
        {clearable && <option value="">{props.strings.clearChoice}</option>}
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

/** A number box's text that is not written, over the number the draft had when it was typed. */
interface Held {
  readonly text: string;
  readonly draft: unknown;
  /** The box was left, or the text was there when the form was drawn: a partly typed text no longer waits. */
  readonly settled: boolean;
}

/** A number, as a text box that reads a comma and a point (`readNumber`). A number is written as it is typed. A text that
 *  reads two ways or is no number is held: the draft keeps its number, and Save is refused at the field. */
export function NumberField(props: FieldProps) {
  const { strings, unread, integer = false } = props;
  const input = useRef<HTMLInputElement>(null);
  const held = useRef<Held | undefined>(undefined);
  const loaded = useRef<string | undefined>(undefined);
  // The number the draft has: the form may not have been drawn since the last write, so its value can be stale.
  const draft = useRef(props.value);
  draft.current = props.value;
  const [, setTurn] = useState(0);
  const redraw = (): void => setTurn((turn) => turn + 1);
  if (loaded.current !== (unread?.scope ?? '')) {
    loaded.current = unread?.scope ?? '';
    held.current =
      unread?.text === undefined
        ? undefined
        : { text: unread.text, draft: props.value, settled: true };
  } else if (
    // `!==` rather than Object.is: negative zero and zero are the same number to the draft.
    held.current !== undefined &&
    held.current.draft !== props.value
  )
    held.current = undefined;
  const numberShown =
    typeof props.value === 'number'
      ? numberText(props.value, strings.decimalSign)
      : '';
  // The box keeps what was typed while it reads as the draft's number (`12,50` for 12.5).
  const typed = input.current?.value;
  const kept =
    typed !== undefined &&
    typeof props.value === 'number' &&
    valueRead(typed, integer) === props.value;
  const shown = held.current?.text ?? (kept ? typed : numberShown);
  const release = (): void => {
    if (held.current === undefined) return;
    held.current = undefined;
    unread?.hold(undefined);
    redraw();
  };
  const write = (value: unknown): void => {
    release();
    draft.current = value;
    props.onChange(value);
  };
  // The store lets a text go when a list above is written; a row that moved holds it again at its new path.
  useLayoutEffect(() => {
    if (held.current !== undefined) unread?.hold(held.current.text);
  });
  // A value that was put back shows, also over a held text.
  const putBack = useRef(props.putBack);
  useLayoutEffect(() => {
    if (putBack.current === props.putBack || input.current === null) return;
    putBack.current = props.putBack;
    release();
    input.current.value = numberShown;
  }, [props.putBack]);
  const take = (text: string): void => {
    const reading = readNumber(text, integer);
    if (reading.kind === 'number') write(reading.value);
    // An emptied box acts at once.
    else if (reading.kind === 'empty') write('');
    else {
      held.current = {
        text,
        draft: draft.current,
        settled: reading.kind !== 'partial',
      };
      unread?.hold(text);
      redraw();
    }
  };
  const reading =
    held.current === undefined
      ? undefined
      : readNumber(held.current.text, integer);
  const choose = (value: number): void => {
    const box = input.current;
    if (box === null) return;
    box.value = numberText(value, strings.decimalSign);
    // The buttons go with the question: the focus stays in the field.
    box.focus();
    write(value);
  };
  let error: ComponentChildren = props.error;
  if (reading?.kind === 'two')
    error = (
      <>
        {strings.whichNumber}{' '}
        {reading.choices.map((choice, index) => (
          <Fragment key={choice}>
            {index > 0 && ' · '}
            <button
              type="button"
              class="number-choice"
              disabled={props.disabled}
              onClick={() => choose(choice)}
            >
              {numberText(choice, strings.decimalSign)}
            </button>
          </Fragment>
        ))}
      </>
    );
  else if (held.current?.settled === true) error = strings.notANumber;
  return (
    <FieldFrame {...props} error={error}>
      <input
        ref={input}
        id={props.id}
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        autoComplete="off"
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        value={shown}
        disabled={props.disabled}
        aria-invalid={error === undefined ? undefined : 'true'}
        onInput={(event) => take(event.currentTarget.value)}
        onChange={() => {
          if (held.current === undefined) return;
          held.current = { ...held.current, settled: true };
          redraw();
        }}
        onKeyDown={(event) => {
          const way = ARROWS.get(event.key);
          if (way === undefined || props.disabled) return;
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
            return;
          event.preventDefault();
          if (held.current !== undefined) return;
          const from = typeof draft.current === 'number' ? draft.current : 0;
          const next = steppedNumber(from, way * (props.step ?? 1));
          event.currentTarget.value = numberText(next, strings.decimalSign);
          write(next);
        }}
      />
    </FieldFrame>
  );
}

/** A nullable boolean: a select with a clear choice that writes null, as a nullable enum has. */
function NullableBooleanField(props: FieldProps) {
  const shown = shownOf(props);
  return (
    <FieldFrame {...props}>
      <select
        id={props.id}
        value={typeof shown === 'boolean' ? String(shown) : ''}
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
        checked={shownOf(props) === true}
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
