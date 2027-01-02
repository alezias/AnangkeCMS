// The editor's root view: the side panel with the documents of the page, the frame with the site, the form
// of the open document, and the status bar. On an origin other than origins.cms it shows its one message and nothing else.
// It holds no text of its own: each text is a key of `strings`.
import { effect, type ReadonlySignal } from '@preact/signals';
import {
  collectionName,
  collectionOfKey,
  type DocumentPageBody,
  documentName,
  MARK_NONE,
  ownDocumentOf,
  pageOwnOf,
  pagePathOfKey,
  pageTitleOf,
  samePage,
  underBase,
  withBase,
  withoutBase,
} from 'cms-contract';
import type { ComponentChildren } from 'preact';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import {
  type ClickMessage,
  keyPressOf,
  type Shortcut,
  shortcutOf,
} from 'preview-protocol';
import { failureSentenceOf } from '../api/messages.ts';
import { actionStates, type LiveLine } from '../model/action-states.ts';
import { pageAddressOf } from '../model/address.ts';
import {
  type AlsoDocument,
  type AlsoEntry,
  alsoNamesOf,
  alsoOthersOf,
  besideTargetsOf,
  type ClickTarget,
  entryOf,
} from '../model/click-also.ts';
import {
  nearTargetsOf,
  targetOfMark,
  targetsOfClick,
} from '../model/click-to-edit.ts';
import { cmsAddressOf } from '../model/cms-address.ts';
import { documentIdOf } from '../model/content-tree.ts';
import type { DiscardUndo } from '../model/discard-undo.ts';
import { folderOfId, newFileOf } from '../model/document-actions.ts';
import type { DocumentNames } from '../model/document-names.ts';
import {
  isLocated,
  type OpenedFrom,
  pageShows,
  pageToShow,
} from '../model/document-page.ts';
import type {
  DocumentSession,
  OpenDocument,
} from '../model/document-session.ts';
import type { DraftStore } from '../model/draft-store.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { failedPageOf } from '../model/failed-pages.ts';
import { sameFieldPath, withoutNegativeClaims } from '../model/field-map.ts';
import { dataOf, isMarkdown } from '../model/field-values.ts';
import { hoverNameOf, type PageHover } from '../model/hover-name.ts';
import { itemChoicesOf } from '../model/item-choices.ts';
import type { Origin } from '../model/landing.ts';
import { discriminatorsOf, layoutKept } from '../model/layout-kept.ts';
import { linkedDocumentOf } from '../model/linked-document.ts';
import { isKnownAddress, type PageKind } from '../model/new-page.ts';
import type { OtherTabEdits } from '../model/other-tab-edits.ts';
import { pageGroupsOf } from '../model/page-groups.ts';
import {
  ownPagePathOf,
  type PageMemory,
  pageMemoryOf,
} from '../model/page-memory.ts';
import { knownPagesOf, trailOf } from '../model/page-trail.ts';
import { DEFAULT_PANEL_WIDTH } from '../model/panel-width.ts';
import type { DraftPersister } from '../model/persist.ts';
import {
  createPreviewControl,
  type PreviewControl,
} from '../model/preview-width.ts';
import type { DraftRestoration } from '../model/restore-drafts.ts';
import { saveNoticeOf } from '../model/save-notice.ts';
import type {
  PublishBlock,
  PublishedNote,
  SaveWorkflow,
} from '../model/save-workflow.ts';
import {
  isApplePlatform,
  keyshortcutsOf,
  saveShortcutLabel,
} from '../model/shortcuts.ts';
import type { SiteSchema } from '../model/site-schema.ts';
import type { ThemeSwitch } from '../model/theme.ts';
import type { PageMove, Shell } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';
import { AlsoContext, type AlsoLineValue } from './also-line.tsx';
import { blurCommitOf } from './blur-commit.ts';
import type { ContentReveal, ContentTreeProps } from './content-tree.tsx';
import { DocumentForm } from './document-form.tsx';
import { Drawers } from './drawers.tsx';
import type { FieldServices } from './fields/field-props.ts';
import { type ClickPoint, Frame, keepPlaceShown } from './frame.tsx';
import type { ItemQuestion } from './item-bubble.tsx';
import { NewPageForm } from './new-page-form.tsx';
import { PagePicker } from './page-picker.tsx';
import { PanelSeparator } from './panel-separator.tsx';
import { SaveMessages } from './save-messages.tsx';
import { type ListTab, SidePanel } from './side-panel.tsx';
import { type LanguageChoice, StatusBar } from './status-bar.tsx';
import { UndoHold } from './undo-hold.tsx';
import {
  type DocumentPageRequest,
  useDocumentPage,
} from './use-document-page.ts';
import { type NewPageRequests, useNewPage } from './use-new-page.ts';

/** The "Also" line of the field a click opened, in the open of the document it was made for. */
interface AlsoState {
  readonly generation: number;
  readonly opened: ClickTarget;
  /** Every field the click leads to, the opened one among them. */
  readonly entries: readonly AlsoEntry[];
  /** The draft value the entries' places were read from. */
  readonly value: unknown;
}

/** How long the note of a click that leads nowhere stays. */
export const NOTE_MS = 4000;

const NO_PERMALINKS: ReadonlyMap<string, string> = new Map();
const NO_PAGE_DOCUMENTS: ReadonlyMap<string, string> = new Map();
const NO_ENTRIES: ReadonlyMap<
  string,
  { readonly shared?: boolean; readonly label?: string }
> = new Map();

