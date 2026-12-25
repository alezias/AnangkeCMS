// The side panel: the documents of the page, in groups. "This page" holds the collection entries the page shows, its own
// first; "Shared across the site" holds the data documents it shows; two collapsed groups hold the documents it reads and
// does not show, and only the probe's evidence decides it. A document is opened in the form by its button. With the content
// tree the panel's list view is two tabs:
// "By page" and "All site content" (the ARIA tabs pattern, with the arrow keys). The chosen tab belongs to the caller, so it
// outlives the document view. The first tab starts with the caller's page picker. While the address shows no page, the
// page's list gives way to a line that says so and a button to the home page.

import { collectionName, collectionOfKey } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { documentPathOf, namesakesOf } from '../model/document-path.ts';
import { placesOf, type ShownFields } from '../model/field-map.ts';
import { type CollectionLine, pageGroupsOf } from '../model/page-groups.ts';
import type { Strings } from '../strings/strings.ts';
import { badge, ContentTree, type ContentTreeProps } from './content-tree.tsx';
import { DocumentLabel } from './document-label.tsx';
import { DraftDot } from './draft-mark.tsx';

/** The two tabs of the list view, in the order they are drawn: the default tab is the first. */
export type ListTab = 'page' | 'all';

const TABS: readonly ListTab[] = ['page', 'all'];

/** The shared group starts open while it has this many rows or fewer, and closed above. */
const SHARED_OPEN_UP_TO = 6;

export interface SidePanelProps {
  /** The collection entries and data documents the page read. */
  readonly documents: readonly string[];
  /** The documents with a dirty draft, on any page: a row of one shows the mark. */
  readonly dirtyDocuments?: readonly string[];
  /** The page's newest complete probe. Without one, nothing is collapsed. */
  readonly evidence?: ShownFields | undefined;
  /** The document open in the form: it is always listed, never collapsed. */
  readonly openDocument?: string | undefined;
  /** The page's own document: always listed, and first under "This page". */
  readonly own?: string | undefined;
  /** The page picker, drawn above the page's list. */
  readonly picker?: ComponentChildren;
  /** True while the address shows no page. */
  readonly noPage?: boolean;
  /** The first line of the error while the page could not be rendered. */
  readonly renderFailure?: string | undefined;
  /** Shows the home page: the button of the line that says there is no page. */
  readonly onHomePage?: () => void;
  /** The collections the page reads whole: each has a one-line note under the heading. */
  readonly wholeCollections?: readonly string[];
  /** The entries the page read by name while it rendered. Their rows under "This page" name their collection. */
  readonly named?: readonly string[] | undefined;
  /** The documents that are the own document of another page of the site: the page reads them, and they are not shown. */
  readonly elsewhere?: ReadonlySet<string> | undefined;
  /** Opens All site content with a collection's line: that collection open, and the search focused. */
  readonly onCollection?: ((collection: string) => void) | undefined;
  readonly strings: Strings;
  /** Opens a document in the form. */
  readonly onOpen: (key: string) => void;
  /** The readable name of a document, or undefined while it is not known: a row shows it with the key under it. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Whether the site hides a document: its row shows "Hidden". */
  readonly hiddenOf?: ((key: string) => boolean) | undefined;
  /** The content tree under the page's documents ("All site content"). Without it the panel has the page's list only. */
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
  /** A row of a document the site hides shows the "Hidden" tag, on its key's line. */
  readonly hidden: boolean;
  readonly name: string | undefined;
  readonly strings: Strings;
  readonly onOpen: (key: string) => void;
  /** A one-line row: the name alone, with the path beside it only when asked, and the places after them. */
  readonly oneLine?: boolean;
  readonly showPath?: boolean;
  /** The names of the places a one-line row shows, in order. Empty for none. */
  readonly places?: readonly string[];
  /** The readable name of the row's collection, shown after its key on a row of "This page" that names it. */
  readonly collection?: string | undefined;
}

/** One document of a list: its button opens it. */
function DocumentRow({
  documentKey,
  current,
  dirty,
  hidden,
  name,
  strings,
  onOpen,
  oneLine = false,
  showPath = false,
  places = [],
  collection,
}: DocumentRowProps) {
  const mark = dirty ? <DraftDot strings={strings} /> : undefined;
  const tag = hidden ? badge('hidden', strings.badgeHidden) : undefined;
  return (
    <li data-key={documentKey}>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        onClick={() => onOpen(documentKey)}
      >
        {oneLine ? (
          <>
            {mark}
            <span class="row-name">{name ?? documentKey}</span>
            {showPath && (
              <>
                {' '}
                <span class="row-path">{documentPathOf(documentKey)}</span>
              </>
            )}
            {tag && <> {tag}</>}
            {places.length > 0 && (
              <>
                {' '}
                <span class="row-place">
                  <span class="row-sep" aria-hidden="true">
                    ·
                  </span>{' '}
                  {places.join(', ')}
                </span>
              </>
            )}
          </>
        ) : (
          <DocumentLabel
            documentKey={documentKey}
            name={name}
            mark={mark}
            tag={
              collection === undefined ? (
                tag
              ) : (
                <>
                  {tag}
                  <span class="row-collection">{collection}</span>
                </>
              )
            }
          />
        )}
      </button>
    </li>
  );
}

