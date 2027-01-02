// The editor's texts. Every text a view shows is a key of `Strings`, named by what it means. A text with a number, a
// name or a time is a function, and dates and numbers go through Intl (format.ts) with the language's own tag. Each language
// is one object of this type (en.ts, es.ts; locales.ts lists them), and TypeScript refuses one that misses a key. Technical
// text from below the editor (a build's error line) stays as the server wrote it.
import type { Landmark } from 'preview-protocol';

export interface Strings {
  readonly previewTitle: string;
  readonly documentsHeading: string;
  readonly noDocuments: string;
  /** The summary of the collapsed group of documents the page uses only in its metadata, with their count. */
  readonly metadataGroup: (count: number) => string;
  /** The first group of the side panel: the collection entries the page shows, its own first. */
  readonly thisPage: string;
  /** The side panel's group of the data documents the page shows, which other pages use too. */
  readonly sharedGroup: (count: number) => string;
  /** The note under the shared group's heading. */
  readonly sharedAlsoUsed: string;
  /** The line that stands for a collection's entries in the side panel, with their count. */
  readonly collectionLine: (collection: string, count: number) => string;
  /** The title of a collection line's button: it opens All site content with the collection open. */
  readonly openCollection: (collection: string) => string;
  /** The name of each landmark element, as a row's place says it ("Menu · header, footer"). */
  readonly placeNames: Readonly<Record<Landmark, string>>;
  /** The line of the drawer of every document with a draft, on any page, with their count. */
  readonly unsavedGroup: (count: number) => string;
  /** The line of the drawer of every saved change that waits for a publish, with their count. */
  readonly savedGroup: (count: number) => string;
  /** What a drawer's line says when it has nothing to show, or does not know yet. */
  readonly noUnsaved: string;
  readonly nothingToPublish: string;
  readonly lookingForSaved: string;
  readonly savedNotRead: string;
  /** The line under a saved change that replaced a change made elsewhere, when a sync brought that change in. */
  readonly overwrittenLine: string;
  readonly restoringUnsaved: string;
  readonly unsavedNotRestored: string;
  readonly discardAll: string;
  /** The name of a row's Discard link, which carries the document's name. */
  readonly discardNamed: (name: string) => string;
  /** The questions before a discard: for one document, by its name, and for all, by their count. */
  readonly askDiscardOne: (name: string) => string;
  readonly askDiscardAll: (count: number) => string;
  /** The row action that undoes a saved change, with the document's name, and the line's action for all of them. */
  readonly undoNamed: (name: string) => string;
  readonly undoAll: string;
  /** The questions before an undo, each with its red button: by kind for one document, and by count for all of them. */
  readonly askUndoChanged: (name: string) => string;
  readonly askUndoNew: (name: string) => string;
  readonly askUndoDeleted: (name: string) => string;
  readonly askUndoAll: (count: number) => string;
  /** The sentence added to an undo question when its documents also have unsaved changes, which go too: one document, or more. */
  readonly undoUnsavedLostOne: string;
  readonly undoUnsavedLostMany: string;
  readonly undoneLine: string;
  /** Publish with the number of saved documents: "Publish (3)". */
  readonly publishWithCount: (count: number) => string;
  /** The chip under the name of a document the page's list puts under "Shared across the site". */
  readonly sharedChip: string;
  /** The list view's second tab, and the name of its tree: every collection, folder and document, collapsed at first. */
  readonly contentHeading: string;
  /** The name of the list view's two tabs, as one group. */
  readonly tabsLabel: string;
  /** The button at the top of the document view that closes it and shows the list again, with the name of the tab it came from. */
  readonly backToList: (tab: string) => string;
  readonly contentSearchLabel: string;
  readonly contentLoading: string;
  readonly contentSearching: string;
  readonly contentEmpty: string;
  readonly contentSchemaFailed: string;
  readonly contentLoadFailed: (collection: string) => string;
  /** The live line under the search, for one or more matches. A search with none has its own line. */
  readonly contentMatches: (count: number) => string;
  readonly contentNoMatches: (query: string) => string;
  /** The content tree's button that opens the form for a new document, and the form's fields and actions. */
  readonly newDocument: string;
  readonly newDocumentCollection: string;
  readonly newDocumentTitle: string;
  /** The id a typed title gives the new document. */
  readonly newDocumentId: (id: string) => string;
  readonly newDocumentNoId: string;
  /** The reason line of the new document form: the named collections have a fixed set of documents, so none is offered. */
  readonly newDocumentFixed: (collections: string) => string;
  readonly createDocument: string;
  /** The row of the page menu and the heading of its small form. */
  readonly newPage: string;
  /** The row of the page menu that copies the page in view, and the heading of its form. */
  readonly duplicatePage: (name: string) => string;
  readonly copyOf: (name: string) => string;
  readonly newPageKind: string;
  readonly newPageAddress: (address: string) => string;
  readonly changeAddress: string;
  /** Over the form of a new page until its first save. */
  readonly newPageMenuHint: string;
  /** Over the preview of a new page that it cannot draw yet. */
  readonly newPageFillIn: (fields: string) => string;
  /** Over the preview of a new page that it cannot show before a publish. */
  readonly newPageAfterPublish: string;
  /** The form's delete action, its confirmation (which names the document), and the confirmation's button. */
  readonly deleteDocument: (name: string) => string;
  readonly confirmDelete: (name: string) => string;
  /** The question for a document that was never saved: it has no file to remove from the site. */
  readonly confirmDeleteNew: (name: string) => string;
  readonly confirmDeleteAction: string;
  /** Above the places that name the document, in place of Delete: the document cannot be deleted until they are removed. Its name is the argument. */
  readonly deleteInUse: (name: string) => string;
  readonly placesMore: (count: number) => string;
  readonly badgeError: string;
  readonly badgeReadOnly: string;
  readonly badgeHidden: string;
  /** The tag after the name of the page in the preview's address, on a page the site hides that still renders, such as a page built whatever its switch says. */
  readonly hiddenPageTag: string;
  readonly badgeBuildTime: string;
  /** The breadcrumb line above the form: its label, the page's word, and the name of a list item. */
  readonly breadcrumbLabel: string;
  readonly breadcrumbPage: string;
  /** The first tab of the side panel: the documents of the page. */
  readonly byPageTab: string;
  readonly breadcrumbItem: (position: number) => string;
  /** The step of a field whose key is the empty text. */
  readonly breadcrumbEmptyName: string;
  /** The button that stands for the steps folded out of a trail that does not fit; it shows them when pressed. */
  readonly breadcrumbMore: string;
  /** The name of the home page (the path `/`), where a page has a name in the list, the trail and the list's tab. */
  readonly homeName: string;
  readonly savePublishLabel: string;
  readonly save: string;
  /** Save with the number of changed documents: "Save (3)". */
  readonly saveWithCount: (count: number) => string;
  /** The text read out for the amber dot on a changed field, container or document. */
  readonly changedMark: string;
  /** The hover texts of the button on a changed field and on a rearranged list, and of the button it turns into. */
  readonly undoThisChange: string;
  readonly undoListChanges: string;
  readonly redo: string;
  /** The names of those buttons for a screen reader: the field's or list's label is the argument. */
  readonly undoChangeIn: (label: string) => string;
  /** Read out once when a change is undone. */
  readonly changeUndone: string;
  /** The button on the cover of a removed page: it discards the open document's changes, and the live line offers the undo. */
  readonly discardChanges: string;
  readonly discardedLine: string;
  readonly undoDiscard: string;
  /** The red button of an undo question while the answer is waited for. */
  readonly undoing: string;
  readonly publish: string;
  /** The labels of a button in progress and of one that finished. */
  readonly saving: string;
  readonly saved: string;
  readonly publishing: string;
  readonly published: string;
  /** The line under the buttons, read out when it changes. */
  readonly savingLine: string;
  readonly saveWaitsForPreview: string;
  readonly savedLine: string;
  readonly savedUpdatingLine: string;
  readonly publishingLine: string;
  /** The line under the buttons after a publish that made a commit, with the time of its answer (hour and minute, as the sync
   *  shows them). Its tooltip is the commit (publishDone). */
  readonly publishedAt: (iso: string) => string;
  readonly waitingForPreview: string;
  /** The line under a disabled Publish: the one cause that applies. */
  readonly publishNeedsRestore: string;
  /** The line under Save and Publish after a failed restore: `button` is the text of the retry button. */
  readonly publishRetryDrafts: (button: string) => string;
  readonly publishNeedsConflicts: string;
  readonly publishNeedsSave: string;
  readonly keepMine: string;
  readonly discardMine: string;
  /** The choice of the saved side, field by field. */
  readonly useTheirs: string;
  readonly otherVersion: (value: string) => string;
  readonly emptyValue: string;
  readonly changeStates: Readonly<
    Record<'created' | 'modified' | 'deleted', string>
  >;
  readonly draftsNotKept: string;
  readonly missingDrafts: string;
  readonly copyDraft: string;
  readonly discardDraft: string;
  readonly retryDrafts: string;
  /** Shown in the frame's place before the node has answered at all. */
  readonly frameWaiting: string;
  readonly nodeStopped: string;
  readonly nodeStarting: string;
  readonly nodeRestarting: string;
  /** The pill over the page's shape while the site opens. */
  readonly openingSite: string;
  /** The pill once the opening has taken 20 s. */
  readonly slowStart: string;
  /** The pill while the site has no build yet: its first build can take minutes. */
  readonly firstBuildStart: string;
  readonly nodeFailed: (line: string) => string;
  /** The message: the frame loaded and the node is ready, but no `preview:ready` came. */
  readonly previewUnanswered: string;
  readonly reloadPreview: string;
  /** The text of a render with no answer from the preview node. */
  readonly previewNotAnswering: string;
  /** The preview toolbar's Edit or Browse choice: the group's name, and the two options. Edit opens a field on a click in the page; Browse lets the page work as a site. */
  readonly previewClicks: string;
  readonly previewEdit: string;
  readonly previewBrowse: string;
  /** The preview toolbar: the width select and its three choices, and the Fit toggle with its hint. */
  readonly previewWidth: string;
  readonly previewWidthDesktop: string;
  readonly previewWidthTablet: string;
  readonly previewWidthMobile: string;
  readonly previewFit: string;
  readonly previewFitHint: string;
  /** Shown alone on any origin but origins.cms (the note): the address to open, as a link. */
  readonly notCmsOrigin: (link: string) => string;
  /** The same note without a link, when the server gave no usable address to open. */
  readonly notCmsOriginNoLink: string;
  /** The page speaks a later protocol than the editor. */
  readonly previewMismatch: string;
  /** The page speaks an earlier protocol than the editor, or none. */
  readonly previewOutdated: string;
  /** The status bar's part while a render showed a placeholder for an empty or unresolved image. */
  readonly imagePlaceholder: string;
  /** The status bar's part while a render showed a Markdown body without the site's plugins and highlighting. */
  readonly markdownPlugins: string;
  readonly renderFailed: (path: string, text: string) => string;
  readonly renderTimeout: string;
  readonly renderWorkerFailed: (line: string) => string;
  readonly pageNotRendered: string;
  readonly renderWarning: (path: string) => string;
  readonly requestFailed: string;
  readonly requestAnswerFailed: (text: string) => string;
  /** The answers to a save, a delete and a publish (api/messages.ts). Text the server wrote (a failure's message, a validation
   *  issue's message) is passed in and stays as the server wrote it. A list of documents is an array, joined by the member. */
  readonly publicImageMissingWarning: string;
  /** The warning of a code this editor has no text for. */
  readonly warningFallback: (code: string) => string;
  readonly mediaCollisionIssue: string;
  /** A reference names a document that is not there. */
  readonly referenceMissingIssue: (document: string) => string;
  readonly stagedImageMissingIssue: string;
  readonly saveRenderRefused: string;
  readonly saveRequiredEmpty: string;
  readonly saveRequiredUnchecked: string;
  /** A delete refused because the document changed elsewhere. */
  readonly deleteChanged: string;
  /** A second conflict of one Save, with nothing left to choose. */
  readonly saveChangedAgain: string;
  /** Changes saved elsewhere were joined into unsaved changes with nothing to choose. */
  readonly joinedElsewhere: string;
  /** Heads the fields that the unsaved changes and a change saved elsewhere both touched. */
  readonly conflictFields: (name: string) => string;
  /** The note on a saved document of a fixed collection, which says why the form has no Delete. */
  readonly fixedDocumentNote: string;
  /** The server's `fixed-collection` refusal: the document sits in a collection whose set of documents is fixed. */
  readonly saveFixedCollection: (key: string) => string;
  /** A document id that is taken: the content tree's refusal of a new document, and the server's `exists`. */
  readonly documentExists: (key: string) => string;
  readonly documentDeleted: (key: string) => string;
  /** The refusal of a document other documents refer to: they change first (by a developer, or by removing the references). */
  readonly referencedByDeveloper: (
    document: string,
    referrers: readonly string[],
  ) => string;
  readonly referencedBySave: (
    document: string,
    referrers: readonly string[],
  ) => string;
  readonly referencedByPublish: (
    document: string,
    referrers: readonly string[],
  ) => string;
  readonly referencedByDelete: (
    document: string,
    referrers: readonly string[],
  ) => string;
  /** A failed save with no code: no answer, an answer that is not the contract's, and another answer. */
  readonly saveNetworkFailed: string;
  readonly saveShapeFailed: string;
  readonly saveHttpFailed: (status: number, text: string) => string;
  readonly saveInvalid: string;
  readonly saveFailed: string;
  readonly saveCommitted: string;
  readonly saveNotDone: string;
  readonly saveNoBundle: string;
  readonly saveDuringPublish: string;
  /** The messages of an undo that did not happen: the list is read again on a stale one; a publish, a document other documents
   *  use, and a shared file that cannot be read each have their own text. */
  readonly undoNotDone: string;
  readonly undoStale: string;
  readonly undoDuringPublish: string;
  readonly undoUnreadable: (key: string) => string;
  readonly referencedByUndo: (
    document: string,
    referrers: readonly string[],
  ) => string;
  /** A referrer that the undo would put back needs a deleted document, which the same undo leaves deleted. */
  readonly referencedByDeletedUndo: (post: string, author: string) => string;
  readonly undoUnconfirmed: string;
  /** A failed publish with no code, as for a save. */
  readonly publishNetworkFailed: string;
  readonly publishShapeFailed: string;
  readonly publishHttpFailed: (status: number, text: string) => string;
  /** The answers of a publish that went through: the commit (or nothing to publish), then the warnings. */
  readonly publishNothing: string;
  readonly publishDone: (commit: string) => string;
  readonly publishOverwrote: (key: string, commit: string) => string;
  readonly publishRenamed: (key: string, from: string, to: string) => string;
  readonly publishBuildCheckSkipped: string;
  readonly publishInvalid: string;
  /** The failed build of a publish: this sentence, then the first error the build found, on its own lines. */
  readonly publishBuildFailed: string;
  /** The same refusal when the publish held new or deleted documents: this sentence, then their names. */
  readonly publishCheckNewOrDeleted: string;
  /** What follows the first names of that sentence when there are more. */
  readonly publishMoreNames: (count: number) => string;
  /** The line under that sentence: the first error the build found. */
  readonly publishSiteSays: (error: string) => string;
  /** A publish whose changes did not reach the repository: a refusal, or a connection lost while they were sent. */
  readonly publishPushFailed: string;
  /** A publish whose changes the repository did not take because the site changed meanwhile. */
  readonly publishPushRejected: string;
  /** A publish that could not read the latest version of the site, or could not re-apply the saved changes to it. */
  readonly publishSyncFailed: string;
  /** A publish that failed after it may have pushed its commit, so it does not say the publish did not happen. */
  readonly publishFailedUnexpectedly: string;
  readonly publishBusy: string;
  readonly publishPreviewUpdating: string;
  readonly publishUpstreamChanged: string;
  readonly publishInProgress: string;
  readonly publishRemoteMoved: string;
  readonly publishNoBundle: string;
  /** The build line while a build runs. The bar shows no build line otherwise, except a failed build's (buildFailed). */
  readonly buildStates: Readonly<{ building: string }>;
  readonly buildFailed: (line: string) => string;
  /** The status bar's line that says builds are off: the site turned them off, so the preview does not rebuild after a save. */
  readonly buildsOff: string;
  /** The last sync: the ISO time from the server, and the time zone to show it in (undefined: the browser's). The bar shows its hour and minute (syncedMinutes); the full time, with seconds, is in its tooltip. */
  readonly synced: (iso: string, timeZone?: string) => string;
  /** The last sync in hours and minutes, for the status bar: the same arguments as synced. */
  readonly syncedMinutes: (iso: string, timeZone?: string) => string;
  readonly neverSynced: string;
  readonly syncFailed: (line: string) => string;
  readonly noPageShowsThis: string;
  readonly documentFailed: (text: string) => string;
  readonly draftChanged: string;
  /** The notice on the form of a document that another tab writes while this tab holds it dirty. */
  readonly editedInAnotherTab: string;
  readonly readOnlyCollection: string;
  readonly readOnlyFormat: string;
  /** The note above the form of a file read at build time as a whole (`*`). */
  readonly appliesAfterRebuild: string;
  /** The note above the form of a document with some build-time fields only. */
  readonly appliesAfterRebuildSome: string;
  /** The note of the MDX body, which the preview shows only after a save. */
  readonly bodyPreviewAfterSave: string;
  /** The button that adds the text of an empty body. */
  readonly addBodyText: string;
  /** The note over a body the site's page never shows. */
  readonly bodyNotShown: string;
  /** The Show in preview button of a field row, its answers, and the marks about what the page shows. */
  readonly showInPreview: string;
  /** The link in the heading that takes the preview to the open document's page. */
  readonly seeItsPage: string;
  readonly notShownOnPage: string;
  readonly usedInMetadata: string;
  /** The button of a field whose value is an address of another page of the site: it opens that page in the preview. */
  readonly goToPage: string;
  readonly hiddenOnPage: string;
  readonly notFoundOnPage: string;
  /** The word that ends the tag of a field's outline in the page, when nobody sees the field now. */
  readonly hiddenWord: string;
  /** The note of a field that the page hides at the preview's size, and its link: before a size that shows the field is
   *  known, and after. `size` is the name of the size as the preview's menu has it, without its width. */
  readonly notAtThisSize: string;
  readonly tryAnotherSize: string;
  readonly seeAtSize: (size: string) => string;
  /** The button that opens a help text longer than two lines, and the one that folds it again. */
  readonly showMore: string;
  readonly showLess: string;
  /** Before the other fields a click could have opened, in the line under the one it opened. */
  readonly alsoLabel: string;
  /** The name, in that line, of an address field whose only label is its key. */
  readonly addressName: string;
  /** The note next to a click in the page that leads to no field. */
  readonly nothingToEdit: string;
  readonly calculatedBySite: string;
  /** The same note when the page's fields could not be searched, so the click may well be on one. */
  readonly pageNotSearched: string;
  /** The note of a click on something that several documents hold. */
  readonly severalDocuments: string;
  readonly fieldPathLabel: (labels: readonly string[]) => string;
  /** The note of a field whose value does not fit its kind. */
  readonly valueMismatch: string;
  readonly requiredField: string;
  /** The one line at the top of a form with a required field; it says what the star after a label means. */
  readonly requiredLegend: string;
  readonly invalidJson: (text: string) => string;
  readonly otherFields: string;
  /** The label of a Markdown or MDX document's body, when the site gives it none. */
  readonly bodyLabel: string;
  /** The two choices of a click on a chosen item, and the text under each. */
  readonly editContent: string;
  readonly changesEverywhere: string;
  readonly changeWhichShown: string;
  readonly changesHereOnly: string;
  readonly changeThisList: string;
  readonly listActions: string;
  /** For a list whose length the schema fixes. */
  readonly fixedListActions: string;
  /** Where a set that looks like a list would have a list's buttons, and the text that explains it. */
  readonly fixedOrder: string;
  readonly fixedOrderHint: string;
  /** The blank choice of a nullable enum: it writes null. */
  readonly clearChoice: string;
  /** The first choice of an enum's select while it has none (and its schema has no default): it is not a value. */
  readonly chooseOption: string;
  /** The button that adds an item to a list with no item title: the list's label is the argument. */
  readonly addListItem: (label: string) => string;
  /** The button that adds an item with a schema title: the title, in sentence case, is the argument. */
  readonly addTitledItem: (title: string) => string;
  readonly removeItem: string;
  readonly moveUp: string;
  readonly moveDown: string;
  /** The names of a row's buttons, for a screen reader: the row's number (the first row is 1) is the argument. */
  readonly moveUpItem: (position: number) => string;
  readonly moveDownItem: (position: number) => string;
  readonly removeItemAt: (position: number) => string;
  /** The button that adds a block of one union branch: the block's type is the argument. */
  readonly addBlock: (type: string) => string;
  /** The legend of a block, which names its type. */
  readonly blockType: (type: string) => string;
  /** The title of a list row that holds no text to name it: the row's number (the first row is 1) is the argument. */
  readonly itemTitle: (position: number) => string;
  /** The chip of a list item: how many of its fields are to fill in, and the sign that an added item needs a Save. */
  readonly toFillIn: (count: number) => string;
  readonly saveToKeep: string;
  /** The tag in the preview of an item added since the last save: `label` is its chip's words. */
  readonly newTag: (label: string) => string;
  /** The line that stands where an added item would go while the preview leaves it out. */
  readonly newLine: (name: string, count: number) => string;
  /** The limits of a list, beside its name: a range, or one of the three below. */
  readonly listRange: (min: number, max: number) => string;
  readonly exactly: (count: number) => string;
  readonly atLeast: (count: number) => string;
  readonly atMost: (count: number) => string;
  /** The words for a refused value, after its field's name: a length of text (`limit` is `atLeast` or `atMost`), a number
   *  the limit itself does not allow, and what the editor knows of an address, an email, a pattern or nothing. */
  readonly characters: (limit: string) => string;
  readonly moreThan: (count: number) => string;
  readonly lessThan: (count: number) => string;
  readonly wrongAddress: string;
  readonly wrongEmail: string;
  readonly wrongFormat: string;
  /** A number box's text that is no number. */
  readonly notANumber: string;
  /** The question under a number that reads two ways; the two numbers follow it. */
  readonly whichNumber: string;
  /** The sign between a number's whole part and its decimals. */
  readonly decimalSign: string;
  readonly notAccepted: string;
  /** The tooltip of a resting Add button: the list holds its maximum. */
  readonly listFull: (max: number) => string;
  /** Said before a refusal when other documents were saved: their names. */
  readonly savedToo: (names: readonly string[]) => string;
  /** The heading of what Save refused of the documents' fields. */
  readonly notSavedCheck: string;
  /** Shown on a field whose key the editor cannot write: the field is read-only. */
  readonly refusedKey: string;
  /** The two values of a nullable boolean's select. */
  readonly yes: string;
  readonly no: string;
  /** Shown above the form of a document whose file does not parse; the parser's message is the argument. */
  readonly documentUnreadable: (text: string) => string;
  /** Shown above the form of a root-union document whose value names no type: the discriminator's key is the argument. */
  readonly rootFallbackNote: (discriminator: string) => string;
  /** The label of the picker that chooses the type of a new document of a root-union collection. */
  readonly documentType: string;
  /** Shown over the preview after a refused draft (422): the frame shows the last valid version. */
  readonly lastValidVersion: string;
  readonly thumbnailOf: (path: string) => string;
  /** The image widget: the button that clears the field, and the note while an upload runs. */
  readonly uploadImage: string;
  readonly clearImage: string;
  readonly uploadingImage: string;
  /** In place of the address of an upload that is not saved yet. */
  readonly newImageNotSaved: string;
  /** The public image widget: its buttons, the path's copy button, and the notes around them. */
  readonly chooseImage: string;
  readonly copyPath: string;
  readonly pathCopied: string;
  readonly pathCopyFailed: string;
  readonly externalImage: string;
  readonly openExternal: string;
  /** The accessible name of the Open link: names the host the link goes to. */
  readonly openExternalNamed: (host: string) => string;
  /** The web address form: its label, its buttons, and the one message for every address that is not `https://`. */
  readonly webAddressLabel: string;
  readonly useAddress: string;
  readonly useWebAddress: string;
  readonly cancel: string;
  readonly webAddressRefused: string;
  /** The picker dialog: its title, search, states, grid and pages. */
  readonly pickerTitle: string;
  readonly searchImages: string;
  readonly imagesLoading: string;
  readonly imagesFailed: (text: string) => string;
  readonly tryAgain: string;
  readonly noPublicImages: string;
  /** Under the dialog's title: where to add a new image. */
  readonly howToUploadImage: string;
  readonly noSiteImages: string;
  readonly noMatchingImages: (query: string) => string;
  readonly listTruncated: (count: number) => string;
  readonly imageListLabel: string;
  readonly siteImageListLabel: string;
  readonly selectedImage: string;
  readonly showingRange: (from: number, to: number, total: number) => string;
  readonly previousPage: string;
  readonly nextPage: string;
  readonly pageOfPages: (page: number, pages: number) => string;
  readonly useThisImage: string;
  /** Beside the confirm button: the file the button would use. */
  readonly pendingImage: (name: string) => string;
  /** Shown under an image field whose thumbnail does not load. It is a hint: it does not block Save. */
  readonly imageFileMissing: string;
  /** Shown under an image field whose upload failed; the failure's text is the argument. */
  readonly imageUploadFailed: (text: string) => string;
  /** Shown under an image field whose upload the server refused, by the reason of its code: the type, the size, or a file that is not an image. */
  readonly imageTypeRefused: string;
  readonly imageSizeRefused: string;
  readonly imageUnreadable: string;
  /** Shown under a reference field whose choices could not be read; the failure's text is the argument. */
  readonly choicesFailed: (text: string) => string;
  /** The status bar's link that downloads GET /api/diagnostics, and the line under it. */
  readonly reportProblem: string;
  readonly reportProblemHint: string;
  /** The accessible name of the "?" that opens the report disclosure. */
  readonly reportDisclosureLabel: string;
  /** The panel's toggle: its name while the panel is shown (it hides it) and while it is hidden (it shows it). */
  readonly hidePanel: string;
  readonly showPanel: string;
  /** The accessible name of the separator that resizes the panel. */
  readonly panelSeparator: string;
  /** The placeholder of the content search box. */
  readonly contentSearchPlaceholder: string;
  /** The panel's footer: the product and its version (the argument). */
  readonly productVersion: (version: string) => string;
  /** The line above Save and Publish while the session has ended, and its link. */
  readonly signedOut: string;
  readonly signedOutKept: string;
  readonly signIn: string;
  /** The status bar's button after the name of who is signed in. */
  readonly signOut: string;
  /** The names of the status bar's theme button: the theme a press changes to. */
  readonly darkMode: string;
  readonly lightMode: string;
  /** The label of the status bar's language select. The languages themselves are named in their own language (locales.ts). */
  readonly languageLabel: string;
  /** The status bar's message when the texts of a chosen language did not load: the editor stays in the language shown. */
  readonly languageLoadFailed: string;
  /** The switch that shows a document on the site, and the line under it: on, off, and for a page that cannot be hidden. */
  readonly showOnSite: string;
  /** The same switch for a document with a page of its own, and below, what each state means: `page` says it has one. */
  readonly showPageOnSite: string;
  readonly shownOnSite: (page: boolean) => string;
  readonly hiddenOnSite: (page: boolean) => string;
  readonly alwaysShown: string;
  /** The cover of a page that is missing because its own document is switched off, and its button. */
  readonly pageHidden: string;
  readonly showAgain: string;
  /** The editor's cover over the preview while the page being viewed answers 404 with the changes. */
  readonly pageMissing: string;
  /** The cover's help when the open document has changes of its own: discarding them brings the page back. */
  readonly pageMissingDiscard: string;
  /** The cover's help when the open document has no changes: the page comes back when the change that removed it is undone. */
  readonly pageMissingUndo: string;
  /** The cover's text when nothing is unsaved and nothing waits to be published: the page is not in the preview, and no change is blamed. */
  readonly pageMissingQuiet: string;
  /** The cover's quiet button that opens the home page of the preview. */
  readonly goHomePage: string;
  /** The page picker: what its button and popup are for, the address box's heading, label and button, and the refusal of
   *  an address of another origin. */
  readonly choosePage: string;
  readonly typeAddress: string;
  readonly addressLabel: string;
  readonly showAddress: string;
  readonly otherSite: string;
  /** The line of the panel and the status bar for an address that shows no page. */
  readonly noPageAt: string;
}
