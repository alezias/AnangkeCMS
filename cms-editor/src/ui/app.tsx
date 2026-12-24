// The editor's root view: the side panel with the documents of the page, the frame with the site, the form
// of the open document, and the status bar. On an origin other than origins.cms it shows its one message and nothing else.
// It holds no text of its own: each text is a key of `strings`.
import type { ReadonlySignal } from '@preact/signals';
import { type FieldSegment, withoutBase } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { actionStates, type LiveLine } from '../model/action-states.ts';
import { fieldCrumbsOf } from '../model/breadcrumbs.ts';
import { type ClickTarget, targetsOfClick } from '../model/click-to-edit.ts';
import { cmsAddressOf } from '../model/cms-address.ts';
import { documentIdOf } from '../model/content-tree.ts';
import type { DiscardUndo } from '../model/discard-undo.ts';
import type { DocumentNames } from '../model/document-names.ts';
import type { DocumentSession } from '../model/document-session.ts';
import type { DraftStore } from '../model/draft-store.ts';
import { sameFieldPath } from '../model/field-map.ts';
import type { Origin } from '../model/landing.ts';
import type { OtherTabEdits } from '../model/other-tab-edits.ts';
import { ownDocumentOf, pageTitleOf } from '../model/page-owner.ts';
import { DEFAULT_PANEL_WIDTH } from '../model/panel-width.ts';
import { pagePathOfKey } from '../model/permalink.ts';
import type { DraftPersister } from '../model/persist.ts';
import type { DraftRestoration } from '../model/restore-drafts.ts';
import { saveNoticeOf } from '../model/save-notice.ts';
import type { PublishBlock, SaveWorkflow } from '../model/save-workflow.ts';
import {
  isApplePlatform,
  keyshortcutsOf,
  type Shortcut,
  saveShortcutLabel,
  shortcutOf,
} from '../model/shortcuts.ts';
import type { Shell } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';
import { blurCommitOf } from './blur-commit.ts';
import { Breadcrumbs } from './breadcrumbs.tsx';
import type { ContentTreeProps } from './content-tree.tsx';
import { DocumentForm } from './document-form.tsx';
import { Drawers } from './drawers.tsx';
import type { FieldServices } from './fields/field-props.ts';
import { Frame, type PreviewControl } from './frame.tsx';
import { PagePicker } from './page-picker.tsx';
import { PanelSeparator } from './panel-separator.tsx';
import { type ListTab, SidePanel } from './side-panel.tsx';
import { type LanguageChoice, StatusBar } from './status-bar.tsx';
import { UndoHold } from './undo-hold.tsx';

type ClickResult =
  | { readonly kind: 'none'; readonly text: string }
  | {
      readonly kind: 'matches';
      readonly text: string;
      readonly matches: readonly ClickTarget[];
    };

const NO_PERMALINKS: ReadonlyMap<string, string> = new Map();

export interface AppProps {
  readonly shell: Shell;
  readonly session: DocumentSession;
  /** The requests the form's widgets make. */
  readonly services: FieldServices;
  readonly strings: Strings;
  /** The language shown and the action that changes it: the status bar's language select. Without it there is no select. */
  readonly language?: Omit<LanguageChoice, 'label'>;
  readonly siteName: ReadonlySignal<string>;
  /** The product version the panel's footer shows. Without it there is no footer line. */
  readonly version?: string;
  /** Whether the panel starts hidden (the browser's remembered choice), and the action that keeps a new choice. */
  readonly panelHidden?: boolean;
  readonly onPanelHidden?: (hidden: boolean) => void;
  /** The panel's width as the browser kept it, in CSS pixels, and the action that keeps a new width. */
  readonly panelWidth?: number;
  readonly onPanelWidth?: (width: number) => void;
  /** The preview's width and Fit as the browser kept them, and the action that keeps a new choice. */
  readonly preview?: PreviewControl;
  readonly workflow?: SaveWorkflow;
  readonly restoration?: DraftRestoration;
  readonly persistence?: DraftPersister['status'];
  /** The drafts of the documents: the side panel lists the dirty ones even when the render failed. */
  readonly drafts?: Pick<DraftStore, 'dirtyKeysChanged' | 'discard'>;
  /** The reads of the content tree ("All content"). Without them the side panel lists the page's documents only. */
  readonly contentTree?: Pick<
    ContentTreeProps,
    'readSchema' | 'listCollection' | 'reloadCollection'
  >;
  /** The permalink of each collection, read once when the editor starts: the page's name and its own document come from it. */
  readonly permalinks?: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The paths of the site's fixed pages, listed by the page picker. */
  readonly fixedPages?: ReadonlySignal<readonly string[]>;
  /** The site's `base`, undefined for a site at the root. */
  readonly base?: ReadonlySignal<string | undefined>;
  /** The documents another tab writes while this tab holds them dirty: the form of each shows a notice. */
  readonly otherTab?: OtherTabEdits;
  /** The readable names of the documents. Without it every document is shown by its key. */
  readonly names?: DocumentNames | undefined;
  /** The undo of a discard: without it a discard cannot be undone. */
  readonly undo?: DiscardUndo;
}

