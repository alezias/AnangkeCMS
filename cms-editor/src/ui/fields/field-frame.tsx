// The frame every widget sits in: the label (with the star of a required field), the note beside the field and the error
// under it. The control is inside the label, so the label is the control's name.
import { CODE_PATTERN } from 'cms-contract';
import { type ComponentChildren, createContext } from 'preact';
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { idOfDescription } from '../../model/field-ids.ts';
import type { Strings } from '../../strings/strings.ts';
import { AlsoLine } from '../also-line.tsx';
import type { FieldProps } from './field-props.ts';

export interface FieldFrameProps extends FieldProps {
  readonly children: ComponentChildren;
  /** A fact about the field's value, shown under it, that does not block saving. */
  readonly hint?: string | undefined;
}

/** The `aria-required` attribute of a control: "true" for a required field, none otherwise. */
export function requiredAttr(required: boolean): 'true' | undefined {
  return required ? 'true' : undefined;
}

/** The `aria-describedby` of a control: the id of the field's help text, or none when the field has no description. */
export function describedByOf(
  props: Pick<FieldProps, 'id' | 'description'>,
): string | undefined {
  return props.description === undefined
    ? undefined
    : idOfDescription(props.id);
}

/** The most drawn lines of a help text before it folds behind its button. */
const FOLDED_LINES = 2;

/** The drawn lines of an element's text: its full height, folded or not, over the height of one line. */
function drawnLinesOf(element: HTMLElement): number {
  return Math.round(
    element.scrollHeight /
      Number.parseFloat(getComputedStyle(element).lineHeight),
  );
}

/** The value a code of a help text draws as, or undefined to draw the code as written. */
type CodeText = (name: string) => string | undefined;

/** The values of the codes in the help texts under it. The form provides them; with none, every code is drawn as written. */
export const CodeContext = createContext<CodeText>(() => undefined);

/** A help text with each code it names drawn as the code, with its value beside it, when the form has a value for it. The
 *  value is text. Any other code is drawn as it is written. */
function withCodes(text: string, codeText: CodeText): ComponentChildren {
  return text.split(CODE_PATTERN).map((part, index) => {
    if (index % 2 === 0) return part;
    const value = codeText(part);
    if (value === undefined) return `{${part}}`;
    return (
      <span class="code-value">
        <code>{`{${part}}`}</code>
        <b>{value}</b>
      </span>
    );
  });
}

export interface FieldDescriptionProps {
  /** The id `aria-describedby` names: it holds the whole text, drawn or not. */
  readonly id: string;
  readonly text: string | undefined;
  /** The name of what the text describes. The button that opens a long text is named with it. */
  readonly label: string;
  readonly strings: Pick<Strings, 'showMore' | 'showLess'>;
  /** The text is kept for `aria-describedby` but not drawn: the item of a list of simple values after its first. */
  readonly hidden?: boolean | undefined;
  /** Told when the text opens in full or folds again, so a bubble that holds the text can stay open while it is read. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

/** The site's help text: under a label, a list's or a group's heading, or a block's. It draws at most two lines. A longer text
 *  folds, and its button opens it in full; the lines are counted again when the width of the text changes. Nothing when the
 *  field has no text. */
export function FieldDescription({
  id,
  text,
  label,
  strings,
  hidden = false,
  onOpenChange,
}: FieldDescriptionProps) {
  // The text's own element is the one that folds, so its lines are the ones counted.
  const textEl = useRef<HTMLSpanElement>(null);
  const [folded, setFolded] = useState(false);
  const [open, setOpen] = useState(false);
  const codeText = useContext(CodeContext);
  useLayoutEffect(() => {
    const el = textEl.current;
    // An open text is inline, beside its button, so it has no height of its own to count: the last count holds until it
    // folds again.
    if (el === null || hidden || open) return;
    const measure = () => setFolded(drawnLinesOf(el) > FOLDED_LINES);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, hidden, open]);
  if (text === undefined) return null;
  // A hidden text has no button, and a text of one or two lines has none.
  const long = folded && !hidden;
  const toggle = open ? strings.showLess : strings.showMore;
  let state = 'field-description';
  if (long)
    state = open ? 'field-description is-open' : 'field-description is-folded';
  return (
    <p class={state} hidden={hidden}>
      {/* The text has its own element, so the button is not part of what `aria-describedby` reads. */}
      <span id={id} class="field-description-text" ref={textEl}>
        {withCodes(text, codeText)}
      </span>
      {long && (
        <button
          type="button"
          class="field-description-toggle"
          aria-expanded={open}
          aria-controls={id}
          aria-label={`${toggle}: ${label}`}
          onClick={() => {
            setOpen(!open);
            onOpenChange?.(!open);
          }}
        >
          {toggle}
        </button>
      )}
    </p>
  );
}

export function FieldFrame({
  id,
  label,
  description,
  descriptionHidden,
  mark,
  undo,
  required,
  pathKey,
  previewPathKey,
  preview,
  onGoToPage,
  note,
  hint,
  error,
  strings,
  children,
}: FieldFrameProps) {
  return (
    <div
      class="field"
      data-field-path={pathKey}
      data-preview-path={previewPathKey}
      data-invalid={error === undefined ? undefined : 'true'}
    >
      {/* The button is beside the label, not inside it: the field keeps its name, and a press does not focus the control. */}
      <div class="label-line">
        <label htmlFor={id}>
          <span class="label">
            {label}
            {required && (
              <span class="required" aria-hidden="true">
                *
              </span>
            )}
            {mark}
          </span>
        </label>
        {undo}
      </div>
      <FieldDescription
        id={idOfDescription(id)}
        text={description}
        label={label}
        strings={strings}
        hidden={descriptionHidden}
      />
      {children}
      {preview?.mark === 'not-shown' && (
        <p class="note field-mark">{strings.notShownOnPage}</p>
      )}
      {preview?.mark === 'metadata' && (
        <p class="note field-mark">{strings.usedInMetadata}</p>
      )}
      {preview?.hasBody === true && (
        <div class="field-preview">
          <button
            type="button"
            data-preview-action="show"
            onClick={preview.onShow}
          >
            {strings.showInPreview}
          </button>
          {preview.result === 'hidden' && (
            <p class="note" role="status">
              {strings.hiddenOnPage}
            </p>
          )}
          {preview.result === 'no' && (
            <p class="note" role="status">
              {strings.notFoundOnPage}
            </p>
          )}
        </div>
      )}
      {onGoToPage !== undefined && (
        <div class="field-preview">
          <button type="button" data-preview-action="go" onClick={onGoToPage}>
            {strings.goToPage}
          </button>
        </div>
      )}
      {note !== undefined && <p class="note">{note}</p>}
      {hint !== undefined && <p class="hint">{hint}</p>}
      {error !== undefined && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <AlsoLine pathKey={pathKey} />
    </div>
  );
}
