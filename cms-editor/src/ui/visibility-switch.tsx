// The "Show on the site" switch of the open document's heading: on while the document is visible, with a line that says what
// that means and the field's help text. It is the document's own field, drawn here and not in the form's body. A switch the
// site cannot turn off stays focusable, so its reason can be read.
import { pathKeyOf } from '../model/expand-state.ts';
import type { FieldPath } from '../model/paths.ts';
import type { Strings } from '../strings/strings.ts';
import { type MarkSource, useChangedMark } from './draft-mark.tsx';
import { FieldDescription } from './fields/field-frame.tsx';

export interface VisibilitySwitchProps {
  /** The field's id: the switch takes it, and the lines under it derive theirs from it. */
  readonly id: string;
  /** Where the field sits in the draft. */
  readonly path: FieldPath;
  readonly source: MarkSource;
  readonly shown: boolean;
  /** The site cannot hide the document. */
  readonly always: boolean;
  readonly disabled: boolean;
  readonly description?: string | undefined;
  readonly error?: string | undefined;
  readonly strings: Strings;
  readonly onChange: (shown: boolean) => void;
}

export function VisibilitySwitch({
  id,
  path,
  source,
  shown,
  always,
  disabled,
  description,
  error,
  strings,
  onChange,
}: VisibilitySwitchProps) {
  const pathKey = pathKeyOf(path);
  const mark = useChangedMark(source, path, pathKey, strings);
  const stateId = `${id}-state`;
  const helpId = `${id}-help`;
  const locked = always || disabled;
  // The field's help text is about hiding, which a document that is always shown cannot do.
  const help = always ? undefined : description;
  const state = always
    ? strings.alwaysShown
    : shown
      ? strings.shownOnSite
      : strings.hiddenOnSite;
  return (
    <div
      class="visibility"
      data-field-path={pathKey}
      data-invalid={error === undefined ? undefined : 'true'}
    >
      <div class="visibility-row">
        {/* aria-disabled, not disabled: the switch keeps the focus, and its line says why it cannot be turned off. */}
        <button
          type="button"
          role="switch"
          id={id}
          class="switch"
          aria-checked={shown}
          aria-disabled={locked ? 'true' : undefined}
          aria-describedby={
            help === undefined ? stateId : `${stateId} ${helpId}`
          }
          onClick={() => {
            if (!locked) onChange(!shown);
          }}
        >
          <span class="switch-track" aria-hidden="true" />
          {strings.showOnSite}
        </button>
        {mark}
      </div>
      <p class="visibility-state" id={stateId}>
        {state}
      </p>
      <FieldDescription id={helpId} text={help} />
      {error !== undefined && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
