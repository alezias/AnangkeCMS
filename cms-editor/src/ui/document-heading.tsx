// The heading of the open document: "Editing <name>", with the document's key under it in small muted type. It is a component
// of its own so that a name arriving (which changes what `nameOf` answers) draws the heading again and nothing else: the form
// below it is not drawn again, so a field being typed in keeps its text.
import type { Strings } from '../strings/strings.ts';

export interface DocumentHeadingProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known: the heading then shows the key alone. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
}

export function DocumentHeading({
  documentKey,
  nameOf,
  strings,
}: DocumentHeadingProps) {
  const name = nameOf?.(documentKey);
  return (
    <>
      <h2>{strings.editingDocument(name ?? documentKey)}</h2>
      {name !== undefined && name !== documentKey && (
        <p class="doc-id">{documentKey}</p>
      )}
    </>
  );
}