export interface AppProps {
  readonly shell: Shell;
  readonly session: DocumentSession;
  /** Asks for the page of a document. Without it only the settings file and the permalinks name a document's page. */
  readonly documentPage?: DocumentPageRequest;
  /** What New page asks the server about kinds with no permalink. */
  readonly newPages?: NewPageRequests;
  /** The requests the form's widgets make. */
  readonly services: FieldServices;
  readonly strings: Strings;
  /** The language shown and the action that changes it: the status bar's language select. Without it there is no select. */
  readonly language?: Omit<LanguageChoice, 'label'>;
  readonly siteName: ReadonlySignal<string>;
  /** The product version the status bar shows. Without it the bar names no product. */
  readonly version?: string;
  /** The theme shown and the action that changes it: the status bar's light or dark button. Without it there is none. */
  readonly theme?: ThemeSwitch;
  /** Whether the panel starts hidden (the browser's remembered choice), and the action that keeps a new choice. */
  readonly panelHidden?: boolean;
  readonly onPanelHidden?: (hidden: boolean) => void;
  /** The panel's width as the browser kept it, in CSS pixels, and the action that keeps a new width. */
  readonly panelWidth?: number;
  readonly onPanelWidth?: (width: number) => void;
  /** The preview's width and Fit. Without it they start at the defaults and no choice is kept. */
  readonly preview?: PreviewControl;
  readonly workflow?: SaveWorkflow;
  readonly restoration?: DraftRestoration;
  readonly persistence?: DraftPersister['status'];
  /** The drafts of the documents: the side panel lists the dirty ones even when the render failed. */
  readonly drafts?: Pick<DraftStore, 'dirtyKeysChanged' | 'discard' | 'entry'>;
  /** The reads of the content tree ("All site content"). Without them the side panel lists the page's documents only. */
  readonly contentTree?: Pick<
    ContentTreeProps,
    'readSchema' | 'listCollection' | 'reloadCollection'
  >;
  /** Whether the site hides a document, with its unsaved draft taken into account: its row shows "Hidden". */
  readonly hiddenOf?: (key: string) => boolean;
  /** The permalink of each collection, read once when the editor starts: the page's name and its own document come from it. */
  readonly permalinks?: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The paths of the site's fixed pages, listed by the page picker. */
  readonly fixedPages?: ReadonlySignal<readonly string[]>;
  /** The document the settings file's `pages` names for each address, by address without the base. */
  readonly pageDocuments?: ReadonlySignal<ReadonlyMap<string, string>>;
  /** The site's collections by name, from the schema: a collection's label names its line, and a shared one lists its documents across the site. */
  readonly entries?: SiteSchema['entries'];
  /** The site's `base`, undefined for a site at the root. */
  readonly base?: ReadonlySignal<string | undefined>;
  /** The origin of the live site, whose pasted addresses the page picker takes. */
  readonly liveOrigin?: ReadonlySignal<string | undefined>;
  /** The documents another tab writes while this tab holds them dirty: the form of each shows a notice. */
  readonly otherTab?: OtherTabEdits;
  /** The readable names of the documents. Without it every document is shown by its key. */
  readonly names?: DocumentNames | undefined;
  /** The undo of a discard: without it a discard cannot be undone. */
  readonly undo?: DiscardUndo;
  /** True while the session has ended: a line above Save and Publish says so. */
  readonly signedOut?: ReadonlySignal<boolean>;
  /** The name of who is signed in. Undefined for a server with no sign-in. */
  readonly signedInAs?: ReadonlySignal<string | undefined>;
  readonly onSignOut?: () => void;
  /** Writes what was typed last, which may still wait for its write, so that `persistence` says whether it is kept. */
  readonly keepDrafts?: () => void;
}

function isKept(persistence: DraftPersister['status'] | undefined): boolean {
  return persistence === undefined || persistence.value === 'kept';
}

