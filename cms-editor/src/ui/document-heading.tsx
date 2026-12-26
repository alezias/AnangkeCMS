// The heading of the open document: its name, with its key under it in small muted type, and, for a document with a page the
// preview is not on, a link at the end of the key's line that shows it. The name and the key's line are there from the first
// draw, so the form below never moves when a name arrives: the key is known when the document opens, and the name is read
// from the document's own fields until the collection's names come, which only change its text. It is a component of its own
// so that a name arriving (which changes what `nameOf` answers) draws the heading again and nothing else: the form below it
// is not drawn again, so a field being typed in keeps its text.
import { documentName } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Strings } from '../strings/strings.ts';

export interface DocumentHeadingProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known: the heading then names the document from `fields`. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** The data of the document as it was opened, which names it until `nameOf` knows its name (its title, else its id made
   *  readable). Without it the id alone names the document. */
  readonly fields?: unknown;
  /** Shows the document's page in the preview. Absent for a document with no page of its own, while the preview is on
   *  that page, and while it cannot be asked for one. */
  readonly onShowPage?: (() => void) | undefined;
  /** Shows the page of an item that a click opened on another page: a line on top of the form says so, and the key's line
   *  has no link of its own. */
  readonly onShowItsPage?: (() => void) | undefined;
  readonly strings: Strings;
  /** What the heading ends with: the switch that shows the document on the site. */
  readonly children?: ComponentChildren;
}

export function DocumentHeading({
  documentKey,
  nameOf,
  fields,
  onShowPage,
  onShowItsPage,
  strings,
  children,
}: DocumentHeadingProps) {
  const name = nameOf?.(documentKey) ?? documentName(documentKey, fields);
  return (
    <>
      {onShowItsPage !== undefined && (
        <p class="doc-elsewhere">
          {strings.fromAnotherPage}{' '}
          <PageLink onShow={onShowItsPage} label={strings.showItsPage} />
        </p>
      )}
      <h2 tabIndex={-1} data-document-heading>
        {name}
      </h2>
      <div class="doc-key">
        <p class="doc-id">{documentKey}</p>
        {onShowPage !== undefined && onShowItsPage === undefined && (
          <PageLink onShow={onShowPage} label={strings.viewThisPage} />
        )}
      </div>
      {documentKey.startsWith('data:') && (
        <p class="doc-shared">{strings.sharedDocumentNote}</p>
      )}
      {children}
    </>
  );
}

/** The link to the document's page. The preview that shows that page takes it away: the focus on it goes to the name. */
function PageLink({
  onShow,
  label,
}: {
  readonly onShow: () => void;
  readonly label: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const link = button.current;
    // Runs while the link is still in the page, so it can still tell whether it has the focus.
    return () => {
      if (link === null || document.activeElement !== link) return;
      link
        .closest('section')
        ?.querySelector<HTMLElement>('[data-document-heading]')
        ?.focus();
    };
  }, []);
  return (
    <button type="button" class="doc-page-link" ref={button} onClick={onShow}>
      {label}
    </button>
  );
}
