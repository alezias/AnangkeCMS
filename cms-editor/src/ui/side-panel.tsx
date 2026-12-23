// The side panel: the documents of the page, in groups. "This page" holds the collection entries the page shows, its own
// first; "Shared across the site" holds the data documents it shows; two collapsed groups hold the documents it reads and
// does not show, and only the probe's evidence decides it. "Unsaved changes" holds every draft of every page, each with a
// discard button. A document is opened in the form by its button. With the content tree the panel's list view is two tabs:
// the page's name, and "All content" (the ARIA tabs pattern, with the arrow keys). The chosen tab belongs to the caller, so
// it outlives the document view.

import type { ShownFields } from '../model/field-map.ts';
import { pageGroupsOf } from '../model/page-groups.ts';
import type { Strings } from '../strings/strings.ts';
import { ContentTree, type ContentTreeProps } from './content-tree.tsx';
import { DocumentLabel } from './document-label.tsx';
import { DraftDot } from './draft-mark.tsx';

/** The two tabs of the list view, in the order they are drawn: the default tab is the second. */
export type ListTab = 'page' | 'all';

const TABS: readonly ListTab[] = ['all', 'page'];

export interface SidePanelProps {
  /** The collection entries and data documents the page read. */
  readonly documents: readonly string[];
  /** The documents with a dirty draft, on any page: each is in "Unsaved changes", which has a discard button for each. */
  readonly dirtyDocuments?: readonly string[];
  /** The page's newest complete probe. Without one, nothing is collapsed. */
  readonly evidence?: ShownFields | undefined;
  /** The document open in the form: it is always listed, never collapsed. */
  readonly openDocument?: string | undefined;
  /** The page's own document: always listed, and first under "This page". */
  readonly own?: string | undefined;
  /** The page's name, the label of its tab. Without one the tab reads "Page". */
  readonly pageName?: string | undefined;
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

interface DocumentRowProps {
  readonly documentKey: string;
  /** The open document's row is marked current. */
  readonly current: boolean;
  /** A row of a document with a draft shows the mark. */
  readonly dirty: boolean;
  readonly name: string | undefined;
  readonly strings: Strings;
  readonly onOpen: (key: string) => void;
  /** Its discard button, when the row has one. */
  readonly onDiscard?: ((key: string) => void) | undefined;
}

/** One document of a list: its button opens it, and its discard button, when it has one, discards the draft. */
function DocumentRow({
  documentKey,
  current,
  dirty,
  name,
  strings,
  onOpen,
  onDiscard,
}: DocumentRowProps) {
  return (
    <li data-key={documentKey}>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        onClick={() => onOpen(documentKey)}
      >
        <DocumentLabel
          documentKey={documentKey}
          name={name}
          mark={dirty ? <DraftDot strings={strings} /> : undefined}
        />
      </button>
      {onDiscard !== undefined && (
        <button
          type="button"
          class="btn-text"
          onClick={() => onDiscard(documentKey)}
        >
          {strings.discardDraft}
        </button>
      )}
    </li>
  );
}

export interface UnsavedGroupProps {
  /** The documents with an unsaved draft, one row each. Nothing is drawn for an empty list. */
  readonly documents: readonly string[];
  /** The open document: its row is marked current. */
  readonly openDocument?: string | undefined;
  /** The readable name of a document, or undefined while it is not known: a row shows it with the key under it. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
  /** Opens a document in the form. */
  readonly onOpen: (key: string) => void;
  /** Discards a draft. Without it, the rows have no discard button. */
  readonly onDiscard?: ((key: string) => void) | undefined;
}

/**
 * "Unsaved changes (N)": every draft of every page, each row with its discard button. It takes its documents and
 * callbacks as props and depends on nothing around it, so a view other than the page's list can mount it.
 */
export function UnsavedGroup({
  documents,
  openDocument,
  nameOf,
  strings,
  onOpen,
  onDiscard,
}: UnsavedGroupProps) {
  if (documents.length === 0) return null;
  return (
    <section class="list-group" aria-labelledby="list-group-unsaved">
      <h3 id="list-group-unsaved">{strings.unsavedGroup(documents.length)}</h3>
      <ul>
        {documents.map((key) => (
          <DocumentRow
            key={key}
            documentKey={key}
            current={key === openDocument}
            dirty
            name={nameOf?.(key)}
            strings={strings}
            onOpen={onOpen}
            onDiscard={onDiscard}
          />
        ))}
      </ul>
    </section>
  );
}

export function SidePanel({
  documents,
  dirtyDocuments = [],
  evidence,
  openDocument,
  own,
  pageName,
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
  const groups = pageGroupsOf({
    documents,
    dirtyDocuments,
    evidence,
    openDocument,
    own,
  });
  /** A row opens its document. A draft's row shows the mark. */
  const item = (key: string) => (
    <DocumentRow
      key={key}
      documentKey={key}
      current={key === openDocument}
      dirty={dirty.has(key)}
      name={nameOf?.(key)}
      strings={strings}
      onOpen={onOpen}
    />
  );
  const total =
    groups.thisPage.length +
    groups.shared.length +
    groups.metadata.length +
    groups.notShown.length;
  const pageList = (
    <>
      {wholeCollections.map((collection) => (
        <p class="note" key={collection}>
          {strings.readsWholeCollection(collection)}
        </p>
      ))}
      {total === 0 && <p>{strings.noDocuments}</p>}
      {groups.thisPage.length > 0 && (
        <section class="list-group" aria-labelledby="list-group-this-page">
          <h3 id="list-group-this-page">{strings.thisPage}</h3>
          <ul>{groups.thisPage.map((key) => item(key))}</ul>
        </section>
      )}
      {groups.shared.length > 0 && (
        <section
          class="list-group list-group-shared"
          aria-labelledby="list-group-shared"
        >
          <h3 id="list-group-shared">{strings.sharedGroup}</h3>
          <ul>{groups.shared.map((key) => item(key))}</ul>
        </section>
      )}
      {groups.metadata.length > 0 && (
        <details>
          <summary>{strings.metadataGroup(groups.metadata.length)}</summary>
          <ul>{groups.metadata.map((key) => item(key))}</ul>
        </details>
      )}
      {groups.notShown.length > 0 && (
        <details>
          <summary>{strings.readNotShownGroup(groups.notShown.length)}</summary>
          <ul>{groups.notShown.map((key) => item(key))}</ul>
        </details>
      )}
      <UnsavedGroup
        documents={groups.unsaved}
        openDocument={openDocument}
        nameOf={nameOf}
        strings={strings}
        onOpen={onOpen}
        onDiscard={onDiscardDraft}
      />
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
    page: pageName ?? strings.breadcrumbPage,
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
            class={id === 'page' ? 'tab-page' : undefined}
            title={id === 'page' ? labels.page : undefined}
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
