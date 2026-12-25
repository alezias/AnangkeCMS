// The English texts of the editor, in the entry chunk: the fallback language. Every key of `Strings` is here; the type
// refuses a gap. Data only: numbers, plurals and times go through format.ts and Intl with this file's own tag.
import { minuteOf, numberOf, timeOf } from './format.ts';
import type { Strings } from './strings.ts';

const LOCALE = 'en';

export const en: Strings = {
  previewTitle: 'Site preview',
  documentsHeading: 'Documents on this page',
  noDocuments: 'This page reads no documents.',
  readsWholeCollection: (collection) => `This page reads every ${collection}.`,
  readNotShownGroup: (count) => `Also read by this page (not shown): ${count}`,
  metadataGroup: (count) => `In the page's information: ${count}`,
  thisPage: 'This page',
  sharedGroup: 'Shared across the site',
  sharedAlsoUsed: 'Also used on other pages.',
  lookedThroughGroup: 'Only looked through',
  collectionLine: (collection, count) => `${collection} (${count})`,
  openCollection: (collection) => `Open ${collection} in All site content`,
  placeNames: {
    header: 'header',
    nav: 'navigation',
    main: 'main',
    aside: 'sidebar',
    footer: 'footer',
  },
  unsavedGroup: (count) => `Unsaved changes (${numberOf(count, LOCALE)})`,
  savedGroup: (count) => `Saved, not published (${numberOf(count, LOCALE)})`,
  noUnsaved: 'No unsaved changes',
  nothingToPublish: 'Nothing waiting to publish',
  lookingForSaved: 'Looking for saved changes…',
  savedNotRead: 'The saved changes could not be read.',
  restoringUnsaved: 'Restoring your unsaved changes…',
  unsavedNotRestored: 'Your unsaved changes could not be restored.',
  discardAll: 'Discard all',
  discardNamed: (name) => `Discard ${name}`,
  askDiscardOne: (name) =>
    `Discard the unsaved changes in ${name}? This cannot be undone.`,
  askDiscardAll: (count) =>
    `Discard the unsaved changes in ${numberOf(count, LOCALE)} ${new Intl.PluralRules(LOCALE).select(count) === 'one' ? 'document' : 'documents'}? This cannot be undone.`,
  undoNamed: (name) => `Undo ${name}`,
  undoAll: 'Undo all',
  askUndoChanged: (name) =>
    `Undo the saved changes in ${name}? The published version will come back. This cannot be undone.`,
  askUndoNew: (name) =>
    `Undo the new document ${name}? It will be removed. This cannot be undone.`,
  askUndoDeleted: (name) =>
    `Undo the deletion of ${name}? The published version will come back.`,
  askUndoAll: (count) =>
    new Intl.PluralRules(LOCALE).select(count) === 'one'
      ? `Undo the saved changes in ${numberOf(count, LOCALE)} document? Its published version will come back. This cannot be undone.`
      : `Undo the saved changes in ${numberOf(count, LOCALE)} documents? Their published versions will come back. This cannot be undone.`,
  undoUnsavedLostOne: 'Its unsaved changes will be lost too.',
  undoUnsavedLostMany: 'Their unsaved changes will be lost too.',
  undoneLine: 'Saved changes undone.',
  publishWithCount: (count) => `Publish (${numberOf(count, LOCALE)})`,
  sharedDocumentNote: 'Changes here show on other pages too.',
  contentHeading: 'All site content',
  tabsLabel: 'Documents',
  backToList: (tab) => `Back to ${tab}`,
  contentSearchLabel: 'Search content',
  contentLoading: 'Loading…',
  contentSearching: 'Searching the collections…',
  contentEmpty: 'No documents in this collection yet.',
  contentSchemaFailed: 'Could not load the collections of this site.',
  contentLoadFailed: (collection) =>
    `Could not load the documents of ${collection}.`,
  contentMatches: (count) => {
    const one = new Intl.PluralRules(LOCALE).select(count) === 'one';
    return one
      ? `${numberOf(count, LOCALE)} document matches.`
      : `${numberOf(count, LOCALE)} documents match.`;
  },
  contentNoMatches: (query) => `No documents match "${query}".`,
  newDocument: 'New document',
  newDocumentCollection: 'Collection',
  newDocumentTitle: 'Title',
  newDocumentId: (id) => `Id: ${id}`,
  newDocumentNoId: 'The title needs a letter or a digit to make an id.',
  newDocumentFixed: (collections) =>
    `Not offered, because their documents are a fixed set: ${collections}.`,
  createDocument: 'Create',
  deleteDocument: 'Delete',
  confirmDelete: (name) => `Delete ${name}? Its file is removed from the site.`,
  confirmDeleteAction: 'Delete it',
  badgeError: 'Error',
  badgeReadOnly: 'Read-only',
  badgeHidden: 'Hidden',
  badgeBuildTime: 'Build-time',
  breadcrumbLabel: 'Breadcrumb',
  breadcrumbPage: 'Page',
  byPageTab: 'By page',
  breadcrumbItem: (position) => `Item ${position}`,
  breadcrumbEmptyName: '(empty name)',
  breadcrumbMore: 'Show the steps in between',
  homeName: 'Home',
  savePublishLabel: 'Save and publish',
  save: 'Save',
  saveWithCount: (count) => `Save (${numberOf(count, LOCALE)})`,
  changedMark: 'unsaved changes',
  undoThisChange: 'Undo this change',
  undoListChanges: 'Undo all changes in this list',
  redo: 'Redo',
  undoChangeIn: (label) => `Undo the change in ${label}`,
  changeUndone: 'Change undone.',
  discardChanges: 'Discard changes',
  discardedLine: 'Changes discarded.',
  undoDiscard: 'Undo',
  publish: 'Publish',
  saving: 'Saving',
  saved: 'Saved',
  publishing: 'Publishing',
  published: 'Published',
  savingLine: 'Saving…',
  savedLine: 'Saved.',
  savedUpdatingLine: 'Saved. The preview is updating.',
  publishingLine: 'Publishing…',
  waitingForPreview: 'Waiting for the preview to finish updating…',
  publishNeedsRestore: 'Wait while your unsaved changes are restored.',
  publishRetryDrafts: (button) => `To continue, press "${button}" above.`,
  publishNeedsConflicts: 'Resolve the conflicting changes to publish.',
  publishNeedsSave: 'Save your changes to publish them.',
  keepMine: 'Keep mine',
  discardMine: 'Discard mine',
  changeStates: {
    created: 'Created',
    modified: 'Modified',
    deleted: 'Deleted',
  },
  draftsNotKept: 'Unsaved changes are not being kept in this browser.',
  missingDrafts: 'Unsaved changes for documents that no longer exist',
  copyDraft: 'Copy as JSON',
  discardDraft: 'Discard',
  retryDrafts: 'Retry loading your unsaved changes',
  frameWaiting: 'The preview opens when the preview node is ready.',
  nodeStopped: 'The preview node is stopped.',
  nodeStarting: 'The preview node is starting.',
  nodeRestarting: 'The preview node is restarting.',
  nodeFailed: (line) => `The preview node failed: ${line}`,
  previewUnanswered:
    'The preview did not answer. This browser probably blocks the preview cookie: use a Chromium-based browser (Chrome, Edge, Brave). If you already do, press Reload preview.',
  previewNotAnswering: 'The preview is not answering. Try Reload preview.',
  reloadPreview: 'Reload preview',
  previewClicks: 'Clicks on the page',
  previewEdit: 'Edit',
  previewBrowse: 'Browse',
  previewWidth: 'Width',
  previewWidthDesktop: 'Desktop (1024 px)',
  previewWidthTablet: 'Tablet (768 px)',
  previewWidthMobile: 'Mobile (390 px)',
  previewFit: 'Fit',
  previewFitHint:
    'Scale the page down to fit the pane. Off, it shows at its real size and scrolls sideways.',
  notCmsOrigin: (link) =>
    `Open the editor at ${link}. The preview and saving do not work on this address.`,
  notCmsOriginNoLink: 'The preview and saving do not work on this address.',
  previewOutdated:
    'The preview is out of date. Your changes will not show here until it is updated.',
  previewMismatch:
    'The CMS was updated. Reload this page in your browser; your unsaved changes will be kept.',
  pageReady: (path) => `Page ready: ${path}`,
  rendered: (path, ms) => `Page ${path} rendered in ${numberOf(ms, LOCALE)} ms`,
  imagePlaceholder: 'image missing, placeholder shown',
  markdownPlugins: "Markdown shown without the site's plugins and highlighting",
  renderFailed: (path, text) => `Could not render ${path}: ${text}`,
  renderTimeout:
    'The render ran too long and was stopped. Reload the preview to try again.',
  renderWorkerFailed: (line) => `The site's code did not load: ${line}`,
  pageNotRendered:
    "This page is not working. Check your last change, or ask the site's developer.",
  renderWarning: (path) => `${path} is not working. Fix it before you publish.`,
  requestFailed: (text) => `Could not reach the server: ${text}`,
  publicImageMissingWarning:
    'An image this document uses is not in the public folder',
  warningFallback: (code) => `Warning: ${code}`,
  mediaCollisionIssue:
    'Another image already has this name. Pick another image.',
  stagedImageMissingIssue: 'The uploaded image is gone. Upload it again.',
  saveRenderRefused:
    "the preview can't render this page with your changes; Save is blocked until it renders",
  saveRequiredEmpty: 'a required field is empty; fill it in before you save',
  saveRequiredUnchecked:
    'the required fields could not be checked; try Save again',
  saveConflict:
    'Changed since you opened it. Reload to take the saved version, or keep yours.',
  fixedDocumentNote:
    "This document is part of the site's fixed set: it can be edited, not deleted.",
  saveFixedCollection: (key) =>
    `"${key}" is in a collection with a fixed set of documents, so it cannot be created, deleted or moved, and its type cannot change.`,
  documentExists: (key) => `"${key}" already exists. Pick another title.`,
  documentDeleted: (key) => `Deleted ${key}.`,
  referencedByDeveloper: (document, referrers) =>
    `${document} is used by ${referrers.join(', ')}. A developer has to change those first.`,
  referencedBySave: (document, referrers) =>
    `${document} is used by ${referrers.join(', ')}. Remove those references, then save again.`,
  referencedByPublish: (document, referrers) =>
    `${document} is used by ${referrers.join(', ')}. Remove those references, then publish again.`,
  referencedByDelete: (document, referrers) =>
    `${document} is used by ${referrers.join(', ')}. Remove those references, then delete again.`,
  saveNetworkFailed: (text) =>
    `Could not reach the server (${text}). Reload before you save again.`,
  saveShapeFailed:
    "The server's answer was not understood. Reload before you save again.",
  saveHttpFailed: (status, text) =>
    `The save did not happen (${status}): ${text}`,
  saveInvalid: 'The save did not happen: a field is invalid.',
  saveFailed: 'The save failed, and nothing was kept. Try again.',
  saveCommitted:
    'The save was written, but the new revisions could not be read. Reload before you save again.',
  saveNotDone: 'The save did not happen. Try again.',
  saveNoBundle: 'The site is not built yet, so the save did not happen.',
  saveDuringPublish: 'A publish is running. Save again when it ends.',
  undoNotDone: 'Nothing was undone. Try again.',
  undoUnconfirmed: 'We could not confirm the undo. Check the list.',
  undoStale: 'The list was out of date. Check it and try again.',
  undoDuringPublish: 'A publish is running. Undo again when it ends.',
  undoUnreadable: (name) =>
    `${name} cannot be undone on its own. Use "Undo all".`,
  referencedByUndo: (document, referrers) =>
    `${document} is used by ${referrers.join(', ')}. Remove those references, then undo again.`,
  referencedByDeletedUndo: (post, author) =>
    `${post} uses ${author}, which was deleted. Undo that deletion first.`,
  publishNetworkFailed: (text) =>
    `Could not reach the server (${text}). Reload before you publish again.`,
  publishShapeFailed:
    "The server's answer was not understood. Reload before you publish again.",
  publishHttpFailed: (status, text) =>
    `The publish did not happen (${status}): ${text}`,
  publishNothing: 'Nothing to publish. Nothing differs from upstream.',
  publishDone: (commit) => `Published ${commit}.`,
  publishOverwrote: (key, commit) =>
    `Overwrote the upstream change to ${key} (from ${commit}).`,
  publishRenamed: (key, from, to) =>
    `${key} was renamed from ${from} to ${to}. Check it before you publish again: a rename duplicate would be pushed.`,
  publishBuildCheckSkipped:
    'The upstream code does not build, so the build check was skipped.',
  publishInvalid: 'The publish did not happen: a document is invalid.',
  publishBuildFailed: (message, firstError) =>
    `${message} First error: ${firstError}`,
  publishBusy: 'The repository is busy, so nothing was published. Try again.',
  publishPreviewUpdating:
    'The preview is still updating, so nothing was published. Try again once the update is done.',
  publishUpstreamChanged:
    'The upstream code changed while the publish ran, so nothing was published. Your saves are kept. Try again.',
  publishInProgress:
    'Another publish is running, so nothing was published. Try again when it ends.',
  publishRemoteMoved:
    'The remote moved while the publish ran, so nothing was published. Your saves are kept. Publish again.',
  publishNoBundle: 'The site is not built yet, so nothing was published.',
  buildStates: {
    building: 'Building the site',
  },
  buildFailed: (line) => `Build failed: ${line}`,
  synced: (iso, timeZone) => `Synced ${timeOf(iso, LOCALE, timeZone)}`,
  syncedMinutes: (iso, timeZone) => `Synced ${minuteOf(iso, LOCALE, timeZone)}`,
  buildsOff: 'Builds are off',
  neverSynced: 'Not synced yet',
  syncFailed: (line) => `Sync failed: ${line}`,
  isolation: (mode) => `Preview mode: ${mode}`,
  isolationModes: {
    fresh: 'fresh',
    shared: 'shared',
    'auto (checking)': 'auto, checking',
  },
  notOnThisPage: 'Not on this page',
  closeDocument: 'Close',
  documentFailed: (text) => `Could not open the document: ${text}`,
  draftChanged: 'This document changed since you started editing it.',
  editedInAnotherTab:
    'This document is being edited in another tab. The tab that saves last wins.',
  readOnlyCollection:
    'This collection is read-only: its documents are shown, and cannot be changed here.',
  readOnlyFormat:
    'The editor does not write this file format, so the document cannot be changed here.',
  appliesAfterRebuild:
    'Shows in the preview after an update that starts when you save.',
  appliesAfterRebuildSome:
    'Changes to some fields of this document show in the preview after an update that starts when you save.',
  bodyPreviewAfterSave: 'The body is previewed after a save.',
  addBodyText: 'Add body text',
  bodyNotShown: 'This page does not show this text',
  showInPreview: 'Show in preview',
  viewThisPage: 'View this page',
  notShownOnPage: 'Not shown on this page',
  usedInMetadata: "In the page's information, not visible",
  goToPage: 'Go to this page',
  hiddenOnPage: 'hidden on this page',
  notFoundOnPage: 'not found on this page',
  alsoLabel: 'Also:',
  addressName: 'Address',
  nothingToEdit: 'Not editable',
  fieldPathLabel: (labels) => labels.join(' › '),
  valueMismatch:
    'This value does not fit the field its schema describes, so it is edited as JSON.',
  requiredField: 'This field is required.',
  requiredLegend: '* Required',
  invalidJson: (text) => `Not valid JSON: ${text}`,
  otherFields: 'Other fields',
  clearChoice: 'None',
  chooseOption: 'Choose an option',
  addListItem: (label) => `Add to ${label}`,
  addTitledItem: (title) => `Add ${title}`,
  removeItem: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  moveUpItem: (position) => `Move item ${position} up`,
  moveDownItem: (position) => `Move item ${position} down`,
  removeItemAt: (position) => `Remove item ${position}`,
  addBlock: (type) => `Add ${type} block`,
  blockType: (type) => `Block: ${type}`,
  itemTitle: (position) => `Item ${position}`,
  refusedKey: 'The editor cannot write this key, so this field is read-only.',
  yes: 'Yes',
  no: 'No',
  documentUnreadable: (text) => `This file could not be read: ${text}`,
  rootFallbackNote: (discriminator) =>
    `${discriminator} is missing or names no document type, so the document is edited as JSON.`,
  documentType: 'Type',
  lastValidVersion:
    'Showing the last valid version: your changes do not fit the schema. The fields that do not fit are marked.',
  thumbnailOf: (path) => `Thumbnail of ${path}`,
  uploadImage: 'Upload image',
  clearImage: 'Clear',
  uploadingImage: 'Uploading the image…',
  newImageNotSaved: 'New image, not saved yet',
  chooseImage: 'Choose image',
  useWebAddress: 'Use a web address',
  copyPath: 'Copy path',
  pathCopied: 'Path copied',
  pathCopyFailed:
    'The path could not be copied. Select it and copy it yourself.',
  externalImage: 'External image',
  openExternal: 'Open',
  openExternalNamed: (host) => `Open the image on ${host} in a new tab`,
  webAddressLabel: 'Web address',
  useAddress: 'Use this address',
  cancel: 'Cancel',
  webAddressRefused:
    'Enter an address that starts with https://. Addresses that start with http:, javascript: or data: cannot be used.',
  pickerTitle: 'Choose an image',
  searchImages: 'Search images',
  imagesLoading: 'Loading images…',
  imagesFailed: (text) => `The images could not be loaded: ${text}`,
  tryAgain: 'Try again',
  noPublicImages: 'There are no images in the public folder.',
  howToAddImage: "To add a new picture, put it in the site's public folder.",
  noMatchingImages: (query) => `No images match "${query}".`,
  listTruncated: (count) =>
    `The list stops at ${count} images, so some images are not shown.`,
  imageListLabel: 'Images in the public folder',
  selectedImage: 'Selected',
  showingRange: (from, to, total) => `Showing ${from} to ${to} of ${total}`,
  previousPage: 'Previous page',
  nextPage: 'Next page',
  pageOfPages: (page, pages) => `Page ${page} of ${pages}`,
  useThisImage: 'Use this image',
  pendingImage: (name) => `Selected: ${name}`,
  imageFileMissing: 'file not found',
  imageUploadFailed: (text) => `The image was not uploaded: ${text}`,
  choicesFailed: (text) => `The choices could not be loaded: ${text}`,
  reportProblem: 'Report a problem',
  reportDisclosureLabel: 'Help and report a problem',
  detailsLabel: 'Details',
  hidePanel: 'Hide panel',
  showPanel: 'Show panel',
  panelSeparator: 'Resize panel',
  contentSearchPlaceholder: 'Search pages and entries',
  productVersion: (version) => `AnangkeCMS ${version}`,
  reportProblemHint:
    'Downloads the setup of this CMS and the first line of each error. Read the file before you attach it to an issue: issues in this repo are public.',
  languageLabel: 'Language',
  languageLoadFailed: 'Could not load that language.',
  showOnSite: 'Show on the site',
  showPageOnSite: 'Show this page on the site',
  shownOnSite: (_page) => 'Visitors will see it once you publish.',
  hiddenOnSite: (_page) => "Visitors won't see it once you publish.",
  alwaysShown: 'The site always shows this page.',
  pageHidden: 'This page is now hidden on the site.',
  showAgain: 'Show it again',
  pageMissing: 'This page does not exist with your changes.',
  pageMissingDiscard:
    'Discard your changes to bring this page back. If you save and publish them, this page will be removed from the site.',
  pageMissingUndo:
    'To bring this page back, open the document that removed it and undo that change.',
  goHomePage: 'Go to the home page',
  choosePage: 'Choose a page',
  typeAddress: 'Or type an address',
  addressLabel: 'Address',
  showAddress: 'Show',
  otherSite: 'Type an address of this site.',
  noPageAt: 'There is no page at this address.',
};
