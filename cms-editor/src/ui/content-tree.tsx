// The content tree of the side panel (the "All site content" tab): every collection of the bundle with its folders and documents,
// collapsed at first. The schema is read when the tab is first shown; a collection's documents are read when it opens
// (or when a search runs over all of them). A document row shows its state as badges. A document opened from here is pinned:
// the page's moves do not close it (the session's `OpenOptions`).
import {
  type ChangedDocument,
  collectionName,
  collectionOfKey,
  type DocumentListBody,
  type SchemaBody,
} from 'cms-contract';
import type { JSX } from 'preact';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';
import {
  type ContentNode,
  collectionIdOf,
  collectionNamesOf,
  contentTreeOf,
  documentIdOf,
  type ListState,
} from '../model/content-tree.ts';
import {
  creatableCollections,
  fixedCollections,
  rootTypesOf,
} from '../model/document-actions.ts';
import type { Strings } from '../strings/strings.ts';
import { ContentCreate } from './content-create.tsx';
import { DraftDot } from './draft-mark.tsx';
import { TreeView } from './tree/tree-view.tsx';

/** A reveal of one collection: the tree opens it and focuses the search. `at` changes with each reveal, so the same one can repeat. */
export interface ContentReveal {
  readonly collection: string;
  readonly at: number;
}

export interface ContentTreeProps {
  readonly strings: Strings;
  /** True while the tab that holds the tree is shown: the schema is read the first time it is. */
  readonly active: boolean;
  /** The collections of the bundle and its `data:` folders (`GET /api/schema`). */
  readonly readSchema: () => Promise<ApiResult<SchemaBody>>;
  /** The documents of one collection (`GET /api/documents?collection=`). */
  readonly listCollection: (
    collection: string,
  ) => Promise<ApiResult<DocumentListBody>>;
  /** The key of the open document: its row is selected. */
  readonly openKey?: string | undefined;
  /** The keys with a dirty draft: each row shows the amber dot. */
  readonly dirty: readonly string[];
  /** While signed out, the failed reads show no message of their own. */
  readonly signedOut?: boolean | undefined;
  /** Whether the site hides a document: its row shows "Hidden". Without it, the list item's `hidden` decides. */
  readonly hiddenOf?: ((key: string) => boolean) | undefined;
  /** The keys with a field error (a refused save, or a file that does not parse): each row shows "Error". */
  readonly errored: readonly string[];
  /** Opens a document from its row. */
  readonly onOpen: (key: string) => void;
  /** Opens a new document, with its key and title. Without it the tree offers no "New document". */
  readonly onCreate?: (key: string, title: string, type?: string) => void;
  /** The documents of one collection, read again after a change. Without it `listCollection` is used. A read that began before the
   *  change must not answer it, so a caller that has one passes a function that waits for a read that begins after. */
  readonly reloadCollection?: (
    collection: string,
  ) => Promise<ApiResult<DocumentListBody>>;
  /** The saved changes. Each time they change (a save, a delete or a publish), the collections read so far are read again. */
  readonly changes?: readonly ChangedDocument[] | undefined;
  /** How many documents have been opened so far (the session's count): a new document's submission it supersedes is dropped. */
  readonly openCount?: () => number;
  /** The name of a document with this key that was never saved: a new document does not take its id. */
  readonly unsavedName?: (key: string) => string | undefined;
  /** Opens a collection's row and focuses the search, each time a new reveal arrives. */
  readonly reveal?: ContentReveal | undefined;
}

/** The place of each document the settings file names, among those of a fixed set: a fixed collection, or a folder of data
 *  files, which the CMS never adds to. */
function namedOrderOf({
  collections,
  documents = {},
}: SchemaBody): ReadonlyMap<string, number> {
  const fixed = new Set(
    collections.filter((entry) => entry.fixed === true).map(({ name }) => name),
  );
  return new Map(
    Object.keys(documents)
      .filter(
        (key) =>
          key.startsWith('data:') || fixed.has(collectionOfKey(key) ?? ''),
      )
      .map((key, at) => [key, at] as const),
  );
}

