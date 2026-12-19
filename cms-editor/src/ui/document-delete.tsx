// Delete, at the end of the form: a red text button under a rule, and its confirmation, which names the document by its readable
// name (the key while no name is known). It is a component of its own so that a name arriving draws this and nothing else: the
// form above it is not drawn again, so a field being typed in keeps its text.
import { useState } from 'preact/hooks';
import type { Strings } from '../strings/strings.ts';

export interface DocumentDeleteProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Deletes the document, once the user confirms. */
  readonly onRemove: (key: string) => void;
  readonly strings: Strings;
}

export function DocumentDelete({
  documentKey,
  nameOf,
  onRemove,
  strings,
}: DocumentDeleteProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div class="form-delete">
      {confirming ? (
        <>
          <p role="alert">
            {strings.confirmDelete(nameOf?.(documentKey) ?? documentKey)}
          </p>
          <button type="button" onClick={() => onRemove(documentKey)}>
            {strings.confirmDeleteAction}
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            {strings.cancel}
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          {strings.deleteDocument}
        </button>
      )}
    </div>
  );
}
