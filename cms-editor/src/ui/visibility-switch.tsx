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
  // The bubble stays for a while after a press, and an open help text keeps it until the text folds again. Escape hides it
  // until the pointer, the focus or a press comes back.
  const [pressed, setPressed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const textOpen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rowEl = useRef<HTMLDivElement>(null);
  const switchEl = useRef<HTMLButtonElement>(null);
  const hideSoon = (): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPressed(false), BUBBLE_MS);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Focus moves to the switch first: its focus would show the bubble again, and the dismissal below must win.
      const bubble = rowEl.current?.querySelector('.visibility-bubble');
      if (bubble?.contains(document.activeElement) === true) {
        switchEl.current?.focus();
      }
      setPressed(false);
      setDismissed(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      clearTimeout(timer.current);
    };
  }, []);
  // Focus anywhere in the row brings the bubble back, the switch's and its help text's button's alike.
  const recall = (): void => setDismissed(false);
  const press = (): void => {
    recall();
    setPressed(true);
    if (textOpen.current) clearTimeout(timer.current);
    else hideSoon();
    if (!locked) onChange(!shown);
  };
  const onTextOpen = (open: boolean): void => {
    textOpen.current = open;
    if (open) {
      clearTimeout(timer.current);
      setPressed(true);
    } else hideSoon();
  };
  return (
    <div
      class="visibility"
      data-field-path={pathKey}
      data-invalid={error === undefined ? undefined : 'true'}
    >
      <div
        ref={rowEl}
        class={[
          'visibility-row',
          pressed ? 'is-pressed' : '',
          dismissed ? 'is-dismissed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onFocusCapture={recall}
      >
        {/* aria-disabled, not disabled: the switch keeps the focus, and its line says why it cannot be turned off. */}
        <button
          ref={switchEl}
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
            onOpenChange={onTextOpen}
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
