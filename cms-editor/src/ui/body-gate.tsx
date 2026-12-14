// The place of the Markdown body in the form (3.10g): the text area itself, a button that adds it, or a collapsed note over it.
// The text area is the form's own (`children`); this part only decides whether, and how, it is shown. The view is the draft's:
// the text is never hidden, and a gate that was opened stays open, so deleting all the text does not take the field away.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { BodyView } from '../model/body-view.ts';
import { idOfBody } from '../model/field-ids.ts';
import type { Strings } from '../strings/strings.ts';

export interface BodyGateProps {
  readonly view: BodyView;
  readonly disabled: boolean;
  readonly strings: Strings;
  /** The body's text area, with its label. */
  readonly children: ComponentChildren;
}

export function BodyGate({
  view: drafted,
  disabled,
  strings,
  children,
}: BodyGateProps) {
  const [added, setAdded] = useState(false);
  // A field the form showed stays while the author empties it: a text area that was there, or opened with text, does not give way
  // to the button or vanish under the cursor. The button is for a document that opened with an empty body only.
  const kept = useRef<'field' | 'collapsed' | undefined>(undefined);
  if (drafted === 'field' || drafted === 'collapsed') kept.current = drafted;
  const view =
    (drafted === 'add' || drafted === 'none') && kept.current !== undefined
      ? kept.current
      : drafted;
  // The click shows the field; the focus goes to it once it is rendered.
  useEffect(() => {
    if (added) document.getElementById(idOfBody())?.focus();
  }, [added]);
  if (view === 'none') return null;
  if (view === 'collapsed')
    return (
      <details class="body-collapsed">
        <summary>{strings.bodyNotShown}</summary>
        {children}
      </details>
    );
  // A read-only document has no text to add.
  if (view === 'add' && !added && disabled) return null;
  if (view === 'add' && !added)
    return (
      <p class="body-add">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setAdded(true)}
        >
          {strings.addBodyText}
        </button>
      </p>
    );
  return <>{children}</>;
}