export function App({
  shell,
  session,
  documentPage,
  newPages,
  services,
  strings,
  language,
  siteName,
  version,
  theme,
  panelHidden: initialPanelHidden = false,
  onPanelHidden,
  panelWidth = DEFAULT_PANEL_WIDTH,
  onPanelWidth,
  preview: kept,
  workflow,
  restoration,
  persistence,
  drafts,
  contentTree,
  hiddenOf,
  permalinks,
  fixedPages,
  pageDocuments,
  entries,
  base,
  liveOrigin,
  otherTab,
  names,
  undo,
  signedOut: signedOutSignal,
  signedInAs,
  onSignOut,
  keepDrafts,
}: AppProps) {
  const view = shell.view.value;
  const signedOut = signedOutSignal?.value === true;
  /** False when the browser cannot keep the drafts, so leaving this page would lose them. */
  const draftsKept = isKept(persistence);
  const userName = signedInAs?.value;
  const ownPreview = useMemo(() => createPreviewControl(), []);
  const preview = kept ?? ownPreview;
  // The Save and Publish confirmations have timers: the teardown of the App clears them.
  useEffect(() => () => workflow?.dispose(), [workflow]);
  useEffect(() => () => undo?.dispose(), [undo]);
  const saveButton = useRef<HTMLButtonElement>(null);
  const paneScroll = useRef<HTMLDivElement>(null);
  // The last publish's line that the screen reader has read: a line that comes back is not read a second time.
  const heardNote = useRef<PublishedNote | undefined>(undefined);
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
  // The panel shows the list view (two tabs) or the document view (the form, under the site's name and a back button). The tab chosen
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
  // A line of the list opens All site content on its collection. Each line click is a new reveal, so a repeat click reveals again.
  const [reveal, setReveal] = useState<ContentReveal | undefined>(undefined);
  const revealCount = useRef(0);
  const openCollection = (collection: string): void => {
    revealCount.current += 1;
    setTab('all');
    setReveal({ collection, at: revealCount.current });
  };
  const listTab = contentTree === undefined ? 'page' : tab;
  const formOpen = session.current.value !== undefined;
  const formKey = session.current.value?.key;
  useEffect(() => {
    if (formKey !== undefined) shell.showFields(formKey);
  }, [formKey, shell]);
  // The key of the document a list row opened, and whether the focus was in the document view when it closed. When the view
  // closes with the focus in it, the focus goes to the row that opened the document, or else to the tab, instead of being lost.
  const openedFrom = useRef<string | undefined>(undefined);
  // The page the person was on while the document is open: the back button returns there.
  const pageMemory = useRef<PageMemory | undefined>(undefined);
  /** The last open that may move the preview: its number, how it was made, the page the preview was on and the pages
   *  asked for by then. */
  const moving = useRef<{
    at: number;
    how: OpenedFrom;
    page: string | undefined;
    navigations: number;
    /** The wait started with the click, when it may lead to another page. */
    move: PageMove | undefined;
  }>(undefined);
  const focusInDocument = useRef(false);
  const closedSeen = useRef(closedByPage);
  // A list that takes the place of a form, or of another page's list, starts at its top: the pane would keep the scroll of
  // what was there. It comes before the effect below, whose focus scrolls to a row that is out of view.
  useLayoutEffect(() => {
    if (!formOpen && paneScroll.current !== null)
      paneScroll.current.scrollTop = 0;
  }, [formOpen, view.path]);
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
  // The line that says the session has ended is in the panel, so a hidden panel is shown for it. The focus stays.
  useEffect(() => {
    if (signedOut) setPanelHidden(false);
  }, [signedOut]);
  // What a click opens has to be seen and typed in, so it shows a hidden panel. Nothing in a hidden panel takes the focus or
  // scrolls, so the document's heading takes it once the panel is drawn, and a field a reveal asks for takes it from there.
  const panelIsHidden = useRef(panelHidden);
  panelIsHidden.current = panelHidden;
  const owed = useRef<'heading' | 'top' | 'failure' | undefined>(undefined);
  const showForClick = (at: 'heading' | 'top' | 'failure'): void => {
    if (!panelIsHidden.current) return;
    owed.current = at;
    changePanel(false);
  };
  /** Shows the panel for what a click's open came to: the document, or why it could not be opened. True for the document. */
  const showOpened = (key: string, at: 'heading' | 'top'): boolean => {
    const opened = session.current.peek()?.key === key;
    if (opened) showForClick(at);
    // The message is in view and no heading takes the focus: a document that is still there is another one.
    else if (session.failure.peek() !== undefined) showForClick('failure');
    return opened;
  };
  useLayoutEffect(() => {
    const at = owed.current;
    const pane = paneScroll.current;
    if (panelHidden || at === undefined || pane === null) return;
    owed.current = undefined;
    // A fitted frame is scaled to the narrower pane, so all of it stays shown.
    const clicked = shell.click.peek();
    const stage = document.querySelector('.preview-stage');
    if (!preview.settings.peek().fit && clicked !== undefined && stage !== null)
      keepPlaceShown(stage, clicked.x);
    if (at === 'failure') {
      pane
        .querySelector('[data-open-failure]')
        ?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (at === 'top') pane.scrollTop = 0;
    pane
      .querySelector<HTMLElement>('[data-document-heading]')
      ?.focus({ preventScroll: true });
  }, [panelHidden]);
  // Ctrl or Command with S saves when Save is enabled; the browser's own save dialog never opens. The same keys typed in the
  // preview come from the shell. The listeners are set once and read the newest actions through the ref.
  const shortcutActions = useRef<Record<Shortcut, () => void>>({
    save: () => undefined,
    panel: () => undefined,
  });
  shortcutActions.current = {
    save: () => {
      // A focused number box holding a partly typed number, or a date box, writes its value only when it loses the focus. It is
      // blurred first, so Save reads the value, and the focus goes back to it once Save is queued.
      const box = blurCommitOf(document.activeElement);
      box?.blur();
      if (workflow?.canSave.peek()) void workflow.save();
      box?.focus();
    },
    panel: togglePanel,
  };
  useEffect(() => {
    const run = (shortcut: Shortcut): void =>
      shortcutActions.current[shortcut]();
    const onKeyDown = (event: KeyboardEvent): void => {
      const shortcut = shortcutOf(keyPressOf(event));
      if (shortcut === undefined) return;
      event.preventDefault();
      run(shortcut);
    };
    document.addEventListener('keydown', onKeyDown);
    const stopFrame = shell.onShortcut(run);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      stopFrame();
    };
  }, [shell]);
  const click = shell.click.value;
  /** Names the field under the page's resting pointer. */
  const hoverName = useRef<(hover: PageHover) => Promise<string | undefined>>(
    async () => undefined,
  );
  useEffect(() => shell.onHover((hover) => hoverName.current(hover)), [shell]);
  const [also, setAlso] = useState<AlsoState | undefined>(undefined);
  /** The place of the last click that led to no field, while its note shows. */
  const [note, setNote] = useState<ClickPoint | undefined>(undefined);
  /** The bubble of a click on a chosen item, while it asks. */
  const [question, setQuestion] = useState<
    Omit<ItemQuestion, 'close'> | undefined
  >(undefined);
  const noteCount = useRef(0);
  const clickSeq = useRef(0);
  /** The preview path the render last saw: a new page invalidates a held click search. */
  const seenPath = useRef<string | undefined>(view.path);
  if (seenPath.current !== view.path) {
    seenPath.current = view.path;
    clickSeq.current += 1;
  }
  /** Takes away what the last click left: its note, its bubble and its "Also" line. */
  const forgetClick = (): void => {
    setNote(undefined);
    setQuestion(undefined);
    setAlso(undefined);
  };
  const invalidateSearch = (): void => {
    clickSeq.current += 1;
    forgetClick();
  };
  const canOpen = (): boolean =>
    restoration === undefined || restoration.ready.peek();
  /** Opens a document from a click in the preview and reveals its field; only the newest click may reveal. */
  async function openAndReveal(
    { document: documentKey, path, part, shut }: ClickTarget,
    seq: number,
    origin: Origin,
    entriesOf: (open: OpenDocument) => readonly AlsoEntry[],
  ): Promise<void> {
    if (!canOpen() || clickSeq.current !== seq) return;
    // No list row opened it, unless it is the document the row already opened.
    if (openedFrom.current !== documentKey) openedFrom.current = undefined;
    shell.noteOpened(documentKey);
    await session.open(documentKey);
    if (clickSeq.current !== seq) return;
    const open = session.current.peek();
    if (!showOpened(documentKey, 'heading') || open === undefined) return;
    setAlso({
      generation: open.generation,
      opened: { document: documentKey, path },
      entries: entriesOf(open),
      value: session.value.peek(),
    });
    const body = open.tree.body !== undefined && sameFieldPath(path, ['body']);
    if (body) session.expand.revealBody(origin);
    else if (part) session.expand.revealPart([...path], origin, shut);
    else session.expand.reveal([...path], origin);
  }
  /** Opens a document from a click on a mark that names no field of it, at its top. */
  async function openAtTop(documentKey: string, seq: number): Promise<void> {
    if (!canOpen() || clickSeq.current !== seq) return;
    if (openedFrom.current !== documentKey) openedFrom.current = undefined;
    shell.noteOpened(documentKey);
    await session.open(documentKey);
    if (clickSeq.current !== seq) return;
    showOpened(documentKey, 'top');
    if (paneScroll.current !== null) paneScroll.current.scrollTop = 0;
  }
  /** Asks what a click on a chosen item is for. False when nobody chose the item for that place: it then opens at once. */
  async function ask(
    point: {
      readonly x: number;
      readonly y: number;
      readonly near?: ClickMessage['near'];
      readonly others?: ClickMessage['others'];
    },
    item: string,
    listed: readonly string[],
    seq: number,
    open: (seq: number) => Promise<void>,
  ): Promise<boolean> {
    // The page's own document opens at once, and a document does not hold itself: with no other one, nothing is read.
    const others = listed.filter((key) => key !== item);
    if (item === pageKey || others.length === 0) return false;
    const documents = await Promise.all(
      others.map((key) => session.searchable(key)),
    );
    if (clickSeq.current !== seq) return true;
    const read = documents.filter((document) => document !== undefined);
    const targetsOf = (clues: NonNullable<ClickMessage['near']>) =>
      nearTargetsOf(
        clues,
        async (key) => read.find((document) => document.key === key),
        shell.draftRow,
      );
    const near = await targetsOf(point.near ?? []);
    const beside = await Promise.all((point.others ?? []).map(targetsOf));
    if (clickSeq.current !== seq) return true;
    const choices = itemChoicesOf({
      item,
      own: pageKey,
      documents: read,
      strings,
      near,
      others: beside,
      nameOf: ({ key, format, value }) =>
        nameOf?.(key) ?? nameFrom(key, dataOf(isMarkdown(format), value)),
    });
    if (choices.kind === 'open') return false;
    const clickedItem = await session.searchable(item);
    if (clickSeq.current !== seq) return true;
    if (clickedItem === undefined) return false;
    const choose = (run: (seq: number) => Promise<void>) => (): void => {
      setQuestion(undefined);
      void run(++clickSeq.current);
    };
    const collection = collectionOfKey(item) ?? '';
    const entry = schemaEntries?.get(collection);
    noteCount.current += 1;
    setQuestion({
      x: point.x,
      y: point.y,
      id: noteCount.current,
      title:
        nameOf?.(item) ??
        nameFrom(
          item,
          dataOf(isMarkdown(clickedItem.format), clickedItem.value),
        ),
      kind: entry?.singular ?? collectionName(collection, entry?.label),
      edit: { ...choices.edit, run: choose(open) },
      changes: choices.places.map(({ holder, change }) => ({
        ...change,
        run: choose((at) => openAndReveal(holder, at, 'page', () => [])),
      })),
    });
    return true;
  }
  const showNote = (
    { x, y }: { readonly x: number; readonly y: number },
    why: Pick<ClickPoint, 'unsearched' | 'calculated' | 'several'>,
  ): void => {
    noteCount.current += 1;
    setNote({ x, y, id: noteCount.current, ...why });
  };
  const alsoLabels = {
    item: strings.breadcrumbItem,
    address: strings.addressName,
  };
  hoverName.current = async (hover) =>
    canOpen()
      ? hoverNameOf(hover, {
          reads: view.documents,
          read: (key) => session.searchable(key),
          labels: alsoLabels,
          documentLabel: ({ key, format, value }) => {
            const collection = collectionOfKey(key) ?? '';
            const entry = schemaEntries?.get(collection);
            const name =
              nameOf?.(key) ?? nameFrom(key, dataOf(isMarkdown(format), value));
            return `${entry?.singular ?? collectionName(collection, entry?.label)}: ${name}`;
          },
        })
      : undefined;
  // A click in the preview opens the best field and offers the others under it; with none, a note says so where the click
  // was. A new click, a new preview path and an explicit open invalidate a click still waiting for its reads.
  useEffect(() => {
    if (click === undefined) return;
    const seq = ++clickSeq.current;
    forgetClick();
    session.expand.untint();
    void (async () => {
      if (!canOpen()) return;
      // The site's mark comes before everything else the click says.
      if (click.mark === MARK_NONE) {
        showNote(click, { calculated: true });
        return;
      }
      const named =
        click.mark === undefined
          ? undefined
          : // The page wrote the key: only a document the page read, or one the CMS lists, is asked for.
            await targetOfMark(
              click.mark,
              async (key) =>
                view.documents.includes(key) || (await session.listed(key))
                  ? session.searchable(key)
                  : undefined,
              shell.draftRow,
            );
      if (clickSeq.current !== seq) return;
      // A mark of a whole document gives way to a field the page located below the marked element.
      const marked =
        named?.path.length === 0 && click.path?.length ? undefined : named;
      let cut = false;
      let several = false;
      let targets: readonly ClickTarget[];
      const openKey = session.current.peek()?.key;
      const evidence = shell.evidence.peek();
      const listedRows = pageGroupsOf({
        documents: view.documents,
        dirtyDocuments: changedKeys,
        evidence,
        openDocument: openKey,
        own: pageKey,
        named: view.pageNamed,
        elsewhere,
        sharedCollections,
      });
      /** The documents the panel lists for the page, in its order. */
      const listed = [
        ...listedRows.thisPage,
        ...listedRows.shared,
        ...listedRows.metadata,
      ];
      // A mark says what was clicked, not why the item is there, so a marked click asks too. The open document never does.
      if (marked?.path.length === 0 && click.path === undefined) {
        const openTop = (at: number): Promise<void> =>
          openAtTop(marked.document, at);
        if (
          marked.document !== openKey &&
          (await ask(click, marked.document, listed, seq, openTop))
        )
          return;
        await openTop(seq);
        return;
      }
      // What a mark names opens whatever text is at the place, and counts as aimed at: a row it names opens.
      const { mark: _, ...unmarked } = click;
      targets = await targetsOfClick(
        marked === undefined
          ? click
          : { ...unmarked, ...marked, text: '', target: 'text' },
        {
          documents: view.documents,
          read: (key) => session.searchable(key),
          openKey,
          ownKey: pageKey,
          likely: new Set([
            ...listed,
            ...changedKeys,
            ...(changes?.map((change) => change.key) ?? []),
          ]),
          shown: evidence ?? shell.shown.peek(),
          leftOut: () => {
            cut = true;
          },
          linked: linkedDocumentOf(click.href, {
            frameSrc: view.frameSrc,
            path: view.path,
            base: base?.value,
            liveOrigin: liveOrigin?.value,
            pages: namedPages,
            documents: view.documents,
            permalinks: permalinkMap,
          }),
          tied: () => {
            several = true;
          },
        },
      );
      if (clickSeq.current !== seq) return;
      const [first] = targets;
      if (first === undefined) {
        showNote(click, {
          unsearched: cut || shell.shown.peek()?.failed,
          several,
        });
        return;
      }
      const { path } = click;
      let entriesOf: (open: OpenDocument) => readonly AlsoEntry[];
      if (first.part) entriesOf = () => [];
      else if (
        (marked !== undefined && sameFieldPath(first.path, marked.path)) ||
        (path !== undefined &&
          click.document === first.document &&
          sameFieldPath(first.path, path))
      ) {
        // The page named the field: the ones beside it are read from the document as it opens.
        entriesOf = (open) => {
          const document: AlsoDocument = {
            ...open,
            value: session.value.peek(),
          };
          return [
            first,
            ...besideTargetsOf(document, first.path, alsoLabels),
          ].map((target) => entryOf(document, target.path, alsoLabels));
        };
      } else {
        const matched = await Promise.all(
          targets.map(async (target) => {
            const document = await session.searchable(target.document);
            return document === undefined
              ? undefined
              : entryOf(document, target.path, alsoLabels);
          }),
        );
        if (clickSeq.current !== seq) return;
        const entries = matched.filter((entry) => entry !== undefined);
        entriesOf = () => entries;
      }
      const openClicked = (at: number): Promise<void> =>
        openAndReveal(first, at, 'page', entriesOf);
      // Clicks on the open document's card go straight to the field.
      if (
        first.document !== openKey &&
        (await ask(click, first.document, listed, seq, openClicked))
      )
        return;
      await openClicked(seq);
    })();
  }, [click]);
  useEffect(forgetClick, [view.path]);
  // The line holds fields by their places: it leaves when a list item is moved, added or removed, or a block changes type.
  useEffect(() => {
    if (also === undefined) return;
    let seen = also.value;
    return effect(() => {
      const open = session.current.value;
      const next = session.value.value;
      if (open?.generation !== also.generation) return;
      if (!layoutKept(seen, next, discriminatorsOf(open.tree)))
        setAlso(undefined);
      seen = next;
    });
  }, [also]);
  // The note leaves after a few seconds, or on a click in the editor. A click on the page is a new click, handled above.
  useEffect(() => {
    if (note === undefined) return;
    const leave = (): void => setNote(undefined);
    const timer = setTimeout(leave, NOTE_MS);
    document.addEventListener('pointerdown', leave, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', leave, true);
    };
  }, [note]);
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
  /** Names a document that no list has named, from its fields. */
  const nameFrom = names?.nameFrom ?? documentName;
  /** The page the frame is on, without the site's base: as the fixed pages and the permalinks name pages. */
  const sitePath =
    view.path === undefined ? undefined : withoutBase(base?.value, view.path);
  const openNow = session.current.value;
  const alsoLine: AlsoLineValue | undefined = (() => {
    if (
      also === undefined ||
      openNow?.generation !== also.generation ||
      openNow.key !== also.opened.document
    )
      return undefined;
    const { opened, entries } = also;
    const others = alsoOthersOf(entries, opened);
    const texts = alsoNamesOf(
      others,
      opened,
      (key) => nameOf?.(key) ?? nameFrom(key, undefined),
      strings.fieldPathLabel,
    );
    return {
      pathKey: pathKeyOf(opened.path),
      label: strings.alsoLabel,
      links: others.map(({ target }, at) => ({
        key: `${target.document}:${pathKeyOf(target.path)}`,
        name: texts[at] ?? '',
        open: () => {
          const seq = clickSeq.current + 1;
          clickSeq.current = seq;
          void openAndReveal(target, seq, 'form', () => entries);
        },
      })),
    };
  })();
  // The page's own document and the page's name: the page tab, the breadcrumbs' first step and the groups of the list use them.
  const pageKey =
    sitePath === undefined
      ? undefined
      : pageOwnOf(
          view.pageOwn,
          sitePath,
          view.documents,
          permalinks?.value ?? NO_PERMALINKS,
        );
  const fixedList = fixedPages?.value;
  const namedPages = pageDocuments?.value ?? NO_PAGE_DOCUMENTS;
  const permalinkMap = permalinks?.value ?? NO_PERMALINKS;
  const schemaEntries = entries?.value;
  /** The collections the settings file marks as shared across the site. */
  const sharedCollections = useMemo(
    () =>
      new Set(
        [...(schemaEntries ?? NO_ENTRIES)]
          .filter(([, entry]) => entry.shared === true)
          .map(([name]) => name),
      ),
    [schemaEntries],
  );
  /** The own documents of the other pages: the fixed pages' (a page may read a footer's home document), and the documents the settings file's pages name for the other addresses. A page may read them, but they are not its own. */
  const elsewhere = useMemo(() => {
    const named = [...namedPages]
      .filter(([path]) => sitePath === undefined || !samePage(path, sitePath))
      .map(([, key]) => key);
    // What the settings file says wins over a guess from the names: a fixed page the file names gets no guess, and a guess of
    // a collection the site shares stays out, so the collection lists the document as shared.
    const guessed = (fixedList ?? [])
      .filter(
        (path) =>
          path !== sitePath &&
          ![...namedPages.keys()].some((address) => samePage(address, path)),
      )
      .map((path) => ownDocumentOf(path, view.documents, permalinkMap))
      .filter(
        (key): key is string =>
          key !== undefined &&
          !sharedCollections.has(collectionOfKey(key) ?? ''),
      );
    return new Set(
      [...guessed, ...named].filter(
        (key): key is string => key !== undefined && key !== pageKey,
      ),
    );
  }, [
    fixedList,
    namedPages,
    sharedCollections,
    sitePath,
    view.documents,
    permalinkMap,
    pageKey,
  ]);
  /** The label the site gives a collection, so a line names it as the collection's own name does. */
  const collectionLabelOf = (collection: string): string | undefined =>
    schemaEntries?.get(collection)?.label;
  const pageName =
    sitePath === undefined
      ? strings.breadcrumbPage
      : pageTitleOf(
          sitePath,
          pageKey,
          (key) => nameOf?.(key),
          strings.homeName,
        );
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
  // A page that failed to render and reads a change, saved or not: said beside Save and Publish.
  const failedPage = failedPageOf(shell.failedPages.value, [
    ...changedKeys,
    ...(changes?.map((change) => change.key) ?? []),
  ]);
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
    Exclude<PublishBlock, 'busy' | 'nothing' | 'signed-out'>,
    string
  > = {
    restoring: strings.publishNeedsRestore,
    conflict: strings.publishNeedsConflicts,
    unsaved: strings.publishNeedsSave,
  };
  // Shown only while the button is disabled, and only when a cause is known. A restore that failed and is not running says
  // how to continue; while it runs, the line says to wait.
  const publishBlock = workflow?.publishBlock.value;
  const restoreFailed =
    (restoration?.errors.value.length ?? 0) > 0 &&
    restoration?.pending.value !== true;
  const publishReason =
    workflow !== undefined &&
    !workflow.canPublish.value &&
    publishBlock !== undefined &&
    publishBlock !== 'signed-out' &&
    publishBlock !== 'busy' &&
    publishBlock !== 'nothing'
      ? publishBlock === 'restoring' && restoreFailed
        ? strings.publishRetryDrafts(strings.retryDrafts)
        : publishReasons[publishBlock]
      : undefined;
  // The line that tells what the preview is doing, or that a discard can be undone, is a candidate for the one notice under the
  // buttons. The others only read out: the button shows the same words.
  const offered = undo?.offered.value;
  const published = workflow?.published.value;
  const feedback =
    actions.line === 'savedUpdating' ||
    actions.line === 'waiting' ||
    actions.line === 'publishing';
  const openKey = session.current.value?.key;
  // Whether the list puts the open document under "Shared across the site", also when the page does not read it, as one
  // opened from All site content.
  const openShared =
    openKey !== undefined &&
    pageGroupsOf({
      documents: view.documents.includes(openKey)
        ? view.documents
        : [...view.documents, openKey],
      dirtyDocuments: [],
      evidence: shell.evidence.value,
      openDocument: openKey,
      own: pageKey,
      named: view.pageNamed,
      elsewhere,
      sharedCollections,
    }).shared.includes(openKey);
  /** The page the open document's permalink names, when its collection has one. */
  const namedPage =
    openKey === undefined
      ? undefined
      : pagePathOfKey(permalinks?.value ?? NO_PERMALINKS, openKey);
  // A new document has no page to go to until it is saved.
  const saved =
    openKey !== undefined &&
    drafts?.entry(openKey)?.value.baseRevision !== null;
  const showPage = (path: string): void =>
    shell.showPage(withBase(base?.value, path));
  const newPage = useNewPage({
    session,
    shell,
    view,
    saved,
    strings,
    entries: schemaEntries,
    base: base?.value,
    requests: newPages,
  });
  /** The address above the preview: the new page's while a line stands for it, else that of the page on screen. */
  const shownPath =
    newPage.address === undefined
      ? sitePath
      : withoutBase(base?.value, newPage.address);
  // Saving a new document later is no open: it moves nothing.
  if (!saved && openNow !== undefined && moving.current?.at === openNow.opened)
    moving.current = undefined;
  const found = useDocumentPage(documentPage, openNow, saved, (answer) => {
    const move = moving.current;
    if (
      openNow === undefined ||
      move === undefined ||
      move.at !== openNow.opened
    )
      return;
    // The first answer of an open decides for good: no later one moves anything.
    moving.current = undefined;
    const to = pageOfAnswer(openNow.key, move, answer);
    if (to !== undefined) {
      if (move.move === undefined) showPage(to);
      else move.move.show(withBase(base?.value, to));
    }
    // Nothing when the page is on its way: the wait is then that page's.
    move.move?.stay();
  });
  /** The page the answer of a lookup takes the preview to, or undefined to stay. */
  function pageOfAnswer(
    key: string,
    move: NonNullable<(typeof moving)['current']>,
    answer: DocumentPageBody | undefined,
  ): string | undefined {
    if (shell.view.peek().frameText !== undefined) return;
    // With no answer, a document opened from All site content still goes to the page the site declares for it.
    const declared =
      answer === undefined && move.how === 'content'
        ? ownPagePathOf(key, namedPages, permalinkMap)
        : undefined;
    const page = answer?.state === 'page' ? answer.path : declared;
    const own =
      answer === undefined || (answer.state === 'page' && answer.own === true);
    const path = shell.view.peek().path;
    const current =
      path === undefined ? undefined : withoutBase(base?.value, path);
    // The person went to another page while the answer was on its way: they stay there.
    const wentElsewhere =
      current !== move.page || shell.navigations() !== move.navigations;
    if (page === undefined || wentElsewhere) return;
    return current === undefined
      ? page
      : pageToShow({
          opened: move.how,
          page,
          own,
          current,
          shows: pageShows(
            key,
            shell.evidence.peek(),
            shell.view.peek().pageReads,
          ),
        });
  }
  // A document that closes, or gives way to another, drops its lookup: the page stays.
  useEffect(() => {
    const move = moving.current;
    if (move !== undefined && move.at === openNow?.opened)
      return () => move.move?.stay();
  }, [openNow?.opened]);
  // The page the server found; until it answers, the one the settings file or the permalink declares.
  const itsPage = !(openKey !== undefined && saved)
    ? undefined
    : found === undefined
      ? ownPagePathOf(openKey, namedPages, permalinkMap)
      : found.state === 'page'
        ? found.path
        : undefined;
  pageMemory.current = pageMemoryOf(
    pageMemory.current,
    openNow,
    sitePath,
    itsPage,
  );
  // The heading offers the document's own page while the preview is on another one and can be asked for it.
  // A new page the preview could not show is asked for from here too; one with fields to fill in is not. It is not offered
  // while a page is opening, which is about to be the one on screen.
  const seeItsPage =
    !view.opening &&
    newPage.cover?.kind !== 'fill' &&
    itsPage !== undefined &&
    sitePath !== undefined &&
    view.frameText === undefined &&
    !samePage(sitePath, itsPage)
      ? () => {
          if (!newPage.seeAgain(withBase(base?.value, itsPage)))
            showPage(itsPage);
        }
      : undefined;
  // On the page's tab the back button goes to the page the person was on; All site content stays as it is.
  const returnTo = listTab === 'page' ? pageMemory.current?.from : undefined;
  const listLabel =
    listTab === 'page' ? strings.byPageTab : strings.contentHeading;
  /** The back button, of the heading and of the bar. */
  const backButton = (kind: string) => (
    <button
      type="button"
      class={`${kind} btn-text`}
      aria-label={strings.backToList(listLabel)}
      title={listLabel}
      onClick={() => {
        session.close();
        if (returnTo !== undefined) showPage(returnTo);
      }}
    >
      <span class="back-mark" aria-hidden="true" />
      <span class="panel-back-name">{listLabel}</span>
    </button>
  );
  // The cover of a removed page offers Discard changes only when discarding can bring the page back: the page reads the open
  // document, and that document is the page's own or a data file. Another entry the page only lists would lose its edit for
  // nothing. A page with no document of its own offers it for any document it reads.
  const coverOffersDiscard =
    openKey !== undefined &&
    session.dirty.value &&
    view.pageReads.includes(openKey) &&
    (pageKey === undefined ||
      openKey === pageKey ||
      openKey.startsWith('data:'));
  // Nothing unsaved and nothing saved waiting to be published: the cover of a removed page then names no change. Saved
  // changes count only once the server has answered the list.
  const quietMissing =
    changedKeys.length === 0 &&
    workflow?.changesState.value === 'known' &&
    savedCount === 0;
  // The open document's own page is missing because the document is switched off: the cover offers to show it again.
  const showAgain =
    openKey !== undefined && openKey === pageKey && session.hidden.value
      ? () => session.setShown(true)
      : undefined;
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
    published: published !== undefined,
  });
  // What the last publish said: the commit's time (or nothing to publish), with the commit as its tooltip.
  const publishedText =
    published?.commit === null
      ? strings.publishNothing
      : published && strings.publishedAt(published.at);
  // The line is read out once, when it appears; a line that comes back, or a change of language, is not read again.
  const announced = notice === 'published' && heardNote.current === published;
  if (notice === 'published') heardNote.current = published;
  /** Discards a document's draft, from a drawer or from the cover, where it can be undone. True when the draft is gone. */
  const discardDraft = async (
    key: string,
    undoable: boolean,
  ): Promise<boolean> => {
    if (workflow?.busy.peek()) return false;
    // A conflicted draft is discarded by the save workflow, which also clears its conflict.
    if (workflow?.conflicts.peek().some((item) => item.key === key)) {
      await workflow.resolve(key, 'drop');
      // The workflow drops the conflict only when the discard succeeds; its Save marks go only then.
      if (workflow.conflicts.peek().some((item) => item.key === key))
        return false;
      shell.draftDiscarded(key);
      return true;
    }
    // Writes made for the open document before this discard, such as an upload in flight, are dropped.
    session.discarded?.(key);
    const dropped = drafts?.discard(key);
    // A new document goes with its draft, and so does its page.
    if (dropped?.base.revision === null)
      shell.documentGone(key, pagePathOfKey(permalinkMap, key));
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
  /** The undo a drawer asked about: it cannot be undone either, so an Undo still offered for an earlier discard ends once this
   *  one is done. True when the saved changes are undone. */
  const undoAsked = async (
    scope: readonly string[] | 'all',
    accepted: () => void,
  ): Promise<boolean> => {
    const earlier = undo?.offered.peek();
    const done = (await workflow?.undo(scope, accepted)) ?? false;
    if (done && earlier !== undefined) undo?.forget(earlier.documentKey);
    return done;
  };
  const neverSaved = (key: string): boolean =>
    drafts?.entry(key)?.peek().baseRevision === null;
  /** The name of a document that was never saved: both forms that create one refuse its id. */
  const unsavedName = (key: string): string | undefined =>
    neverSaved(key) ? (session.typedName(key).peek() ?? key) : undefined;
  /** Whether a copy of a document is a file of the same kind in the same folder: its file is the one a new document of its
   *  id gets, so its relative paths hold in the copy. A page never saved has no file yet, and gets such a one. */
  const copiable = (key: string): boolean => {
    if (neverSaved(key)) return true;
    const file = names?.itemOf(key)?.file;
    const entry = schemaEntries?.get(collectionOfKey(key) ?? '');
    return file !== undefined && file === newFileOf(entry, key);
  };
  /** The kind of the page in view, when New page offers it and its document can be copied. None while a line stands in the
   *  place of a new page, since the page behind it is not the one in view. */
  const copied =
    pageKey === undefined || newPage.cover !== undefined || !copiable(pageKey)
      ? undefined
      : newPage.kinds.find(
          (kind) => kind.collection === collectionOfKey(pageKey),
        );
  /** The small form of New page, and of a copy of the document `from`. */
  const newPageForm = (
    tree: NonNullable<typeof contentTree>,
    close: () => void,
    from?: {
      readonly key: string;
      readonly name: string;
      readonly kind: PageKind;
    },
  ) => (
    <NewPageForm
      strings={strings}
      // A copy is of its source's kind and type, so neither is asked.
      kinds={from === undefined ? newPage.kinds : [{ ...from.kind, types: [] }]}
      heading={from === undefined ? undefined : strings.copyOf(from.name)}
      folder={
        from === undefined
          ? undefined
          : folderOfId(from.key.slice(from.kind.collection.length + 1))
      }
      base={base?.value}
      isTaken={(address) =>
        isKnownAddress(address, {
          fixed: fixedList ?? [],
          seen: view.history?.seen ?? [],
          base: base?.value,
        })
      }
      listCollection={tree.listCollection}
      openCount={() => session.openCount()}
      unsavedName={unsavedName}
      onCancel={close}
      onCreate={({ key, title, type, path }) => {
        close();
        // A new document waits for the draft restoration, as in All site content.
        if (!canOpen()) return;
        invalidateSearch();
        openedFrom.current = undefined;
        newPage.start(key, path);
        void session.create(key, title, type, from?.key);
      }}
    />
  );
  const pageActions = (tree: NonNullable<typeof contentTree>) => {
    const add = {
      id: 'new',
      label: strings.newPage,
      panel: (close: () => void) => newPageForm(tree, close),
    };
    if (pageKey === undefined || copied === undefined) return [add];
    const name = nameOf?.(pageKey) ?? pageKey;
    const from = { key: pageKey, name, kind: copied };
    return [
      add,
      {
        id: 'duplicate',
        icon: '⧉',
        label: strings.duplicatePage(name),
        panel: (close: () => void) => newPageForm(tree, close, from),
      },
    ];
  };
  /** Opens a place a list of the panel names, as a click in the preview does: the newest click wins, and the form is
   *  revealed. A place with no path is a document that names another no more in its draft: it opens at its top. */
  const openPlace = (target: ClickTarget): void => {
    const seq = ++clickSeq.current;
    mayMove(
      'elsewhere',
      target.document,
      target.path.length === 0
        ? openAtTop(target.document, seq)
        : openAndReveal(target, seq, 'form', () => []),
    );
  };
  /** A row of the page's list opens its document. */
  const openRow = async (key: string): Promise<void> => {
    if (!canOpen()) return;
    invalidateSearch();
    openedFrom.current = key;
    shell.noteOpened(key);
    await session.open(key);
  };
  /** Says that the open just started may take the preview to its document's page, once the server names it. */
  const mayMove = (
    how: OpenedFrom,
    key: string,
    opening: Promise<unknown>,
  ): void => {
    if (!canOpen()) return;
    const at = session.openCount();
    const move = mayLeave(how, key) ? shell.expectPage() : undefined;
    moving.current = {
      at,
      how,
      page: sitePath,
      navigations: shell.navigations(),
      move,
    };
    // An open that failed, or that another one overtook, asks for no page.
    void opening.then(() => {
      if (session.current.peek()?.opened !== at) move?.stay();
    });
  };
  /** Whether opening a document is likely to leave the page: it does not show it, or it was opened from All site content
   *  and the site declares another page as its own. */
  const mayLeave = (how: OpenedFrom, key: string): boolean => {
    if (
      sitePath === undefined ||
      drafts?.entry(key)?.value.baseRevision === null
    )
      return false;
    const declared = ownPagePathOf(key, namedPages, permalinkMap);
    if (declared !== undefined)
      if (samePage(declared, sitePath)) return false;
      else if (how === 'content') return true;
    return !pageShows(key, shell.evidence.peek(), view.pageReads);
  };
  return (
    <main data-panel={panelHidden ? 'hidden' : undefined}>
      <div
        id="editor-pane"
        className="editor-pane"
        onFocusIn={(event) => {
          focusInDocument.current =
            event.target instanceof Element &&
            event.target.closest('section.form, .panel-back') !== null;
        }}
      >
        <div className="pane-scroll" ref={paneScroll}>
          <header
            class={formOpen ? 'editor-header is-document' : 'editor-header'}
          >
            <h1>
              <span class="product-mark" aria-hidden="true" />
              <span data-testid="site-name" title={siteName.value}>
                {siteName}
              </span>
            </h1>
            {formOpen && backButton('panel-back')}
          </header>
          {/* A conflict needs the room, so it sits at the top of the scroll area and not in the bar. */}
          {workflow?.conflicts.value.map((conflict) => (
            <div class="conflict" key={conflict.key} ref={revealConflict}>
              {/* Drawn again when the fields it asks about change, so that the alert is read again. */}
              <p
                role="alert"
                key={conflict.fields?.map(({ path }) => pathKeyOf(path)).join()}
              >
                {conflict.fields
                  ? strings.conflictFields(
                      nameOf?.(conflict.key) ?? workflow.nameOf(conflict.key),
                    )
                  : `${nameOf?.(conflict.key) ?? workflow.nameOf(conflict.key)}: ${strings.draftChanged}`}
              </p>
              {conflict.fields && (
                <ul>
                  {conflict.fields.map(({ path, crumbs, other }) => {
                    const line =
                      other && strings.otherVersion(other(strings, names));
                    return (
                      <li key={pathKeyOf(path)}>
                        <button
                          type="button"
                          class="btn-text"
                          onClick={() => {
                            invalidateSearch();
                            mayMove(
                              'elsewhere',
                              conflict.key,
                              openAndReveal(
                                { document: conflict.key, path },
                                clickSeq.current,
                                'form',
                                () => [],
                              ),
                            );
                          }}
                        >
                          {strings.fieldPathLabel(
                            crumbs.map((step) =>
                              typeof step === 'number'
                                ? strings.breadcrumbItem(step + 1)
                                : step,
                            ),
                          )}
                        </button>
                        {line !== undefined && <p title={line}>{line}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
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
                {conflict.fields ? strings.useTheirs : strings.discardMine}
              </button>
            </div>
          ))}
          {persistence !== undefined && persistence.value !== 'kept' && (
            <p role="alert">{strings.draftsNotKept}</p>
          )}
          {!signedOut && (restoration?.errors.value.length ?? 0) > 0 && (
            <section>
              {restoration?.errors.value.map((message, index) => (
                <p role="alert" key={`${index}:${message.text}`}>
                  {message.field}: {message.text}
                </p>
              ))}
              <button
                type="button"
                disabled={restoration?.pending.value}
                onClick={() => void restoration?.restore()}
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
            named={view.pageNamed}
            elsewhere={elsewhere}
            sharedCollections={sharedCollections}
            collectionLabelOf={collectionLabelOf}
            onCollection={
              contentTree === undefined ? undefined : openCollection
            }
            picker={
              <PagePicker
                name={pageName}
                path={sitePath}
                pages={fixedPages?.value ?? []}
                origin={originOf(view.frameSrc)}
                liveOrigin={liveOrigin?.value}
                disabled={view.frameText !== undefined}
                strings={strings}
                actions={
                  contentTree === undefined || newPage.kinds.length === 0
                    ? undefined
                    : pageActions(contentTree)
                }
                onChoose={(path, typed) => {
                  // A chosen page shows that page's list.
                  setTab('page');
                  shell.openPage(
                    typed
                      ? underBase(base?.value, path)
                      : withBase(base?.value, path),
                  );
                }}
              />
            }
            noPage={view.noPage === true}
            renderFailure={view.renderFailure}
            rendered={view.renderedPath !== undefined || view.lastValid}
            onHomePage={() => shell.openPage(withBase(base?.value, '/'))}
            strings={strings}
            nameOf={nameOf}
            hiddenOf={hiddenOf}
            content={
              contentTree === undefined
                ? undefined
                : {
                    ...contentTree,
                    openKey: session.current.value?.key,
                    hiddenOf,
                    errored: view.draftErrors.map((error) => error.key),
                    // A document opened from the tree is pinned: a page move does not close it.
                    onOpen: (key) => {
                      if (
                        restoration === undefined ||
                        restoration.ready.value
                      ) {
                        invalidateSearch();
                        openedFrom.current = key;
                        mayMove(
                          'content',
                          key,
                          session.open(key, { pinned: true }),
                        );
                      }
                    },
                    openCount: () => session.openCount(),
                    unsavedName,
                    reveal,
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
                    signedOut,
                  }
            }
            onOpen={(key) => void openRow(key)}
            tab={listTab}
            onTab={setTab}
            hidden={formOpen}
          />
          {!formOpen && session.failure.value !== undefined && (
            <p role="alert" data-open-failure>
              {failureSentenceOf(
                session.failure.value,
                (text) => strings.documentFailed(text),
                strings,
              )}
            </p>
          )}
          {formOpen && (
            <AlsoContext.Provider value={alsoLine}>
              <DocumentForm
                session={session}
                onRemove={
                  workflow === undefined
                    ? undefined
                    : (key) => void workflow.remove(key)
                }
                onOpenPlace={openPlace}
                hint={newPage.hint ? strings.newPageMenuHint : undefined}
                noPage={
                  newPage.cover === undefined &&
                  found?.state === 'none' &&
                  // Not beside the chip that says other pages use it.
                  !openShared &&
                  !isLocated(openKey ?? '', shell.evidence.value)
                }
                errors={view.draftErrors}
                saving={workflow?.saveState.value === 'running'}
                save={
                  workflow && {
                    canSave: workflow.canSave,
                    save: () => void workflow.save(),
                  }
                }
                hasPage={namedPage !== undefined}
                back={backButton('bar-back')}
                onSeePage={seeItsPage}
                shared={openShared}
                goToPage={(text) => {
                  const address = pageAddressOf(text, {
                    origin: originOf(view.frameSrc),
                    liveOrigin: liveOrigin?.value,
                    base: base?.value,
                    shown: sitePath,
                  });
                  // No button while the preview cannot be asked for a page, as the page picker.
                  return address === undefined || view.frameText !== undefined
                    ? undefined
                    : () => shell.openPage(address);
                }}
                images={shell.imageState.value}
                // What the page on screen lacks says nothing while another one is opening.
                shown={
                  view.opening && shell.shown.value !== undefined
                    ? withoutNegativeClaims(shell.shown.value)
                    : shell.shown.value
                }
                onScrollTo={shell.scrollTo}
                onHighlight={shell.highlight}
                preview={preview}
                previewClick={shell.click}
                onMoved={shell.moved}
                onAdded={shell.added}
                previewOrigin={originOf(view.frameSrc)}
                services={services}
                strings={strings}
                otherTab={otherTab}
                nameOf={nameOf}
                nameFrom={names?.nameFrom}
              />
            </AlsoContext.Provider>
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
              onOpen={(key) => {
                mayMove('elsewhere', key, openRow(key));
              }}
              onDiscard={discardAsked}
              onUndo={undoAsked}
            />
            {(failedPage !== undefined ||
              workflow.messages.value.length > 0) && (
              <div class="bar-messages">
                {failedPage !== undefined && (
                  <p class="render-warning" role="status">
                    {strings.renderWarning(failedPage)}
                  </p>
                )}
                <SaveMessages
                  messages={workflow.messages.value}
                  refuses={workflow.refuses}
                  nameOf={(key) => nameOf?.(key) ?? workflow.nameOf(key)}
                  strings={strings}
                  onOpen={(key, path = []) =>
                    openPlace({ document: key, path: [...path] })
                  }
                  onDiscard={async (key) => {
                    const gone = await discardAsked([key]);
                    // The list's buttons go with the document: the focus goes to one that stays.
                    if (gone) saveButton.current?.focus();
                    return gone;
                  }}
                  busy={workflow.busy.value}
                />
              </div>
            )}
            {/* With a sign-in it is there, empty, before its line, so a screen reader hears the line appear, once. */}
            {(userName !== undefined || signedOut) && (
              <div role="status" class="signed-out">
                {signedOut && (
                  <p>
                    {strings.signedOut}
                    {draftsKept && ` ${strings.signedOutKept}`}{' '}
                    {/* With drafts that are not kept, this page stays open and the sign-in is made beside it. */}
                    <a
                      href="/sign-in"
                      target={draftsKept ? undefined : '_blank'}
                      rel={draftsKept ? undefined : 'noopener'}
                      onClick={(event) => {
                        keepDrafts?.();
                        // The line may have promised too early: this page stays when the last write fails.
                        if (!isKept(persistence))
                          event.currentTarget.target = '_blank';
                      }}
                    >
                      {strings.signIn}
                    </a>
                  </p>
                )}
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
                  aria-live={announced ? 'off' : 'polite'}
                  className={
                    notice === 'feedback' || notice === 'published'
                      ? 'action-line'
                      : 'action-line visually-hidden'
                  }
                  title={
                    notice === 'published' && published?.commit
                      ? strings.publishDone(published.commit.slice(0, 7))
                      : undefined
                  }
                >
                  {notice === 'published' ? publishedText : lines[actions.line]}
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
        preview={preview}
        address={
          shownPath === undefined
            ? undefined
            : {
                path: newPage.address,
                parts: trailOf(
                  shownPath,
                  knownPagesOf(
                    fixedList ?? [],
                    view.history?.seen ?? [],
                    base?.value,
                  ),
                  strings.homeName,
                ),
                // As a page chosen in the picker: the panel shows that page's list.
                onPage: (page) => {
                  setTab('page');
                  shell.followPage(withBase(base?.value, page));
                },
              }
        }
        firstBuild={view.firstBuild}
        quietMissing={quietMissing}
        newPageLine={
          newPage.cover === undefined
            ? undefined
            : newPage.cover.kind === 'fill'
              ? strings.newPageFillIn(newPage.cover.fields)
              : // A hidden page does not show after a publish either: the cover says what it says of any hidden one.
                session.hidden.value
                ? strings.pageHidden
                : strings.newPageAfterPublish
        }
        // The page on screen is its own document's, which the site hides while it still renders the page: the frame marks it.
        hiddenPage={pageKey !== undefined && hiddenOf?.(pageKey) === true}
        note={note}
        question={
          question === undefined
            ? undefined
            : { ...question, close: () => setQuestion(undefined) }
        }
        openDocument={{
          offersDiscard: coverOffersDiscard,
          showAgain,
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
        noPageLine={
          view.noPage === true && newPage.cover === undefined
            ? strings.noPageAt
            : undefined
        }
        saveWaitLine={
          workflow?.saveState.value !== 'running'
            ? undefined
            : workflow.waitsForPreview.value
              ? strings.saveWaitsForPreview
              : ''
        }
        product={
          version === undefined ? undefined : strings.productVersion(version)
        }
        theme={
          theme === undefined
            ? undefined
            : {
                ...theme,
                darkLabel: strings.darkMode,
                lightLabel: strings.lightMode,
              }
        }
        {...(language === undefined
          ? {}
          : { language: { ...language, label: strings.languageLabel } })}
        account={
          userName === undefined || onSignOut === undefined
            ? undefined
            : {
                name: userName,
                signOutLabel: strings.signOut,
                signOut: onSignOut,
              }
        }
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

/** Scrolls a conflict's notice into view. Used as a ref, it runs when the notice is drawn, not on each render, and it does
 *  not move the focus. */
function revealConflict(notice: HTMLElement | null): void {
  notice?.scrollIntoView({ block: 'nearest' });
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

/** The origin of the frame's URL, which is the preview's. Undefined before the URL is known, or when it is not a URL. */
function originOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}
