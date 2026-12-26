// The switch of the open document's heading that shows it on the site: on while the document is visible. It is the
// document's own field, drawn here and not in the form's body. What the state means, with the field's help text, is in a
// bubble above the switch: on hover, on keyboard focus and for a few seconds after a press, so touch gets it too. The text
// stays in the page for a screen reader. A switch the site cannot turn off stays focusable, so its reason can be read.
import { useEffect, useRef, useState } from 'preact/hooks';
import { pathKeyOf } from '../model/expand-state.ts';
import type { FieldPath } from '../model/paths.ts';
import type { Strings } from '../strings/strings.ts';
import { type MarkSource, useChangedMark } from './draft-mark.tsx';
import { FieldDescription } from './fields/field-frame.tsx';

/** How long the bubble stays after a press. */
const BUBBLE_MS = 4000;

export interface VisibilitySwitchProps {
  /** The field's id: the switch takes it, and the lines under it derive theirs from it. */
  readonly id: string;
  /** The field's name, which its help text's button is named with. */
  readonly label: string;
  /** Where the field sits in the draft. */
  readonly path: FieldPath;
  readonly source: MarkSource;
  readonly shown: boolean;
  /** The document has a page of its own: the texts speak of the page. */
  readonly hasPage: boolean;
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
  label,
  path,
  source,
  shown,
  hasPage,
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
      ? strings.shownOnSite(hasPage)
      : strings.hiddenOnSite(hasPage);
  // The bubble stays for a while after a press, and Escape hides it until the pointer, the focus or a press comes back.
  const [pressed, setPressed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setPressed(false);
      setDismissed(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      clearTimeout(timer.current);
    };
  }, []);
  const recall = (): void => setDismissed(false);
  const press = (): void => {
    recall();
    setPressed(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPressed(false), BUBBLE_MS);
    if (!locked) onChange(!shown);
  };
  return (
    <div
      class="visibility"
      data-field-path={pathKey}
      data-invalid={error === undefined ? undefined : 'true'}
    >
      <div
        class={[
          'visibility-row',
          pressed ? 'is-pressed' : '',
          dismissed ? 'is-dismissed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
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
          onClick={press}
          onFocus={recall}
          onPointerEnter={recall}
        >
          <span class="switch-track" aria-hidden="true" />
          {hasPage ? strings.showPageOnSite : strings.showOnSite}
        </button>
        {mark}
        <div class="visibility-bubble">
          <p class="visibility-state" id={stateId}>
            {state}
          </p>
          <FieldDescription
            id={helpId}
            text={help}
            label={label}
            strings={strings}
          />
        </div>
      </div>
      {error !== undefined && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