type SchemaState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly collections: readonly string[];
      /** The collections a new document can be created in. */
      readonly creatable: readonly string[];
      /** The collections whose documents are a fixed set: the new document form names them as not offered. */
      readonly fixed: readonly string[];
      /** The types of each collection whose root is a union, by its name: the new form asks for one of them. */
      readonly rootTypes: ReadonlyMap<string, readonly string[]>;
      /** The label the site config gives each collection that has one, by its name. */
      readonly labels: ReadonlyMap<string, string>;
      /** The place of each document of a fixed set that the settings file names. */
      readonly order: ReadonlyMap<string, number>;
    }
  | { readonly kind: 'failed' };

const NO_COLLECTIONS: readonly string[] = [];

const NO_LABELS: ReadonlyMap<string, string> = new Map();

const NO_CHANGES: ReadonlyMap<string, boolean> = new Map();

const NO_ORDER: ReadonlyMap<string, number> = new Map();

function withList(
  lists: ReadonlyMap<string, ListState>,
  name: string,
  state: ListState,
): ReadonlyMap<string, ListState> {
  const next = new Map(lists);
  next.set(name, state);
  return next;
}

export function badge(kind: string, text: string): JSX.Element {
  return (
    <span class={`tree-badge is-${kind}`} data-badge={kind}>
      {text}
    </span>
  );
}

