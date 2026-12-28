// The heading of the open document: its name, with its key beside it in small muted type, on one line. Both are there from the
// first draw, so the form below never moves when a name arrives: the key is known when the document opens, and the name is
// read from the document's own fields until the collection's names come, which only change its text. It is a component of its
// own so that a name arriving (which changes what `nameOf` answers) draws the heading again and nothing else: the form below
// it is not drawn again, so a field being typed in keeps its text.
import { documentName } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import type { Strings } from '../strings/strings.ts';

/** The chip's id, which the heading is described by. */
const CHIP_ID = 'document-shared-chip';

export interface DocumentHeadingProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known: the heading then names the document from `fields`. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** The data of the document as it was opened, which names it until `nameOf` knows its name (its title, else its id made
   *  readable). Without it the id alone names the document. */
  readonly fields?: unknown;
  /** What stays at the top of the form once the heading has scrolled away, given the document's name. */
  readonly bar?: ((name: string) => ComponentChildren) | undefined;
  /** The switch between the page the person was on and the document's own page, under the name. */
  readonly pageSwitch?: ComponentChildren;
  /** The document is one the page's list puts under "Shared across the site": a chip beside its key says so. */
  readonly shared?: boolean;
  readonly strings: Strings;
  /** What the heading ends with: the switch that shows the document on the site. */
  readonly children?: ComponentChildren;
}

export function DocumentHeading({
  documentKey,
  nameOf,
  fields,
  bar,
  pageSwitch,
  shared = false,
  strings,
  children,
}: DocumentHeadingProps) {
  const name = nameOf?.(documentKey) ?? documentName(documentKey, fields);
  return (
    <>
      {bar?.(name)}
      <div class="doc-title">
        <h2
          tabIndex={-1}
          data-document-heading
          title={name}
          aria-describedby={shared ? CHIP_ID : undefined}
        >
          {name}
        </h2>
        <p class="doc-id" title={documentKey}>
          {documentKey}
        </p>
        {shared && (
          <span class="doc-chip" id={CHIP_ID}>
            {strings.sharedChip}
          </span>
        )}
      </div>
      {pageSwitch}
      {documentKey.startsWith('data:') && (
        <p class="doc-shared">{strings.sharedDocumentNote}</p>
      )}
      {children}
    </>
  );
}
