// Delete, at the end of the form: a red text button under a rule. Pressing it asks the server who uses the document first. A
// document that a field names is not deleted from here: its places are listed, each a button that opens that field, and no
// Delete is offered. Otherwise, or when the server cannot answer, its confirmation names the document by its readable name (the
// key while no name is known) and has the one filled, red button of the decision. It is a component of its own so that a name
// arriving draws this and nothing else: the form above it is not drawn again, so a field being typed in keeps its text.
import type { DocumentUsageBody } from 'cms-contract';
import { useState } from 'preact/hooks';
import type { DocumentSession } from '../model/document-session.ts';
import type { Strings } from '../strings/strings.ts';

type Place = DocumentUsageBody['places'][number];

export interface DocumentDeleteProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Deletes the document, once the user confirms. */
  readonly onRemove: (key: string) => void;
  /** Asks who uses the document, and opens the field of a place. */
  readonly session: DocumentSession;
  readonly strings: Strings;
}

export function DocumentDelete({
  documentKey,
  nameOf,
  onRemove,
  session,
  strings,
}: DocumentDeleteProps) {
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [places, setPlaces] = useState<readonly Place[] | undefined>(undefined);
  async function ask(): Promise<void> {
    setAsking(true);
    const found = await session.usersOf(documentKey);
    setAsking(false);
    if (found !== undefined && found.length > 0) setPlaces(found);
    else setConfirming(true);
  }
  async function openPlace(place: Place): Promise<void> {
    await session.open(place.document);
    if (session.current.peek()?.key !== place.document) return;
    session.expand.reveal(place.path, 'form');
  }
  return (
    <div class="form-delete">
      {places !== undefined ? (
        <>
          <p role="alert">{strings.deleteInUse}</p>
          {places.map((place, at) => (
            <button
              key={at}
              type="button"
              class="btn-cta"
              onClick={() => void openPlace(place)}
            >
              {place.section === undefined
                ? place.title
                : strings.fieldPathLabel([place.title, place.section])}
            </button>
          ))}
        </>
      ) : confirming ? (
        <>
          <p role="alert">
            {strings.confirmDelete(nameOf?.(documentKey) ?? documentKey)}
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
          disabled={asking}
          onClick={() => void ask()}
        >
          {strings.deleteDocument}
        </button>
      )}
    </div>
  );
}
