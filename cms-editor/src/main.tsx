// The browser entry: builds the shell on the page's own window and mounts the App into #app. The server writes the site name
// into data-site (cms-server/src/editor/dist.ts). The editor's language is resolved and loaded before the first render.
// Excluded from mutation testing: the browser tests drive it.
import { computed, signal } from '@preact/signals';
import { collectionOfKey, pagePathOfKey } from 'cms-contract';
import { render } from 'preact';
import {
  askPageAddress,
  getCollection,
  getDocumentPage,
  getPageKinds,
  getPublicImages,
  getSchema,
  getSourceImages,
  type PublicUploadTarget,
} from './api/api.ts';
import { readClickToEdit, writeClickToEdit } from './model/click-to-edit.ts';
import { createDiscardUndo } from './model/discard-undo.ts';
import { createDocumentNames } from './model/document-names.ts';
import { createDocumentSession } from './model/document-session.ts';
import { createDraftStore } from './model/draft-store.ts';
import { failedReadsOf } from './model/failed-pages.ts';
import { dataOf, isMarkdown } from './model/field-values.ts';
import { createHiddenTags } from './model/hidden-tag.ts';
import {
  createLocaleSwitch,
  loadLocale,
  readStoredLocale,
  resolveLocale,
} from './model/locale.ts';
import { missingFields } from './model/missing.ts';
import { createOtherTabEdits } from './model/other-tab-edits.ts';
import { readPanelHidden, writePanelHidden } from './model/panel-visibility.ts';
import { readPanelWidth, writePanelWidth } from './model/panel-width.ts';
import { getPath } from './model/paths.ts';
import {
  browserStorage,
  createDraftPersister,
  persistDraftOf,
  readStoredDrafts,
} from './model/persist.ts';
import { createPreviewCopies } from './model/preview-copy.ts';
import {
  createPreviewControl,
  readPreviewSettings,
  writePreviewSettings,
} from './model/preview-width.ts';
import { choicesOf } from './model/reference-choices.ts';
import { createDraftRestoration } from './model/restore-drafts.ts';
import { createSaveWorkflow } from './model/save-workflow.ts';
import { createSiteSchema, loadWhenReady } from './model/site-schema.ts';
import { createThemeSwitch } from './model/theme.ts';
import { createShell, scheduleTimeout } from './shell/shell.ts';
import type { Locale } from './strings/locales.ts';
import { App } from './ui/app.tsx';
import { commitFocusedBox } from './ui/blur-commit.ts';

