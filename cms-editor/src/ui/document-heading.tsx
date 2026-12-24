// The heading of the open document: "Editing <name>", with the document's key under it in small muted type, and, for a
// document with a page, a button to that page. The first two lines are
// there from the first draw, so the form below never moves when a name arrives: the key is known when the document opens, and
// the name is read from the document's own fields until the collection's names come, which only change its text. It is a
// component of its own so that a name arriving (which changes what `nameOf` answers) draws the heading again and nothing
// else: the form below it is not drawn again, so a field being typed in keeps its text.
import { documentName } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import type { Strings } from '../strings/strings.ts';

export interface DocumentHeadingProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known: the heading then names the document from `fields`. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** The data of the document as it was opened, which names it until `nameOf` knows its name (its title, else its id made
   *  readable). Without it the id alone names the document. */
  readonly fields?: unknown;
  /** Shows the document's page. Absent for a document with no page of its own. */
  readonly onOpenPage?: (() => void) | undefined;
  readonly strings: Strings;
  /** What the heading ends with: the switch that shows the document on the site. */
  readonly children?: ComponentChildren;
}

export function DocumentHeading({
  documentKey,
  nameOf,
  fields,
  onOpenPage,
  strings,
  children,
}: DocumentHeadingProps) {
  const name = nameOf?.(documentKey) ?? documentName(documentKey, fields);
  return (
    <>
      <h2 tabIndex={-1} data-document-heading>
        {strings.editingDocument(name)}
      </h2>
      <p class="doc-id">{documentKey}</p>
      {documentKey.startsWith('data:') && (
        <p class="doc-shared">{strings.sharedDocumentNote}</p>
      )}
      {onOpenPage !== undefined && (
        <button
          type="button"
          class="btn-text doc-open-page"
          onClick={onOpenPage}
        >
          {strings.openItsPage}
        </button>
      )}
      {children}
    </>
  );
}
