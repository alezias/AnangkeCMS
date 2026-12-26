// Delete, at the end of the form: a red text button under a rule. Pressing it asks the server who uses the document first. A
// document that a field names is not deleted from here: its places are listed, each a button that opens that field, with a
// Cancel, and no Delete is offered. Otherwise, or when the server cannot answer, its confirmation names the document by its
// readable name (the key while no name is known) and has the one filled, red button of the decision. It is a component of its
// own so that a name arriving draws this and nothing else: the form above it is not drawn again, so a field being typed in
// keeps its text.
import { useState } from 'preact/hooks';
import type { ClickTarget } from '../model/click-to-edit.ts';
import type { UsageButtons } from '../model/usage-places.ts';
import type { Strings } from '../strings/strings.ts';

export interface DocumentDeleteProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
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
  onRemove,
  usersOf,
  onOpen,
  strings,
}: DocumentDeleteProps) {
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [places, setPlaces] = useState<UsageButtons | undefined>(undefined);
  const name = nameOf?.(documentKey) ?? documentKey;
  async function ask(): Promise<void> {
    setAsking(true);
    const found = await usersOf(documentKey);
    setAsking(false);
    if (found?.buttons.length) setPlaces(found);
    else setConfirming(true);
  }
  return (
    <div class="form-delete">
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
          <p role="alert">{strings.confirmDelete(name)}</p>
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
          disabled={asking}
          onClick={() => void ask()}
        >
          {strings.deleteDocument}
        </button>
      )}
    </div>
  );
}
