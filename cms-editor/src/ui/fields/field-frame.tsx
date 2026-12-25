// The frame every widget sits in: the label (with the star of a required field), the note beside the field and the error
// under it. The control is inside the label, so the label is the control's name.
import type { ComponentChildren } from 'preact';
import { idOfDescription } from '../../model/field-ids.ts';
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

/** The site's help text for a group, a list or a block, under its heading; nothing when there is none. A fieldset or a details
 *  names it in `aria-describedby` with the same id. */
export function FieldDescription({
  id,
  text,
}: {
  readonly id: string;
  readonly text: string | undefined;
}) {
  if (text === undefined) return null;
  return (
    <p class="field-description" id={id}>
      {text}
    </p>
  );
}

export function FieldFrame({
  id,
  label,
  description,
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
      <FieldDescription id={idOfDescription(id)} text={description} />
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
