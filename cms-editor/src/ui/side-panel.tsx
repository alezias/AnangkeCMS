// The side panel: the documents the page read in its last render (the render's read log), and the dirty
// drafts of the page even when a failed render read none. A document is opened in the form by its button, and a dirty
// draft can be discarded here.
import type { Strings } from '../strings/strings.ts';
import { ContentTree, type ContentTreeProps } from './content-tree.tsx';

export interface SidePanelProps {
  readonly documents: readonly string[];
  /** The documents with a dirty draft: listed after `documents`, and each has a discard button. */
  readonly dirtyDocuments?: readonly string[];
  /** The collections the page reads whole: each has a one-line note under the heading. */
  readonly wholeCollections?: readonly string[];
  readonly strings: Strings;
  /** Opens a document in the form. */
  readonly onOpen: (key: string) => void;
  /** Discards the draft of a dirty document. */
  readonly onDiscardDraft?: (key: string) => void;
  /** The content tree under the page's documents ("All content"). Without it the panel has the page's list only. */
  readonly content?: Omit<ContentTreeProps, 'strings' | 'dirty'> | undefined;
}

/** The keys the side panel lists: the render's reads in their order, then each dirty document the render did not read. */
export function sidePanelDocuments(
  documents: readonly string[],
  dirtyDocuments: readonly string[],
): readonly string[] {
  const listed = new Set(documents);
  const keys = [...documents];
  for (const key of dirtyDocuments) {
    if (listed.has(key)) continue;
    listed.add(key);
    keys.push(key);
  }
  return keys;
}

export function SidePanel({
  documents,
  dirtyDocuments = [],
  wholeCollections = [],
  strings,
  onOpen,
  onDiscardDraft,
  content,
}: SidePanelProps) {
  const dirty = new Set(dirtyDocuments);
  const listed = sidePanelDocuments(documents, dirtyDocuments);
  return (
    <aside aria-labelledby="documents-heading">
      <h2 id="documents-heading" tabIndex={-1}>
        {strings.documentsHeading}
      </h2>
      {wholeCollections.map((collection) => (
        <p class="note" key={collection}>
          {strings.readsWholeCollection(collection)}
        </p>
      ))}
      {listed.length === 0 ? (
        <p>{strings.noDocuments}</p>
      ) : (
        <ul>
          {listed.map((key) => (
            <li key={key} data-key={key}>
              <button type="button" onClick={() => onOpen(key)}>
                {key}
              </button>
              {dirty.has(key) && onDiscardDraft !== undefined && (
                <button type="button" onClick={() => onDiscardDraft(key)}>
                  {strings.discardDraft}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {content !== undefined && (
        <ContentTree {...content} strings={strings} dirty={dirtyDocuments} />
      )}
    </aside>
  );
}
