// Delete, at the end of the form: a red text button with a bin, that names the document as the heading does. Pressing it
// asks the server who uses the document first. A document that a field names is not deleted from here: its places are
// listed, each a button that opens that field, with a Cancel, and no Delete is offered. Otherwise, or when the server cannot
// answer, its confirmation names it the same way and has the one filled, red button of the decision. A document that was
// never saved has no file to speak of. It is a component of its own so that a name arriving, or typed, draws this and
// nothing else: the form above it is not drawn again, so a field being typed in keeps its text.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ClickTarget } from '../model/click-also.ts';
import type { UsageButtons } from '../model/usage-places.ts';
import type { Strings } from '../strings/strings.ts';
import { type DocumentHeadingProps, headingName } from './document-heading.tsx';
import { Icon } from './icons.tsx';
import { revealAboveSaveBar } from './reveal-target.ts';

export interface DocumentDeleteProps {
  readonly documentKey: string;
  /** What names the document, as for its heading. */
  readonly nameOf?: DocumentHeadingProps['nameOf'];
  readonly nameFrom?: DocumentHeadingProps['nameFrom'];
  readonly fields?: unknown;
  readonly typed?: DocumentHeadingProps['typed'];
  /** Deletes the document, once the user confirms. */
  readonly onRemove: (key: string) => void;
  /** Asks who uses the document: one button per place that names it, and the places past the shown ones, or undefined when
   *  the server cannot answer. */
  readonly usersOf: (key: string) => Promise<UsageButtons | undefined>;
  /** Opens the field a place's button names. */
  readonly onOpen?: ((target: ClickTarget) => void) | undefined;
  readonly strings: Strings;
}

export function DocumentDelete({
  documentKey,
  nameOf,
  nameFrom,
  fields,
  typed,
  onRemove,
  usersOf,
  onOpen,
  strings,
}: DocumentDeleteProps) {
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [places, setPlaces] = useState<UsageButtons | undefined>(undefined);
  const name = headingName(documentKey, nameOf, fields, typed, nameFrom);
  const block = useRef<HTMLDivElement>(null);
  // The question, and the list of places, open with their buttons in view.
  useLayoutEffect(() => {
    if (confirming || places !== undefined)
      revealAboveSaveBar(block.current as HTMLDivElement);
  }, [confirming, places]);
  async function ask(): Promise<void> {
    setAsking(true);
    const found = await usersOf(documentKey);
    setAsking(false);
    if (found?.buttons.length) setPlaces(found);
    else setConfirming(true);
  }
  return (
    <div class="form-delete" ref={block}>
      {places !== undefined ? (
        <>
          <p role="alert">{strings.deleteInUse(name)}</p>
          <ul>
            {places.buttons.map((place) => (
              <li>
                <button
                  type="button"
                  class="btn-text delete-place"
                  onClick={() => onOpen?.(place.target)}
                >
                  {place.label}
                </button>
              </li>
            ))}
            {places.more > 0 && <li>{strings.placesMore(places.more)}</li>}
          </ul>
          <p>
            <button
              type="button"
              class="btn-cta"
              onClick={() => setPlaces(undefined)}
            >
              {strings.cancel}
            </button>
          </p>
        </>
      ) : confirming ? (
        <>
          <p role="alert">
            {typed?.value === undefined
              ? strings.confirmDelete(name)
              : strings.confirmDeleteNew(name)}
          </p>
          <button
            type="button"
            class="btn-cta btn-danger-filled"
            onClick={() => onRemove(documentKey)}
          >
            {strings.confirmDeleteAction}
          </button>
          <button
            type="button"
            class="btn-cta"
            onClick={() => setConfirming(false)}
          >
            {strings.cancel}
          </button>
        </>
      ) : (
        <button
          type="button"
          class="btn-danger-text"
          title={name}
          disabled={asking}
          onClick={() => void ask()}
        >
          <Icon name="trash" />
          <span>{strings.deleteDocument(name)}</span>
        </button>
      )}
    </div>
  );
}
