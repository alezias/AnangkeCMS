// The heading of the open document: its name, with its key beside it in small muted type, on one line, and under them the
// chip of a shared document and the link to the document's page, when it has them. Name and key are there from the
// first draw, so the form below never moves when a name arrives: the key is known when the document opens, and the name is
// read from the document's own fields until the collection's names come, which only change its text. It is a component of its
// own so that a name arriving (which changes what `nameOf` answers) draws the heading again and nothing else: the form below
// it is not drawn again, so a field being typed in keeps its text. A document that was never saved is named as its title is
// typed, by a signal that only this and the Delete button read.
import type { ReadonlySignal } from '@preact/signals';
import { documentName } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Strings } from '../strings/strings.ts';

/** The chip's id, which the heading is described by. */
const CHIP_ID = 'document-shared-chip';

export interface DocumentHeadingProps {
  readonly documentKey: string;
  /** The readable name of a document, or undefined while it is not known: the heading then names the document from `fields`. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Names a document from its fields, with what the schema and the settings file say of it. */
  readonly nameFrom?: ((key: string, fields: unknown) => string) | undefined;
  /** The data of the document as it was opened, which names it until `nameOf` knows its name (its title, else its id made
   *  readable). Without it the id alone names the document. */
  readonly fields?: unknown;
  /** The typed name of a document that was never saved, which is its name while there is one. */
  readonly typed?: ReadonlySignal<string | undefined> | undefined;
  /** What stays at the top of the form once the heading has scrolled away, given the document's name. */
  readonly bar?: ((name: string) => ComponentChildren) | undefined;
  /** Takes the preview to the document's own page. With it, a link at the end of the line under the name offers it. */
  readonly onSeePage?: (() => void) | undefined;
  /** The document is one the page's list puts under "Shared across the site": a chip under its name says so. */
  readonly shared?: boolean;
  readonly strings: Strings;
  /** What the heading ends with: the switch that shows the document on the site. */
  readonly children?: ComponentChildren;
}

/** The name of the open document, for its heading and its Delete: the typed one while it was never saved, else its
 *  listed one, else one from its fields. Reading it in a render draws that render again when the name changes. */
export function headingName(
  key: string,
  nameOf: DocumentHeadingProps['nameOf'],
  fields: unknown,
  typed: DocumentHeadingProps['typed'],
  nameFrom: DocumentHeadingProps['nameFrom'] = documentName,
): string {
  return typed?.value ?? nameOf?.(key) ?? nameFrom(key, fields);
}

export function DocumentHeading({
  documentKey,
  nameOf,
  nameFrom,
  fields,
  typed,
  bar,
  onSeePage,
  shared = false,
  strings,
  children,
}: DocumentHeadingProps) {
  const name = headingName(documentKey, nameOf, fields, typed, nameFrom);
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
        {(shared || onSeePage !== undefined) && (
          <div class="doc-more">
            {shared && (
              <span class="doc-chip" id={CHIP_ID}>
                {strings.sharedChip}
              </span>
            )}
            {onSeePage !== undefined && (
              <SeePageLink label={strings.seeItsPage} onPress={onSeePage} />
            )}
          </div>
        )}
      </div>
      {children}
    </>
  );
}

/** The link that takes the preview to the document's page. A press with the pointer leaves the focus where it is. The link
 *  goes once the preview is there, or cannot be asked for a page: a focus on it then goes to the document's name. */
function SeePageLink({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}) {
  const link = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const own = link.current as HTMLButtonElement;
    const title = own.closest('.doc-title') as Element;
    return () => {
      if (document.activeElement === own)
        title
          .querySelector<HTMLElement>('[data-document-heading]')
          ?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <span class="see-page-end">
      <button
        type="button"
        class="see-page"
        ref={link}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onPress}
      >
        {label}
      </button>
    </span>
  );
}