const root = document.getElementById('app');
if (root) {
  const drafts = createDraftStore();
  const site = root.dataset.site ?? '';
  const storage = browserStorage();
  const theme = createThemeSwitch({
    storage,
    system: window.matchMedia('(prefers-color-scheme: dark)'),
    root: document.documentElement,
  });
  const persister = createDraftPersister(site, { storage });
  // Another tab's write to a draft this tab holds dirty flags that document's form. The page has no teardown, so the
  // listener stays for the life of the page, as the persister's own listeners do.
  const otherTab = createOtherTabEdits({
    site,
    target: window,
    dirtyKeys: drafts.dirtyKeysChanged(),
  });
  const stored = readStoredDrafts(site, storage);
  // Loaded before the first render, so the editor never shows English first and then the chosen language. A language that
  // does not load leaves the editor in English, with the error logged once.
  const initial = await loadLocale(
    resolveLocale(readStoredLocale(storage), navigator.languages),
  );
  const setLang = (locale: string) => {
    document.documentElement.lang = locale;
  };
  setLang(initial.locale);
  const languages = createLocaleSwitch({
    initial,
    storage,
    setLang,
    relabel: () => {
      // The open form's tree holds the body's label in the language it was built in.
      session.rebuildTree?.();
      shell.relabel();
    },
    failed: () => shell.report('error', (texts) => texts.languageLoadFailed),
  });
  // Every text is read through this when it is made, so a change of language applies to the next one.
  const strings = () => languages.current.peek().strings;
  const shell = createShell({
    fetchImpl: window.fetch.bind(window),
    strings,
    frameWindow: () =>
      (document.getElementById('preview') as HTMLIFrameElement | null)
        ?.contentWindow ?? undefined,
    win: window,
    schedule: scheduleTimeout,
    drafts,
    copies: createPreviewCopies({
      treeOf: (key, value) => session.treeOf(key, value),
      savedOf: (key) => drafts.savedAt(key, []),
      firstOf: async (collection) =>
        choicesOf(collection, await names.known(collection))[0]?.id,
    }),
    pageChanged: (asked) => {
      // The form may close: a number typed and not yet written goes to the draft first.
      if (!asked) commitFocusedBox();
      session.pageMoved(asked);
    },
    clickToField: readClickToEdit(storage),
    saveClickToField: (on) => writeClickToEdit(storage, on),
    changesetCounted: (size, overwritten) =>
      workflow.changesetCounted(size, overwritten),
    base: () => schema.base.value,
  });
  const persistDraft = (key: string) => persistDraftOf(drafts, persister, key);
  const restoration = createDraftRestoration({
    fetchImpl: window.fetch.bind(window),
    store: drafts,
    drafts: stored,
    strings,
    remove: (key) => persister.remove(key),
    changed: () => {
      shell.draftsChanged();
      workflow.changed();
    },
    conflict: (key, revision, value) => {
      session.flagRestored?.(key);
      workflow.addConflict({ key, revision, value });
    },
  });
  // The page is built and shown: the frame has its text and the shell has no origin-only message.
  const bundleReady = computed(
    () =>
      shell.view.value.frameText === undefined && !shell.view.value.originOnly,
  );
  const workflow = createSaveWorkflow({
    fetchImpl: window.fetch.bind(window),
    store: drafts,
    strings,
    restored: restoration.ready,
    renderFailed: shell.renderFailed,
    failedReads: () => failedReadsOf(shell.failedPages.peek()),
    requiredEmpty: async (key, value) => {
      const checked = await session.treeOf(key, value);
      if (checked === undefined) return undefined;
      if (checked.unreadable) return [];
      const markdown = isMarkdown(checked.format);
      return missingFields(
        checked.tree,
        dataOf(markdown, value),
        getPath(value, ['body']),
        markdown ? ['data'] : [],
      );
    },
    onInvalid: (errors) => shell.saveRefused(errors),
    onAccepted: (documents) => shell.saveAccepted(documents),
    onRebuildAsked: () => shell.buildAsked(),
    previewStatus: () => shell.previewStatus(),
    ready: bundleReady,
    persist: persistDraft,
    refresh: () => shell.refreshOverlay(),
    resolved: (key) => session.resolved?.(key),
    treeOf: (key, value) => session.treeOf(key, value),
    joined: (key, revision, saved) => {
      session.joined?.(key, revision, saved);
      shell.draftsChanged();
    },
    discarded: (key) => session.discarded?.(key),
    nameOf: (key) => names.nameOf(key),
    contextOf: (key) => schema.contextOf(key),
    readNames: (keys) =>
      Promise.all(
        keys.map((key) => {
          const collection = collectionOfKey(key);
          return collection === undefined ? [] : names.known(collection);
        }),
      ),
    reverted: (key) => {
      session.discarded?.(key);
      restoration.discard(key);
      session.resolved?.(key);
      shell.draftsChanged();
      shell.draftDiscarded(key);
    },
    removed: (key) => {
      undo.forget(key);
      session.removed(key);
      shell.documentGone(key, pagePathOfKey(schema.permalinks.value, key));
    },
  });
  const session = createDocumentSession({
    fetchImpl: window.fetch.bind(window),
    bodyLabel: () => strings().bodyLabel,
    contextOf: (key) => schema.contextOf(key),
    store: drafts,
    changed: () => {
      shell.draftsChanged();
      workflow.changed();
    },
    persistDraft,
    removing: workflow.removing,
    edited: (key) => {
      shell.documentEdited(key);
      void workflow.edited(key);
    },
    restoredChanged: (key, revision, value) =>
      workflow.addConflict({ key, revision, value }),
  });
  // A discard can be undone for a few seconds: the draft goes back to the store, to storage and to the preview.
  const undo = createDiscardUndo({
    store: drafts,
    reinstated: (key) => session.reinstated?.(key),
  });
  const services = {
    uploadImage: (file: Blob, forPublic?: PublicUploadTarget) =>
      shell.uploadImage(file, forPublic),
    listPublicImages: (current?: string) =>
      getPublicImages(window.fetch.bind(window), current),
    sourceImages: {
      list: (key: string, current: string) =>
        getSourceImages(
          window.fetch.bind(window),
          key,
          current,
          drafts.entry(key)?.peek().file,
        ),
      use: shell.registerImage,
    },
    listCollection: (collection: string) =>
      getCollection(window.fetch.bind(window), collection),
  };
  // The schema is read when the editor starts: the All site content tree and the page's name share its permalinks. A failed read is
  // read again when the tree asks, and when the page is built, since the first read can answer while the site is building.
  const schema = createSiteSchema(() => getSchema(window.fetch.bind(window)));
  // The tree and the names of the documents read each collection through one place, so a list is asked once and its names are kept.
  const names = createDocumentNames(services.listCollection, schema.contextOf);
  // A row's "Hidden" tag: a document with an unsaved draft is read from the draft, the others from the names.
  const hiddenTag = createHiddenTags({
    itemOf: names.itemOf,
    entries: schema.entries,
    drafts,
  });
  const hiddenOf = (key: string): boolean => hiddenTag(key).value;
  const contentTree = {
    readSchema: schema.load,
    listCollection: names.list,
    reloadCollection: names.reload,
  };
  const siteName = signal(site);
  const panelHidden = readPanelHidden(storage);
  const panelWidth = readPanelWidth(storage);
  const preview = createPreviewControl(
    readPreviewSettings(storage),
    (settings) => writePreviewSettings(storage, settings),
  );
  const documentPage = (key: string) =>
    getDocumentPage(window.fetch.bind(window), key);
  const newPages = {
    kinds: () => getPageKinds(window.fetch.bind(window)),
    address: (key: string, value: unknown) =>
      askPageAddress(
        window.fetch.bind(window),
        key,
        value,
        drafts.entry(key)?.peek().file,
      ),
  };
  const choose = (locale: Locale) => void languages.choose(locale);
  /** Reads the language, so a change of it renders the App once with the new texts. */
  function Root() {
    const { locale, strings: texts } = languages.current.value;
    return (
      <App
        shell={shell}
        workflow={workflow}
        restoration={restoration}
        persistence={persister.status}
        drafts={drafts}
        otherTab={otherTab}
        session={session}
        documentPage={documentPage}
        newPages={newPages}
        services={services}
        contentTree={contentTree}
        hiddenOf={hiddenOf}
        permalinks={schema.permalinks}
        fixedPages={schema.fixedPages}
        pageDocuments={schema.pageDocuments}
        entries={schema.entries}
        base={schema.base}
        liveOrigin={schema.liveOrigin}
        names={names}
        undo={undo}
        strings={texts}
        language={{ current: locale, choose }}
        siteName={siteName}
        version={__PRODUCT_VERSION__}
        theme={theme}
        panelHidden={panelHidden}
        onPanelHidden={(hidden) => writePanelHidden(storage, hidden)}
        panelWidth={panelWidth}
        onPanelWidth={(width) => writePanelWidth(storage, width)}
        preview={preview}
      />
    );
  }
  render(<Root />, root);
  shell.start();
  void restoration.restore();
  void workflow.refreshChanges();
  void schema.load();
  loadWhenReady(schema, bundleReady);
}
