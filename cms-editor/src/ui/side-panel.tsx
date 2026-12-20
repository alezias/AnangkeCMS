// The side panel: the documents the page read in its last render (the render's read log), and the dirty
// drafts of the page even when a failed render read none. The documents the probe found the page does not show go into
// collapsed groups, and only the probe's evidence decides it. A document is opened in the form by its button, and a dirty
// draft can be discarded here. With the content tree the panel's list view is two tabs, "On this page" and "All content" (the
// ARIA tabs pattern, with the arrow keys); the chosen tab belongs to the caller, so it outlives the document view.

import { splitDocuments } from '../model/document-split.ts';
import type { ShownFields } from '../model/field-map.ts';
import type { Strings } from '../strings/strings.ts';
import { ContentTree, type ContentTreeProps } from './content-tree.tsx';
import { DocumentLabel } from './document-label.tsx';
import { DraftDot } from './draft-mark.tsx';

/** The two tabs of the list view, in the order they are drawn: the default tab is the second. */
export type ListTab = 'page' | 'all';

const TABS: readonly ListTab[] = ['all', 'page'];

export interface SidePanelProps {
  readonly documents: readonly string[];
  /** The documents with a dirty draft: listed after `documents`, and each has a discard button. */
  readonly dirtyDocuments?: readonly string[];
  /** The page's newest complete probe. Without one, nothing is collapsed. */
  readonly evidence?: ShownFields | undefined;
  /** The document open in the form: it is always listed, never collapsed. */
  readonly openDocument?: string | undefined;
  /** The collections the page reads whole: each has a one-line note under the heading. */
  readonly wholeCollections?: readonly string[];
  readonly strings: Strings;
  /** Opens a document in the form. */
  readonly onOpen: (key: string) => void;
  /** Discards the draft of a dirty document. */
  readonly onDiscardDraft?: (key: string) => void;
  /** The readable name of a document, or undefined while it is not known: a row shows it with the key under it. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** The content tree under the page's documents ("All content"). Without it the panel has the page's list only. */
  readonly content?:
    | Omit<ContentTreeProps, 'strings' | 'dirty' | 'active'>
    | undefined;
  /** The tab shown, when there is a content tree. */
  readonly tab?: ListTab;
  readonly onTab?: (tab: ListTab) => void;
  /** True while a document is open: the list view is then hidden, and keeps its state for the way back. */
  readonly hidden?: boolean;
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
  evidence,
  openDocument,
  wholeCollections = [],
  strings,
  onOpen,
  onDiscardDraft,
  nameOf,
  content,
  tab = 'page',
  onTab,
  hidden = false,
}: SidePanelProps) {
  const dirty = new Set(dirtyDocuments);
  const pinned = new Set(
    openDocument === undefined
      ? dirtyDocuments
      : [...dirtyDocuments, openDocument],
  );
  const split = splitDocuments(
    sidePanelDocuments(documents, dirtyDocuments),
    evidence,
    pinned,
  );
  const item = (key: string) => (
    <li key={key} data-key={key}>
      <button
        type="button"
        aria-current={key === openDocument ? 'true' : undefined}
        onClick={() => onOpen(key)}
      >
        <DocumentLabel
          documentKey={key}
          name={nameOf?.(key)}
          mark={dirty.has(key) ? <DraftDot strings={strings} /> : undefined}
        />
      </button>
      {dirty.has(key) && onDiscardDraft !== undefined && (
        <button
          type="button"
          class="btn-text"
          onClick={() => onDiscardDraft(key)}
        >
          {strings.discardDraft}
        </button>
      )}
    </li>
  );
  const total =
    split.listed.length + split.metadata.length + split.notShown.length;
  const pageList = (
    <>
      {wholeCollections.map((collection) => (
        <p class="note" key={collection}>
          {strings.readsWholeCollection(collection)}
        </p>
      ))}
      {total === 0 && <p>{strings.noDocuments}</p>}
      {split.listed.length > 0 && <ul>{split.listed.map(item)}</ul>}
      {split.metadata.length > 0 && (
        <details>
          <summary>{strings.metadataGroup(split.metadata.length)}</summary>
          <ul>{split.metadata.map(item)}</ul>
        </details>
      )}
      {split.notShown.length > 0 && (
        <details>
          <summary>{strings.readNotShownGroup(split.notShown.length)}</summary>
          <ul>{split.notShown.map(item)}</ul>
        </details>
      )}
    </>
  );
  if (content === undefined)
    return (
      <aside
        id="list-view"
        tabIndex={-1}
        aria-label={strings.documentsHeading}
        hidden={hidden}
      >
        {pageList}
      </aside>
    );
  const labels: Record<ListTab, string> = {
    page: strings.tabOnThisPage,
    all: strings.contentHeading,
  };
  /** The arrow keys move between the tabs and wrap; Home and End go to the ends. The tab reached is chosen and focused. */
  const onTabKeyDown = (event: KeyboardEvent): void => {
    const at = TABS.indexOf(tab);
    const next =
      event.key === 'ArrowRight'
        ? TABS[(at + 1) % TABS.length]
        : event.key === 'ArrowLeft'
          ? TABS[(at + TABS.length - 1) % TABS.length]
          : event.key === 'Home'
            ? TABS[0]
            : event.key === 'End'
              ? TABS[TABS.length - 1]
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onTab?.(next);
    document.getElementById(`list-tab-${next}`)?.focus();
  };
  return (
    <aside
      id="list-view"
      tabIndex={-1}
      aria-label={strings.documentsHeading}
      hidden={hidden}
    >
      <div
        class="list-tabs"
        role="tablist"
        aria-label={strings.tabsLabel}
        onKeyDown={onTabKeyDown}
      >
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`list-tab-${id}`}
            aria-selected={id === tab}
            aria-controls={`list-panel-${id}`}
            tabIndex={id === tab ? 0 : -1}
            onClick={() => onTab?.(id)}
          >
            {labels[id]}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="list-panel-page"
        aria-labelledby="list-tab-page"
        hidden={tab !== 'page'}
      >
        {pageList}
      </div>
      <div
        role="tabpanel"
        id="list-panel-all"
        aria-labelledby="list-tab-all"
        hidden={tab !== 'all'}
      >
        <ContentTree
          {...content}
          strings={strings}
          dirty={dirtyDocuments}
          active={tab === 'all'}
        />
      </div>
    </aside>
  );
}