export function App({
  shell,
  session,
  services,
  strings,
  language,
  siteName,
  version,
  panelHidden: initialPanelHidden = false,
  onPanelHidden,
  panelWidth = DEFAULT_PANEL_WIDTH,
  onPanelWidth,
  preview,
  workflow,
  restoration,
  persistence,
  drafts,
  contentTree,
  permalinks,
  fixedPages,
  base,
  otherTab,
  names,
  undo,
}: AppProps) {
  const view = shell.view.value;
  // The Save and Publish confirmations have timers: the teardown of the App clears them.
  useEffect(() => () => workflow?.dispose(), [workflow]);
  useEffect(() => () => undo?.dispose(), [undo]);
  const saveButton = useRef<HTMLButtonElement>(null);
  const paneScroll = useRef<HTMLDivElement>(null);
  // The bar grows when a drawer gains a row or shows a question: the focused field stays in view.
  useEffect(() => {
    const pane = paneScroll.current;
    if (pane === null || typeof ResizeObserver === 'undefined') return;
    let height = pane.clientHeight;
    const observer = new ResizeObserver(() => {
      const shrunk = pane.clientHeight < height;
      height = pane.clientHeight;
      const active = document.activeElement;
      if (shrunk && active !== null && pane.contains(active))
        active.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [view.originOnly]);
  // The panel shows the list view (two tabs) or the document view (a back line, the breadcrumbs and the form). The tab chosen
  // is kept while a document is open, so the way back shows the tab the user came from. A page change that closes the
  // document goes back to the list of the page, so the choice counts only until the next one.
  const closedByPage = session.closedByPage.value;
  const [chosen, setChosen] = useState<{ tab: ListTab; at: number }>({
    tab: 'page',
    at: closedByPage,
  });
  const tab = chosen.at === closedByPage ? chosen.tab : 'page';
  const setTab = (next: ListTab): void =>
    setChosen({ tab: next, at: session.closedByPage.peek() });
  const listTab = contentTree === undefined ? 'page' : tab;
  const formOpen = session.current.value !== undefined;
  // The key of the document a list row opened, and whether the focus was in the document view when it closed. When the view
  // closes with the focus in it, the focus goes to the row that opened the document, or else to the tab, instead of being lost.
  const openedFrom = useRef<string | undefined>(undefined);
  const focusInDocument = useRef(false);
  const closedSeen = useRef(closedByPage);
  // A layout effect, so the focus is on the row in the same frame the document view goes: for a frame it would sit on the body,
  // a key pressed then would be lost and a screen reader could read the document before the row.
  useLayoutEffect(() => {
    if (formOpen) return;
    // After a page change the list still holds the rows of the page before, until the new render: none takes the focus.
    if (closedSeen.current !== session.closedByPage.peek()) {
      closedSeen.current = session.closedByPage.peek();
      openedFrom.current = undefined;
    }
    const active = document.activeElement;
    if (
      focusInDocument.current &&
      (active === null || active === document.body)
    )
      focusListEntry(openedFrom.current);
    focusInDocument.current = false;
    openedFrom.current = undefined;
  }, [formOpen]);
  // The panel's toggle takes the focus on every change, so a shortcut leaves the focus on a control that is still shown.
  const [panelHidden, setPanelHidden] = useState(initialPanelHidden);
  const panelToggle = useRef<HTMLButtonElement>(null);
  const changePanel = (hidden: boolean): void => {
    setPanelHidden(hidden);
    onPanelHidden?.(hidden);
  };
  const togglePanel = (): void => {
    changePanel(!panelHidden);
    panelToggle.current?.focus();
  };
  // Ctrl or Command with S saves when Save is enabled; the browser's own save dialog never opens. The listener is set once
  // and reads the newest actions through the ref.
  const shortcutActions = useRef<Record<Shortcut, () => void>>({
    save: () => undefined,
    panel: () => undefined,
  });
  shortcutActions.current = {
    save: () => {
      // A focused number or date box writes its value only when it loses the focus. It is blurred first, so Save reads the value,
      // and the focus goes back to it once Save is queued.
      const box = blurCommitOf(document.activeElement);
      box?.blur();
      if (workflow?.canSave.peek()) void workflow.save();
      box?.focus();
    },
    panel: togglePanel,
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const shortcut = shortcutOf(event);
      if (shortcut === undefined) return;
      event.preventDefault();
      shortcutActions.current[shortcut]();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  const click = shell.click.value;
  const [clickResult, setClickResult] = useState<ClickResult | undefined>(
    undefined,
  );
  const clickSeq = useRef(0);
  /** The preview path the render last saw: a new page invalidates a held click search. */
  const seenPath = useRef<string | undefined>(view.path);
  if (seenPath.current !== view.path) {
    seenPath.current = view.path;
    clickSeq.current += 1;
  }
  const invalidateSearch = (): void => {
    clickSeq.current += 1;
    setClickResult(undefined);
  };
  const canOpen = (): boolean =>
    restoration === undefined || restoration.ready.peek();
  /** Opens a document from a click in the preview and reveals its field; only the newest click may reveal. */
  async function openAndReveal(
    { document: documentKey, path }: ClickTarget,
    seq: number,
    origin: Origin,
  ): Promise<void> {
    if (!canOpen() || clickSeq.current !== seq) return;
    // No list row opened it, unless it is the document the row already opened.
    if (openedFrom.current !== documentKey) openedFrom.current = undefined;
    shell.noteOpened(documentKey);
    await session.open(documentKey);
    if (clickSeq.current !== seq) return;
    const open = session.current.peek();
    if (open?.key !== documentKey) return;
    const body = open.tree.body !== undefined && sameFieldPath(path, ['body']);
    if (body) session.expand.revealBody(origin);
    else session.expand.reveal([...path], origin);
  }
  // A click in the preview: one field opens its document and reveals the path, several are listed and none says so. A
  // new click, a new preview path and an explicit open invalidate a click still waiting for its reads.
  useEffect(() => {
    if (click === undefined) return;
    const seq = ++clickSeq.current;
    setClickResult(undefined);
    void (async () => {
      if (!canOpen()) return;
      const targets = await targetsOfClick(click, {
        documents: view.documents,
        read: (key) => session.searchable(key),
        openKey: session.current.peek()?.key,
        ownKey: pageKey,
      });
      if (clickSeq.current !== seq) return;
      const only = targets.length === 1 ? targets[0] : undefined;
      if (only !== undefined) {
        await openAndReveal(only, seq, 'page');
        return;
      }
      setClickResult(
        targets.length === 0
          ? { kind: 'none', text: click.text }
          : { kind: 'matches', text: click.text, matches: targets },
      );
    })();
  }, [click]);
  useEffect(() => {
    setClickResult(undefined);
  }, [view.path]);
  // The documents this view names: the page's, the dirty ones, the open one and the saved changes. Their collections are read once.
  const changes = workflow?.changes.value;
  // The documents that differ from their saved value. The signal notifies when this set changes, not on each keystroke.
  const changedKeys = drafts?.dirtyKeysChanged().value ?? [];
  const listed = [
    ...view.documents,
    ...changedKeys,
    ...(changes?.map((change) => change.key) ?? []),
    ...(session.current.value === undefined ? [] : [session.current.value.key]),
  ];
  const listedKey = listed.join('\n');
  useEffect(() => {
    names?.ensure(listed);
  }, [names, listedKey]);
  // A save, a delete or a publish changes the saved changes: the names are read again. The first value is not a change.
  const changesSeen = useRef(changes);
  useEffect(() => {
    if (changesSeen.current === changes) return;
    changesSeen.current = changes;
    names?.refresh();
  }, [names, changes]);
  const nameOf = names?.nameOf;
  /** The page the frame is on, without the site's base: as the fixed pages and the permalinks name pages. */
  const sitePath =
    view.path === undefined ? undefined : withoutBase(base?.value, view.path);
  // The page's own document and the page's name: the page tab, the breadcrumbs' first step and the groups of the list use them.
  const pageKey =
    sitePath === undefined
      ? undefined
      : ownDocumentOf(
          sitePath,
          view.documents,
          permalinks?.value ?? NO_PERMALINKS,
        );
  const pageName =
    sitePath === undefined
      ? strings.breadcrumbPage
      : pageTitleOf(
          sitePath,
          pageKey,
          (key) => nameOf?.(key),
          strings.homeName,
        );
  /** The name of the tab the document view came from. */
  const listLabel = listTab === 'page' ? pageName : strings.contentHeading;
  if (view.originOnly)
    return (
      <main>
        <p role="alert">
          <NotCmsOrigin
            strings={strings}
            origin={cmsOriginOf(view.cmsOrigin)}
          />
        </p>
      </main>
    );
  // The Save and Publish buttons and their one live line: the phases and the preview's build decide them.
  const actions = actionStates({
    save: workflow?.saveState.value ?? 'idle',
    publish: workflow?.publishState.value ?? 'idle',
    building: view.status?.building ?? false,
    updating: view.updating,
  });
  // Only a list the server has answered is counted.
  const savedCount =
    workflow?.changesState.value === 'known' ? (changes?.length ?? 0) : 0;
  // With nothing unsaved and something saved, Publish is the next action: it is the filled button.
  const publishNext = changedKeys.length === 0 && savedCount > 0;
  const labels = {
    save: {
      idle:
        changedKeys.length > 0
          ? strings.saveWithCount(changedKeys.length)
          : strings.save,
      running: strings.saving,
      done: strings.saved,
    },
    publish: {
      idle:
        savedCount > 0 ? strings.publishWithCount(savedCount) : strings.publish,
      running: strings.publishing,
      done: strings.published,
    },
  };
  const lines: Record<LiveLine, string> = {
    none: '',
    saving: strings.savingLine,
    saved: strings.savedLine,
    savedUpdating: strings.savedUpdatingLine,
    publishing: strings.publishingLine,
    waiting: strings.waitingForPreview,
  };
  // A busy button says so itself (its running label and aria-busy), and the line of the saved changes says that there is
  // nothing to publish, so those causes have no line.
  const publishReasons: Record<
    Exclude<PublishBlock, 'busy' | 'nothing'>,
    string
  > = {
    restoring: strings.publishNeedsRestore,
    conflict: strings.publishNeedsConflicts,
    unsaved: strings.publishNeedsSave,
  };
  // Shown only while the button is disabled, and only when a cause is known.
  const publishBlock = workflow?.publishBlock.value;
  const publishReason =
    workflow !== undefined &&
    !workflow.canPublish.value &&
    publishBlock !== undefined &&
    publishBlock !== 'busy' &&
    publishBlock !== 'nothing'
      ? publishReasons[publishBlock]
      : undefined;
  // The line that tells what the preview is doing, or that a discard can be undone, is a candidate for the one notice under the
  // buttons. The others only read out: the button shows the same words.
  const offered = undo?.offered.value;
  const feedback =
    actions.line === 'savedUpdating' || actions.line === 'waiting';
  const openKey = session.current.value?.key;
  /** The page the open document's permalink names, when its collection has one. */
  const itsPage =
    openKey === undefined
      ? undefined
      : pagePathOfKey(permalinks?.value ?? NO_PERMALINKS, openKey);
  // The cover of a removed page offers Discard changes only when the page reads the open document: discarding a document the
  // page does not read cannot bring the page back.
  const coverOffersDiscard =
    openKey !== undefined &&
    session.dirty.value &&
    view.pageReads.includes(openKey);
  // The one notice under the buttons, for the next action. The others are kept in the page, hidden, for the buttons' descriptions.
  const notice = saveNoticeOf({
    error:
      workflow?.messages.value.some((message) => message.level === 'error') ??
      false,
    conflict: publishBlock === 'conflict',
    undo: offered !== undefined,
    feedback,
    busy: actions.save.busy || actions.publish.busy,
    unsaved: publishBlock === 'unsaved',
    restoring: publishBlock === 'restoring',
  });
  /** Discards a document's draft, from a drawer or from the cover, where it can be undone. True when the draft is gone. */
  const discardDraft = async (
    key: string,
    undoable: boolean,
  ): Promise<boolean> => {
    if (workflow?.busy.peek()) return false;
    // A conflicted draft is discarded by the save workflow, which also clears its conflict.
    if (workflow?.conflicts.peek().some((item) => item.key === key)) {
      await workflow.resolve(key, 'discard');
      // The workflow drops the conflict only when the discard succeeds; its Save marks go only then.
      if (workflow.conflicts.peek().some((item) => item.key === key))
        return false;
      shell.draftDiscarded(key);
      return true;
    }
    // Writes made for the open document before this discard, such as an upload in flight, are dropped.
    session.discarded?.(key);
    const dropped = drafts?.discard(key);
    // The draft can come back for a few seconds.
    if (undoable && dropped !== undefined) undo?.offer(dropped);
    restoration?.discard(key);
    session.resolved?.(key);
    shell.draftsChanged();
    shell.draftDiscarded(key);
    // The discard supersedes the failed save's error for this document, so the notice under the buttons is the Undo.
    workflow?.clearErrors(key);
    workflow?.changed();
    return true;
  };
  /** The discard a drawer asked about: it cannot be undone, so an Undo still offered for an earlier one ends. */
  const discardAsked = async (keys: readonly string[]): Promise<boolean> => {
    const earlier = undo?.offered.peek();
    if (earlier !== undefined) undo?.forget(earlier.documentKey);
    let all = true;
    for (const key of keys) all = (await discardDraft(key, false)) && all;
    return all;
  };
  /** A row of the page's list, or of a drawer, opens its document. */
  const openRow = (key: string): void => {
    if (!canOpen()) return;
    invalidateSearch();
    openedFrom.current = key;
    shell.noteOpened(key);
    void session.open(key);
  };
  return (
    <main data-panel={panelHidden ? 'hidden' : undefined}>
      <div
        id="editor-pane"
        className="editor-pane"
        onFocusIn={(event) => {
          focusInDocument.current =
            event.target instanceof Element &&
            event.target.closest('section.form, .panel-back, .breadcrumbs') !==
              null;
        }}
      >
        <div className="pane-scroll" ref={paneScroll}>
          <header class="editor-header">
            <h1>
              <span class="product-mark" aria-hidden="true" />
              <span data-testid="site-name">{siteName}</span>
            </h1>
          </header>
          {/* A conflict needs the room, so it sits at the top of the scroll area and not in the bar. */}
          {workflow?.conflicts.value.map((conflict) => (
            <div class="conflict" key={conflict.key}>
              <p>
                {conflict.key}: {strings.draftChanged}
              </p>
              <button
                type="button"
                disabled={workflow.busy.value}
                onClick={() => void workflow.resolve(conflict.key, 'keep')}
              >
                {strings.keepMine}
              </button>
              <button
                type="button"
                class="btn-text"
                disabled={workflow.busy.value}
                onClick={() => void workflow.resolve(conflict.key, 'discard')}
              >
                {strings.discardMine}
              </button>
            </div>
          ))}
          {clickResult?.kind === 'none' && (
            <p class="click-matches" role="status">
              {strings.clickNoMatch(clickResult.text)}
            </p>
          )}
          {clickResult?.kind === 'matches' && (
            <section
              class="click-matches"
              aria-label={strings.clickMatchesLabel}
            >
              <p>{strings.clickMatches(clickResult.text)}</p>
              <ul>
                {clickResult.matches.map((match) => (
                  <li key={`${match.document}:${JSON.stringify(match.path)}`}>
                    <button
                      type="button"
                      class="btn-text"
                      onClick={() => {
                        const seq = clickSeq.current + 1;
                        clickSeq.current = seq;
                        setClickResult(undefined);
                        void openAndReveal(match, seq, 'form');
                      }}
                    >
                      {strings.clickMatch(
                        match.document,
                        strings.fieldPathLabel(
                          fieldLabelsOf(match.path, strings),
                        ),
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {persistence !== undefined && persistence.value !== 'kept' && (
            <p role="alert">{strings.draftsNotKept}</p>
          )}
          {restoration !== undefined && restoration.errors.value.length > 0 && (
            <section>
              {restoration.errors.value.map((message, index) => (
                <p role="alert" key={`${index}:${message.text}`}>
                  {message.field}: {message.text}
                </p>
              ))}
              <button
                type="button"
                disabled={restoration.pending.value}
                onClick={() => void restoration.restore()}
              >
                {strings.retryDrafts}
              </button>
            </section>
          )}
          {restoration !== undefined &&
            restoration.missing.value.length > 0 && (
              <section>
                <h2>{strings.missingDrafts}</h2>
                {restoration.missing.value.map((draft) => (
                  <div key={draft.documentKey}>
                    <p>{draft.documentKey}</p>
                    <textarea
                      readOnly
                      value={JSON.stringify(draft.value, null, 2)}
                      aria-label={draft.documentKey}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void navigator.clipboard?.writeText(
                          JSON.stringify(draft.value, null, 2),
                        )
                      }
                    >
                      {strings.copyDraft}
                    </button>
                    <button
                      type="button"
                      onClick={() => restoration.discard(draft.documentKey)}
                    >
                      {strings.discardDraft}
                    </button>
                  </div>
                ))}
              </section>
            )}
          <SidePanel
            documents={view.documents}
            dirtyDocuments={drafts?.dirtyKeysChanged().value ?? []}
            evidence={shell.evidence.value}
            openDocument={session.current.value?.key}
            own={pageKey}
            picker={
              <PagePicker
                name={pageName}
                path={sitePath}
                pages={fixedPages?.value ?? []}
                origin={originOf(view.frameSrc)}
                disabled={view.frameText !== undefined}
                strings={strings}
                onChoose={(path) => {
                  // A chosen page shows that page's list.
                  setTab('page');
                  shell.openPage(path);
                }}
              />
            }
            noPage={view.noPage === true}
            onHomePage={() => shell.openPage('/')}
            wholeCollections={view.collections}
            strings={strings}
            nameOf={nameOf}
            content={
              contentTree === undefined
                ? undefined
                : {
                    ...contentTree,
                    openKey: session.current.value?.key,
                    errored: view.draftErrors.map((error) => error.key),
                    // A document opened from the tree is pinned: a page move does not close it.
                    onOpen: (key) => {
                      if (
                        restoration === undefined ||
                        restoration.ready.value
                      ) {
                        invalidateSearch();
                        openedFrom.current = key;
                        void session.open(key, { pinned: true });
                      }
                    },
                    openCount: () => session.openCount(),
                    onOpenPage: (path) => shell.openPage(path),
                    // A new document waits for the draft restoration, as an open does: its key may hold a stored draft not yet restored.
                    onCreate: (key, title, type) => {
                      if (
                        restoration === undefined ||
                        restoration.ready.value
                      ) {
                        invalidateSearch();
                        openedFrom.current = undefined;
                        void session.create(key, title, type);
                      }
                    },
                    changes,
                  }
            }
            onOpen={openRow}
            tab={listTab}
            onTab={setTab}
            hidden={formOpen}
          />
          {!formOpen && session.failure.value !== undefined && (
            <p role="alert">{strings.documentFailed(session.failure.value)}</p>
          )}
          {formOpen && (
            <>
              <button
                type="button"
                class="panel-back btn-text"
                aria-label={strings.backToList(listLabel)}
                onClick={() => session.close()}
              >
                <span class="back-mark" aria-hidden="true" />
                {listLabel}
              </button>
              <Breadcrumbs
                session={session}
                pageName={pageName}
                onPageList={() => {
                  setTab('page');
                  session.close();
                }}
                strings={strings}
                nameOf={nameOf}
              />
              <DocumentForm
                session={session}
                onRemove={
                  workflow === undefined
                    ? undefined
                    : (key) => void workflow.remove(key)
                }
                errors={view.draftErrors}
                onOpenPage={
                  itsPage === undefined
                    ? undefined
                    : () => shell.openPage(itsPage)
                }
                images={shell.imageState.value}
                shown={shell.shown.value}
                onScrollTo={(document, path) => shell.scrollTo(document, path)}
                previewOrigin={originOf(view.frameSrc)}
                services={services}
                strings={strings}
                otherTab={otherTab}
                nameOf={nameOf}
              />
            </>
          )}
          {version !== undefined && (
            <p class="panel-version">{strings.productVersion(version)}</p>
          )}
        </div>
        {workflow !== undefined && (
          <section aria-label={strings.savePublishLabel} class="save-bar">
            <Drawers
              unsaved={changedKeys}
              restoring={restoration !== undefined && !restoration.ready.value}
              restorePending={restoration?.pending.value === true}
              restoreFailed={(restoration?.errors.value.length ?? 0) > 0}
              saved={workflow.changes.value}
              savedState={workflow.changesState.value}
              onRetry={() => void workflow.refreshChanges()}
              busy={workflow.busy}
              openDocument={openKey}
              nameOf={nameOf}
              strings={strings}
              onOpen={openRow}
              onDiscard={discardAsked}
            />
            {workflow.messages.value.length > 0 && (
              <div class="bar-messages">
                {workflow.messages.value.map((message, index) => (
                  <p
                    key={`${index}:${message.text}`}
                    role={message.level === 'error' ? 'alert' : 'status'}
                  >
                    {message.field === undefined
                      ? message.text
                      : `${message.field}: ${message.text}`}
                  </p>
                ))}
              </div>
            )}
            <div class="bar-body">
              {/* aria-disabled, not disabled: a busy button keeps the focus the user put on it. The handlers refuse a call that is not allowed. */}
              <div className="save-actions">
                <button
                  type="button"
                  class={`btn-cta ${publishNext ? 'btn-outlined' : 'btn-filled'}`}
                  ref={saveButton}
                  aria-disabled={!workflow.canSave.value}
                  aria-describedby={
                    changedKeys.length === 0 ? 'drawer-note-unsaved' : undefined
                  }
                  aria-keyshortcuts={keyshortcutsOf('S')}
                  data-shortcut={saveShortcutLabel(
                    isApplePlatform(navigator.platform),
                  )}
                  aria-busy={actions.save.busy || undefined}
                  onClick={() => void workflow.save()}
                >
                  {actions.save.busy && (
                    <span className="progress-mark" aria-hidden="true" />
                  )}
                  {labels.save[actions.save.label]}
                </button>
                <button
                  type="button"
                  class={`btn-cta ${publishNext ? 'btn-filled' : 'btn-outlined'}`}
                  aria-disabled={!workflow.canPublish.value}
                  aria-describedby={
                    publishBlock === 'nothing'
                      ? 'drawer-note-saved'
                      : publishReason === undefined
                        ? undefined
                        : 'publish-reason'
                  }
                  aria-busy={actions.publish.busy || undefined}
                  onClick={() => void workflow.publish()}
                >
                  {actions.publish.busy && (
                    <span className="progress-mark" aria-hidden="true" />
                  )}
                  {labels.publish[actions.publish.label]}
                </button>
              </div>
              {/* The line under the buttons keeps its room when a reason goes (the one of Publish goes while Save is busy), so the
                  buttons never move under the pointer. */}
              <div className="bar-reasons">
                {publishReason !== undefined && (
                  <p
                    id="publish-reason"
                    className={
                      notice === publishBlock
                        ? 'publish-reason'
                        : 'publish-reason visually-hidden'
                    }
                  >
                    {publishReason}
                  </p>
                )}
                <p
                  aria-live="polite"
                  className={
                    notice === 'feedback'
                      ? 'action-line'
                      : 'action-line visually-hidden'
                  }
                >
                  {lines[actions.line]}
                  {offered !== undefined && notice === 'feedback' && (
                    <>
                      {actions.line !== 'none' && ' '}
                      {strings.discardedLine}{' '}
                      <button
                        type="button"
                        class="btn-text undo-discard"
                        onClick={() => {
                          if (undo?.undo() === true)
                            saveButton.current?.focus();
                        }}
                      >
                        {strings.undoDiscard}
                      </button>
                    </>
                  )}
                </p>
              </div>
              {undo !== undefined && (
                <UndoHold
                  undo={undo}
                  offered={offered}
                  shown={notice === 'feedback'}
                />
              )}
            </div>
          </section>
        )}
      </div>
      <PanelSeparator
        initialWidth={panelWidth}
        hidden={panelHidden}
        label={strings.panelSeparator}
        {...(onPanelWidth === undefined ? {} : { onWidth: onPanelWidth })}
      />
      <Frame
        view={view}
        shell={shell}
        strings={strings}
        panel={{
          hidden: panelHidden,
          toggle: togglePanel,
          toggleRef: panelToggle,
        }}
        {...(preview === undefined ? {} : { preview })}
        openDocument={{
          offersDiscard: coverOffersDiscard,
          busy: workflow?.busy.value === true,
          discard: () => {
            if (openKey === undefined) return;
            // The Undo of a discard is in the panel, so a hidden panel is shown for it.
            if (panelHidden) changePanel(false);
            void discardDraft(openKey, true);
          },
        }}
      />
      <StatusBar
        view={view}
        reportProblem={strings.reportProblem}
        reportProblemHint={strings.reportProblemHint}
        reportDisclosureLabel={strings.reportDisclosureLabel}
        detailsLabel={strings.detailsLabel}
        {...(language === undefined
          ? {}
          : { language: { ...language, label: strings.languageLabel } })}
      />
    </main>
  );
}

/**
 * The one message on another origin: the address to open is a link when it is a usable http or https URL. The link goes to
 * the page open here, on the CMS origin, and the address shown stays the CMS origin.
 */
function NotCmsOrigin({
  strings,
  origin,
}: {
  readonly strings: Strings;
  readonly origin: string | undefined;
}): ComponentChildren {
  if (origin === undefined) return strings.notCmsOriginNoLink;
  const text = strings.notCmsOrigin(origin);
  const at = text.indexOf(origin);
  const address = cmsAddressOf(origin, window.location.href) ?? origin;
  return (
    <>
      {text.slice(0, at)}
      <a href={address}>{origin}</a>
      {text.slice(at + origin.length)}
    </>
  );
}

/** The CMS origin to open, when the server named a valid http or https URL; undefined for any other scheme or no value. */
function cmsOriginOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Focuses the list entry of a document the list view shows (the page list's row or the tree's), or else the chosen tab. */
function focusListEntry(documentKey: string | undefined): void {
  const list = document.getElementById('list-view');
  if (list === null) return;
  const rows =
    documentKey === undefined
      ? []
      : [
          ...list.querySelectorAll<HTMLElement>(
            'li[data-key] > button:first-child, [data-tree-id]',
          ),
        ].filter(
          (row) =>
            row.closest('[hidden]') === null &&
            (row.parentElement?.dataset.key === documentKey ||
              row.dataset.treeId === documentIdOf(documentKey)),
        );
  (
    rows[0] ??
    list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
    list.querySelector<HTMLElement>('button:not(.page-button)') ??
    list
  ).focus();
}

/** The breadcrumb labels of a field path, for a match of the text fallback. */
function fieldLabelsOf(
  path: readonly FieldSegment[],
  strings: Strings,
): readonly string[] {
  return fieldCrumbsOf(path, {
    item: strings.breadcrumbItem,
    emptyName: strings.breadcrumbEmptyName,
  }).map((crumb) => crumb.label);
}

/** The origin of the frame's URL, which is the preview's. Undefined before the URL is known, or when it is not a URL. */
function originOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}
