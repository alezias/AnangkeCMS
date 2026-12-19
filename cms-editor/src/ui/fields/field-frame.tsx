// The frame every widget sits in: the label (with the star of a required field), the note beside the field and the error
// under it. The control is inside the label, so the label is the control's name.
import type { ComponentChildren } from 'preact';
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

export function FieldFrame({
  id,
  label,
  mark,
  required,
  pathKey,
  previewPathKey,
  preview,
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
      {note !== undefined && <p class="note">{note}</p>}
      {hint !== undefined && <p class="hint">{hint}</p>}
      {error !== undefined && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