export function ContentTree({
  strings,
  active,
  readSchema,
  listCollection,
  openKey,
  dirty,
  signedOut = false,
  hiddenOf,
  errored,
  onOpen,
  onCreate,
  changes,
  openCount,
  unsavedName,
  reveal,
  reloadCollection = listCollection,
}: ContentTreeProps) {
  const [creating, setCreating] = useState(false);
  const [schema, setSchema] = useState<SchemaState>({ kind: 'idle' });
  const [lists, setLists] = useState<ReadonlyMap<string, ListState>>(
    () => new Map(),
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const revealed = useRef<number | undefined>(undefined);
  // The rows the user opened (true) or closed (false) since the query last changed. Every change of the query clears them,
  // so a query, or a return to one, starts from the default.
  const [searchChanges, setSearchChanges] =
    useState<ReadonlyMap<string, boolean>>(NO_CHANGES);
  function changeQuery(next: string): void {
    setQuery(next);
    setSearchChanges(NO_CHANGES);
  }
  useEffect(() => {
    if (reveal === undefined || reveal.at === revealed.current) return;
    revealed.current = reveal.at;
    // A search of an earlier time could hide the collection, so the reveal clears it first.
    changeQuery('');
    setExpanded((open) => new Set(open).add(collectionIdOf(reveal.collection)));
    searchInput.current?.focus();
  }, [reveal]);
  const searching = query.trim() !== '';
  const collections =
    schema.kind === 'ready' ? schema.collections : NO_COLLECTIONS;
  const labels = schema.kind === 'ready' ? schema.labels : NO_LABELS;
  const order = schema.kind === 'ready' ? schema.order : NO_ORDER;

  const model = useMemo(
    () =>
      contentTreeOf(
        collections,
        lists,
        query,
        {
          loading: strings.contentLoading,
          empty: strings.contentEmpty,
        },
        labels,
        order,
      ),
    [collections, lists, query, strings, labels, order],
  );

  // While a search runs, every row that holds a match is open, as the search draws it. A row the user opens or closes
  // during the search is kept here, for this query only: a new query starts from the default again, and clearing the search
  // gives back the rows the user had open before it.
  const searchExpanded = useMemo(() => {
    const shown = new Set<string>();
    for (const id of model.parents) {
      if (searchChanges.get(id) ?? true) shown.add(id);
    }
    return shown;
  }, [model.parents, searchChanges]);

  function changeExpanded(next: ReadonlySet<string>): void {
    if (!searching) {
      setExpanded(next);
      return;
    }
    const changes = new Map(searchChanges);
    for (const id of new Set([...searchExpanded, ...next])) {
      if (searchExpanded.has(id) !== next.has(id))
        changes.set(id, next.has(id));
    }
    setSearchChanges(changes);
  }

  // Signed in again: what failed meanwhile is unread again. Before the paint, so no message of it shows.
  const wasSignedOut = useRef(signedOut);
  useLayoutEffect(() => {
    if (wasSignedOut.current && !signedOut) {
      setSchema((prev) => (prev.kind === 'failed' ? { kind: 'idle' } : prev));
      setLists(
        (prev) =>
          new Map([...prev].filter(([, list]) => list.kind !== 'failed')),
      );
    }
    wasSignedOut.current = signedOut;
  }, [signedOut]);

  useEffect(() => {
    if (!active || schema.kind !== 'idle') return;
    setSchema({ kind: 'loading' });
    void readSchema().then((answer) => {
      setSchema(
        answer.ok
          ? {
              kind: 'ready',
              collections: collectionNamesOf(answer.body),
              creatable: creatableCollections(answer.body.collections),
              fixed: fixedCollections(answer.body.collections),
              rootTypes: new Map(
                answer.body.collections.flatMap((entry) => {
                  const types = rootTypesOf(entry);
                  return types.length === 0
                    ? []
                    : [[entry.name, types] as const];
                }),
              ),
              labels: new Map(
                answer.body.collections.flatMap((entry) =>
                  entry.label === undefined
                    ? []
                    : [[entry.name, entry.label] as const],
                ),
              ),
              order: namedOrderOf(answer.body),
            }
          : { kind: 'failed' },
      );
    });
  }, [active, schema.kind, readSchema]);

  // A collection is read when its row opens, or at once for every collection while a search runs. A read that is done or
  // in flight is in the lists, so it is not asked again.
  useEffect(() => {
    for (const name of collections) {
      if (lists.has(name)) continue;
      if (!searching && !expanded.has(collectionIdOf(name))) continue;
      setLists((prev) => withList(prev, name, { kind: 'loading' }));
      void listCollection(name).then((answer) => {
        setLists((prev) =>
          withList(
            prev,
            name,
            answer.ok
              ? { kind: 'ready', documents: answer.body.documents }
              : { kind: 'failed' },
          ),
        );
      });
    }
  }, [collections, lists, expanded, searching, listCollection]);

  function retryCollection(name: string): void {
    setLists((prev) => withList(prev, name, { kind: 'loading' }));
    void reloadCollection(name).then((answer) => {
      setLists((prev) =>
        withList(
          prev,
          name,
          answer.ok
            ? { kind: 'ready', documents: answer.body.documents }
            : { kind: 'failed' },
        ),
      );
    });
  }

  // The saved changes changed: a document was saved, deleted or published, so the collections read so far are read again.
  // The first value is the one at mount, which is not a change.
  const changesSeen = useRef(changes);
  useEffect(() => {
    if (changesSeen.current === changes) return;
    changesSeen.current = changes;
    for (const name of collections) {
      // A list still loading may be a read that began before the change: it is read again too.
      if (lists.has(name)) retryCollection(name);
    }
  }, [changes, collections, lists, retryCollection]);

  const dirtyKeys = new Set(dirty);
  const erroredKeys = new Set(errored);
  const selectedId = openKey === undefined ? undefined : documentIdOf(openKey);
  const pending = collections.some((name) => {
    const state = lists.get(name);
    return state === undefined || state.kind === 'loading';
  });
  const failed = collections.filter(
    (name) =>
      lists.get(name)?.kind === 'failed' &&
      (searching || expanded.has(collectionIdOf(name))),
  );
  let live = '';
  if (searching && pending) live = strings.contentSearching;
  else if (searching && model.documents === 0)
    live = strings.contentNoMatches(query.trim());
  else if (searching) live = strings.contentMatches(model.documents);

  function renderLabel(node: ContentNode): JSX.Element | string {
    if (node.kind !== 'document')
      return node.note === undefined ? (
        node.label
      ) : (
        <>
          {node.label} <span class="tree-key">{node.note}</span>
        </>
      );
    const { key, item } = node;
    // A row is a few elements, not more: a folder of a thousand documents is drawn in one step.
    return (
      <>
        {dirtyKeys.has(key) && <DraftDot strings={strings} />}
        {node.label} <span class="tree-key">{key}</span>
        {(item.error === true || erroredKeys.has(key)) &&
          badge('error', strings.badgeError)}
        {item.editable === false && badge('read-only', strings.badgeReadOnly)}
        {item.buildTime === true && badge('build-time', strings.badgeBuildTime)}
      </>
    );
  }

  /** The "Hidden" tag of a document the site hides: at the end of its row, where the label does not cut it. */
  function renderEnd(node: ContentNode): JSX.Element | undefined {
    if (node.kind !== 'document') return undefined;
    const hidden = hiddenOf?.(node.key) ?? node.item.hidden === true;
    // The space is the gap the reader of the row's name hears after the key.
    return hidden ? <> {badge('hidden', strings.badgeHidden)}</> : undefined;
  }

  function selectRow(id: string): void {
    const node = model.nodes.get(id);
    if (node !== undefined && node.kind === 'document') onOpen(node.key);
  }

  return (
    <div class="content-tree">
      <div id="content-tree-body">
        <label class="content-search">
          <span>{strings.contentSearchLabel}</span>
          <span class="search-field">
            <svg
              class="search-icon"
              viewBox="0 0 16 16"
              width="16"
              height="16"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="6.5" cy="6.5" r="4.5" />
              <path d="M10 10l4.5 4.5" />
            </svg>
            <input
              ref={searchInput}
              type="search"
              value={query}
              placeholder={strings.contentSearchPlaceholder}
              onInput={(event) => changeQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || query === '') return;
                event.preventDefault();
                changeQuery('');
              }}
            />
          </span>
        </label>
        {schema.kind === 'ready' &&
        onCreate !== undefined &&
        schema.creatable.length === 0 &&
        schema.fixed.length > 0 ? (
          <>
            <button
              type="button"
              aria-disabled="true"
              aria-describedby="new-document-fixed"
            >
              {strings.newDocument}
            </button>
            <p class="content-create-fixed" id="new-document-fixed">
              {strings.newDocumentFixed(
                schema.fixed
                  .map((name) => collectionName(name, schema.labels.get(name)))
                  .join(', '),
              )}
            </p>
          </>
        ) : null}
        {schema.kind === 'ready' &&
        onCreate !== undefined &&
        schema.creatable.length > 0 ? (
          creating ? (
            <ContentCreate
              strings={strings}
              collections={schema.creatable}
              labels={schema.labels}
              fixed={schema.fixed}
              rootTypes={schema.rootTypes}
              listCollection={listCollection}
              openCount={openCount}
              unsavedName={unsavedName}
              onCreate={(key, title, type) => {
                setCreating(false);
                onCreate(key, title, type);
              }}
              onCancel={() => setCreating(false)}
            />
          ) : (
            <button type="button" onClick={() => setCreating(true)}>
              {strings.newDocument}
            </button>
          )
        ) : null}
        <p role="status" class="content-live">
          {live}
        </p>
        {schema.kind === 'loading' ? <p>{strings.contentLoading}</p> : null}
        {schema.kind === 'failed' && !signedOut ? (
          <p role="alert">
            {strings.contentSchemaFailed}{' '}
            <button type="button" onClick={() => setSchema({ kind: 'idle' })}>
              {strings.tryAgain}
            </button>
          </p>
        ) : null}
        {(signedOut ? [] : failed).map((name) => (
          <p role="alert" key={name}>
            {strings.contentLoadFailed(name)}{' '}
            <button type="button" onClick={() => retryCollection(name)}>
              {strings.tryAgain}
            </button>
          </p>
        ))}
        <TreeView
          aria-label={strings.contentHeading}
          items={model.roots}
          renderLabel={renderLabel}
          renderEnd={renderEnd}
          expanded={searching ? searchExpanded : expanded}
          onExpandedChange={changeExpanded}
          selectedId={selectedId}
          onSelect={selectRow}
        />
      </div>
    </div>
  );
}