export function SidePanel({
  documents,
  dirtyDocuments = [],
  evidence,
  openDocument,
  own,
  picker,
  noPage = false,
  renderFailure,
  onHomePage,
  wholeCollections = [],
  named,
  elsewhere,
  onCollection,
  strings,
  onOpen,
  nameOf,
  hiddenOf,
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
    named,
    elsewhere,
  });
  const namedSet = new Set(named ?? []);
  /** The readable name of the collection a document belongs to. */
  const collectionOf = (key: string): string | undefined => {
    const collection = collectionOfKey(key);
    return collection === undefined ? undefined : collectionName(collection);
  };
  const namesakes = namesakesOf(groups.shared, (key) => nameOf?.(key));
  /** A row opens its document. A draft's row shows the mark. A named row of "This page" shows its collection. */
  const item = (key: string, shared = false, collection?: string) => (
    <DocumentRow
      key={key}
      collection={collection}
      oneLine={shared}
      showPath={shared && namesakes.has(key)}
      places={
        shared
          ? placesOf(evidence, key).map((place) => strings.placeNames[place])
          : []
      }
      documentKey={key}
      current={key === openDocument}
      dirty={dirty.has(key)}
      hidden={hiddenOf?.(key) === true}
      name={nameOf?.(key)}
      strings={strings}
      onOpen={onOpen}
    />
  );
  /** A line for the entries of one collection: a button that opens All site content with the collection open. */
  const lineOf = ({ collection, count }: CollectionLine) => {
    const name = collectionName(collection);
    return (
      <li key={`line:${collection}`} class="collection-line">
        <button
          type="button"
          title={strings.openCollection(name)}
          disabled={onCollection === undefined}
          onClick={() => onCollection?.(collection)}
        >
          {strings.collectionLine(name, count)}
        </button>
      </li>
    );
  };
  const total =
    groups.thisPage.length +
    groups.thisPageLines.length +
    groups.shared.length +
    groups.lookedThrough.length +
    groups.lookedThroughLines.length +
    groups.metadata.length +
    groups.notShown.length;
  const pageList = noPage ? (
    <div class="no-page">
      <p>{strings.noPageAt}</p>
      <button type="button" class="btn-outlined" onClick={() => onHomePage?.()}>
        {strings.goHomePage}
      </button>
    </div>
  ) : (
    <>
      {renderFailure !== undefined && (
        <div class="render-warning" role="status">
          <p>{strings.pageNotRendered}</p>
          {renderFailure !== '' && <p>{renderFailure}</p>}
        </div>
      )}
      {wholeCollections.map((collection) => (
        <p class="note" key={collection}>
          {strings.readsWholeCollection(collection)}
        </p>
      ))}
      {total === 0 && renderFailure === undefined && (
        <p>{strings.noDocuments}</p>
      )}
      {(groups.thisPage.length > 0 || groups.thisPageLines.length > 0) && (
        <section class="list-group" aria-labelledby="list-group-this-page">
          <h3 id="list-group-this-page">{strings.thisPage}</h3>
          <ul>
            {groups.thisPage.map((key) =>
              item(
                key,
                false,
                key !== own && namedSet.has(key)
                  ? collectionOf(key)
                  : undefined,
              ),
            )}
            {groups.thisPageLines.map(lineOf)}
          </ul>
        </section>
      )}
      {groups.shared.length > 0 && (
        <section
          class="list-group list-group-shared"
          aria-labelledby="list-group-shared"
        >
          {/* Open while it has six rows or fewer; a longer group starts closed. */}
          <details open={groups.shared.length <= SHARED_OPEN_UP_TO}>
            <summary>
              <h3
                id="list-group-shared"
                data-tip={strings.sharedAlsoUsed}
                aria-describedby="list-group-shared-note"
              >
                {strings.sharedGroup}
              </h3>
            </summary>
            <p id="list-group-shared-note" hidden>
              {strings.sharedAlsoUsed}
            </p>
            <ul>{groups.shared.map((key) => item(key, true))}</ul>
          </details>
        </section>
      )}
      {(groups.lookedThrough.length > 0 ||
        groups.lookedThroughLines.length > 0) && (
        <section
          class="list-group list-group-looked"
          aria-labelledby="list-group-looked"
        >
          <h3 id="list-group-looked">{strings.lookedThroughGroup}</h3>
          <ul>
            {groups.lookedThrough.map((key) =>
              item(key, false, collectionOf(key)),
            )}
            {groups.lookedThroughLines.map(lineOf)}
          </ul>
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
        {picker}
        {pageList}
      </aside>
    );
  const labels: Record<ListTab, string> = {
    page: strings.byPageTab,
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
        {picker}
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
