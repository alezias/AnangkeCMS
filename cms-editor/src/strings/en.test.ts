import { describe, expect, it } from 'vitest';
import { en } from './en.ts';

describe('en', () => {
  it('has the texts of the image and reference widgets, exactly', () => {
    expect(en.uploadImage).toBe('Upload image');
    expect(en.clearImage).toBe('Clear');
    expect(en.uploadingImage).toBe('Uploading the image…');
    expect(en.newImageNotSaved).toBe('New image, not saved yet');
    expect(en.imageFileMissing).toBe('file not found');
    expect(en.imageUploadFailed('too big')).toBe(
      'The image was not uploaded: too big',
    );
    expect(en.imageTypeRefused).toBe(
      'Use a PNG, JPEG, WebP, AVIF or GIF image.',
    );
    expect(en.imageSizeRefused).toBe(
      'The image is over 10 MB. Use a smaller one.',
    );
    expect(en.imageUnreadable).toBe(
      'The file is not an image that can be read.',
    );
    expect(en.choicesFailed('gone')).toBe(
      'The choices could not be loaded: gone',
    );
  });

  it('has the texts of the public image widget, exactly', () => {
    expect(en.chooseImage).toBe('Choose image');
    expect(en.webAddressLabel).toBe('Web address');
    expect(en.copyPath).toBe('Copy path');
    expect(en.pathCopied).toBe('Path copied');
    expect(en.pathCopyFailed).toBe(
      'The path could not be copied. Select it and copy it yourself.',
    );
    expect(en.externalImage).toBe('External image');
    expect(en.openExternal).toBe('Open');
    expect(en.openExternalNamed('cdn.example.com')).toBe(
      'Open the image on cdn.example.com in a new tab',
    );
    expect(en.useAddress).toBe('Use this address');
    expect(en.useWebAddress).toBe('Use a web address');
    expect(en.cancel).toBe('Cancel');
    expect(en.pickerTitle).toBe('Choose an image');
    expect(en.searchImages).toBe('Search images');
    expect(en.imagesLoading).toBe('Loading images…');
    expect(en.imagesFailed('gone')).toBe(
      'The images could not be loaded: gone',
    );
    expect(en.tryAgain).toBe('Try again');
    expect(en.noPublicImages).toBe('There are no images in the public folder.');
    expect(en.noMatchingImages('cat')).toBe('No images match "cat".');
    expect(en.listTruncated(5000)).toBe(
      'The list stops at 5000 images, so some images are not shown.',
    );
    expect(en.imageListLabel).toBe('Images in the public folder');
    expect(en.selectedImage).toBe('Selected');
    expect(en.showingRange(1, 24, 30)).toBe('Showing 1 to 24 of 30');
    expect(en.previousPage).toBe('Previous page');
    expect(en.nextPage).toBe('Next page');
    expect(en.pageOfPages(2, 3)).toBe('Page 2 of 3');
    expect(en.useThisImage).toBe('Use this image');
    expect(en.pendingImage('a.png')).toBe('Selected: a.png');
  });

  it('has the text of the form and the field notes, exactly', () => {
    expect(en.rootFallbackNote('template')).toBe(
      'template is missing or names no document type, so the document is edited as JSON.',
    );
    expect(en.documentFailed('gone')).toBe('Could not open the document: gone');
    expect(en.readOnlyCollection).toBe(
      'This collection is read-only: its documents are shown, and cannot be changed here.',
    );
    expect(en.readOnlyFormat).toBe(
      'The editor does not write this file format, so the document cannot be changed here.',
    );
    expect(en.appliesAfterRebuild).toBe(
      'Shows in the preview after an update that starts when you save.',
    );
    expect(en.appliesAfterRebuildSome).toBe(
      'Changes to some fields of this document show in the preview after an update that starts when you save.',
    );
    expect(en.bodyPreviewAfterPublish).toBe(
      'You will see this text in the preview after you publish it.',
    );
    expect(en.addBodyText).toBe('Add body text');
    expect(en.bodyNotShown).toBe('This page does not show this text');
    expect(en.showInPreview).toBe('Show in preview');
    expect(en.seeItsPage).toBe('See its page');
    expect(en.notShownOnPage).toBe('Not shown on this page');
    expect(en.usedInMetadata).toBe("In the page's information, not visible");
    expect(en.goToPage).toBe('Go to this page');
    expect(en.hiddenOnPage).toBe('hidden on this page');
    expect(en.notFoundOnPage).toBe('not found on this page');
    expect(en.hiddenWord).toBe('hidden');
    expect(en.notAtThisSize).toBe('Not visible at this screen size.');
    expect(en.tryAnotherSize).toBe('Try another size');
    expect(en.seeAtSize('Mobile')).toBe('See it in Mobile');
    expect(en.alsoLabel).toBe('Also:');
    expect(en.addressName).toBe('Address');
    expect(en.nothingToEdit).toBe('Not editable');
    expect(en.pageNotSearched).toBe(
      'Could not find this. Look for it in the list.',
    );
    expect(en.severalDocuments).toBe(
      'This is in several documents. Choose one in the list.',
    );
    expect(en.fieldPathLabel(['a', 'Item 1'])).toBe('a › Item 1');
    expect(en.valueMismatch).toBe(
      'This value does not fit the field its schema describes, so it is edited as JSON.',
    );
    expect(en.requiredField).toBe('This field is required.');
    expect(en.requiredLegend).toBe('* Required');
    expect(en.invalidJson('Unexpected end')).toBe(
      'Not valid JSON: Unexpected end',
    );
    expect(en.otherFields).toBe('Other fields');
    expect(en.documentType).toBe('Type');
    expect(en.yes).toBe('Yes');
    expect(en.no).toBe('No');
    expect(en.documentUnreadable('bad')).toBe(
      'This file could not be read: bad',
    );
    expect(en.refusedKey).toBe(
      'The editor cannot write this key, so this field is read-only.',
    );
    expect(en.clearChoice).toBe('None');
    expect(en.chooseOption).toBe('Choose an option');
    expect(en.lastValidVersion).toBe(
      'Showing the last valid version: your changes do not fit the schema. The fields that do not fit are marked.',
    );
    expect(en.thumbnailOf('/images/a.png')).toBe('Thumbnail of /images/a.png');
  });

  it('has the text of every plain key, exactly', () => {
    expect(en.savePublishLabel).toBe('Save and publish');
    expect(en.save).toBe('Save');
    expect(en.publish).toBe('Publish');
    expect(en.saving).toBe('Saving');
    expect(en.saved).toBe('Saved');
    expect(en.publishing).toBe('Publishing');
    expect(en.published).toBe('Published');
    expect(en.savingLine).toBe('Saving…');
    expect(en.savedLine).toBe('Saved.');
    expect(en.savedUpdatingLine).toBe('Saved. The preview is updating.');
    expect(en.publishingLine).toBe('Publishing. This can take a few minutes…');
    expect(en.publishedAt(new Date(2026, 11, 6, 17, 40, 9).toISOString())).toBe(
      'Published at 17:40.',
    );
    expect(en.waitingForPreview).toBe(
      'Waiting for the preview to finish updating…',
    );
    expect(en.publishNeedsRestore).toBe(
      'Wait while your unsaved changes are restored.',
    );
    expect(en.publishNeedsConflicts).toBe(
      'Resolve the conflicting changes to publish.',
    );
    expect(en.publishNeedsSave).toBe('Save your changes to publish them.');
    expect(en.keepMine).toBe('Keep mine');
    expect(en.discardMine).toBe('Discard mine');
    expect(en.draftChanged).toBe(
      'This document changed since you started editing it.',
    );
    expect(en.draftsNotKept).toBe(
      'Unsaved changes are not being kept in this browser.',
    );
    expect(en.missingDrafts).toBe(
      'Unsaved changes for documents that no longer exist',
    );
    expect(en.retryDrafts).toBe('Retry loading your unsaved changes');
    expect(en.previewTitle).toBe('Site preview');
    expect(en.documentsHeading).toBe('Documents on this page');
    expect(en.noDocuments).toBe('This page reads no documents.');
    expect(en.metadataGroup(1)).toBe("In the page's information: 1");
    expect(en.breadcrumbLabel).toBe('Breadcrumb');
    expect(en.breadcrumbPage).toBe('Page');
    expect(en.homeName).toBe('Home');
    expect(en.thisPage).toBe('This page');
    expect(en.sharedGroup(11)).toBe('Shared across the site: 11');
    expect(en.collectionLine('Products', 108)).toBe('Products (108)');
    expect(en.openCollection('Products')).toBe(
      'Open Products in All site content',
    );
    expect(en.placeNames).toStrictEqual({
      header: 'header',
      nav: 'navigation',
      main: 'main',
      aside: 'sidebar',
      footer: 'footer',
    });
    expect(en.unsavedGroup(2)).toBe('Unsaved changes (2)');
    expect(en.unsavedGroup(12345)).toBe('Unsaved changes (12,345)');
    expect(en.sharedChip).toBe('Also used on other pages');
    expect(en.breadcrumbItem(3)).toBe('Item 3');
    expect(en.itemTitle(4)).toBe('Item 4');
    expect(en.breadcrumbEmptyName).toBe('(empty name)');
    expect(en.breadcrumbMore).toBe('Show the steps in between');
    expect(en.frameWaiting).toBe(
      'The preview opens when the preview node is ready.',
    );
    expect(en.nodeStopped).toBe('The preview node is stopped.');
    expect(en.nodeStarting).toBe('The preview node is starting.');
    expect(en.nodeRestarting).toBe('The preview node is restarting.');
    expect(en.openingSite).toBe('Opening your site…');
    expect(en.slowStart).toBe('This is taking longer than usual…');
    expect(en.firstBuildStart).toBe(
      'Preparing your site for the first time. This can take a few minutes.',
    );
    expect(en.previewUnanswered).toBe(
      'The preview did not answer. This browser probably blocks the preview cookie: use a Chromium-based browser (Chrome, Edge, Brave). If you already do, press Reload preview.',
    );
    expect(en.reloadPreview).toBe('Reload preview');
    expect(en.previewNotAnswering).toBe(
      'The preview is not answering. Try Reload preview.',
    );
    expect(en.publishRetryDrafts(en.retryDrafts)).toBe(
      'To continue, press "Retry loading your unsaved changes" above.',
    );
    expect(en.previewClicks).toBe('Clicks on the page');
    expect(en.previewEdit).toBe('Edit');
    expect(en.previewBrowse).toBe('Browse');
    expect(en.previewWidth).toBe('Width');
    expect(en.previewWidthDesktop).toBe('Desktop (1024 px)');
    expect(en.previewWidthTablet).toBe('Tablet (768 px)');
    expect(en.previewWidthMobile).toBe('Mobile (390 px)');
    expect(en.previewFit).toBe('Fit');
    expect(en.previewFitHint).toBe(
      'Scale the page down to fit the pane. Off, it shows at its real size and scrolls sideways.',
    );
    expect(en.notCmsOrigin('http://cms.localhost:4400/')).toBe(
      'Open the editor at http://cms.localhost:4400/. The preview and saving do not work on this address.',
    );
    expect(en.notCmsOriginNoLink).toBe(
      'The preview and saving do not work on this address.',
    );
    expect(en.previewMismatch).toBe(
      'The CMS was updated. Reload this page in your browser; your unsaved changes will be kept.',
    );
    expect(en.renderTimeout).toBe(
      'The render ran too long and was stopped. Reload the preview to try again.',
    );
    expect(en.neverSynced).toBe('Not synced yet');
    expect(en.buildStates).toStrictEqual({
      building: 'Building the site',
    });
    expect(en.addListItem('Features')).toBe('Add to Features');
    expect(en.addTitledItem('feature')).toBe('Add feature');
  });

  it('words the server and publish messages that were reworded, exactly', () => {
    expect(en.requestFailed).toBe('Could not reach the server.');
    expect(en.saveNetworkFailed).toBe(
      'Could not reach the server. Reload before you save again.',
    );
    expect(en.publishNetworkFailed).toBe(
      'Could not reach the server. Reload before you publish again.',
    );
    expect(en.publishNothing).toBe('Nothing to publish.');
    expect(en.publishOverwrote('blog/a', 'abc1234')).toBe(
      'Your version of blog/a replaced a change made elsewhere (abc1234).',
    );
    expect(en.publishCheckNewOrDeleted).toBe(
      'The publish did not happen. Check what is new or deleted first:',
    );
    expect(en.publishMoreNames(2)).toBe('and 2 more');
    expect(en.publishSiteSays('boom')).toBe('The site says: boom');
    expect(en.publishBuildCheckSkipped).toBe(
      "The site has an error, and your changes may not show until it is fixed. Tell the site's developer.",
    );
    expect(en.publishUpstreamChanged).toBe(
      "The site's code changed during the publish, so nothing was published. Your saves are kept. Try again.",
    );
  });

  it('builds the texts with a name, a number or a line, exactly', () => {
    expect(en.nodeFailed('boom')).toBe('The preview node failed: boom');
    expect(en.renderFailed('/blog', 'bad')).toBe('Could not render /blog: bad');
    expect(en.renderWorkerFailed('x is not a function')).toBe(
      "The site's code did not load: x is not a function",
    );
    expect(en.requestAnswerFailed('offline')).toBe(
      'The server answered with an error: offline',
    );
    expect(en.buildFailed('Error: x')).toBe('Build failed: Error: x');
    expect(en.synced('2026-12-06T10:05:09Z', 'UTC')).toBe('Synced 10:05:09');
    expect(en.synced('2026-12-06T10:05:09Z', 'Asia/Tokyo')).toBe(
      'Synced 19:05:09',
    );
    expect(en.synced('not a date')).toBe('Synced not a date');
    expect(en.syncedMinutes('2026-12-06T10:05:09Z', 'UTC')).toBe(
      'Synced 10:05',
    );
    expect(en.syncedMinutes('2026-12-06T10:05:09Z', 'Asia/Tokyo')).toBe(
      'Synced 19:05',
    );
    expect(en.buildsOff).toBe('Builds are off');
    expect(en.syncFailed('git fetch failed')).toBe(
      'Sync failed: git fetch failed',
    );
  });

  it('has the texts of the switch and its bubble, exactly', () => {
    expect(en.showOnSite).toBe('Show on the site');
    expect(en.showPageOnSite).toBe('Show this page on the site');
    expect(en.shownOnSite(true)).toBe('Visitors will see it once you publish.');
    expect(en.shownOnSite(false)).toBe(en.shownOnSite(true));
    expect(en.hiddenOnSite(true)).toBe(
      "Visitors won't see it once you publish.",
    );
    expect(en.hiddenOnSite(false)).toBe(en.hiddenOnSite(true));
    expect(en.alwaysShown).toBe('The site always shows this page.');
  });

  it('has the texts of the status bar disclosures, the panel toggle, the search box and the version', () => {
    expect(en.reportDisclosureLabel).toBe('Help and report a problem');
    expect(en.hidePanel).toBe('Hide panel');
    expect(en.showPanel).toBe('Show panel');
    expect(en.panelSeparator).toBe('Resize panel');
    expect(en.contentSearchPlaceholder).toBe('Search pages and entries');
    expect(en.productVersion('0.1.0')).toBe('AnangkeCMS 0.1.0');
    expect([en.darkMode, en.lightMode]).toEqual(['Dark mode', 'Light mode']);
  });

  it('has the texts of the two drawers, exactly', () => {
    expect(en.savedGroup(2)).toBe('Saved, not published (2)');
    expect(en.savedGroup(1000)).toBe('Saved, not published (1,000)');
    expect(en.publishWithCount(1000)).toBe('Publish (1,000)');
    expect(en.noUnsaved).toBe('No unsaved changes');
    expect(en.nothingToPublish).toBe('Nothing waiting to publish');
    expect(en.lookingForSaved).toBe('Looking for saved changes…');
    expect(en.overwrittenLine).toBe(
      'It also changed elsewhere. When you publish, your version will replace that change.',
    );
    expect(en.restoringUnsaved).toBe('Restoring your unsaved changes…');
    expect(en.unsavedNotRestored).toBe(
      'Your unsaved changes could not be restored.',
    );
    expect(en.discardAll).toBe('Discard all');
    expect(en.discardNamed('Menu')).toBe('Discard Menu');
    expect(en.askDiscardOne('Menu')).toBe(
      'Discard the unsaved changes in Menu? This cannot be undone.',
    );
    expect(en.askDiscardAll(1)).toBe(
      'Discard the unsaved changes in 1 document? This cannot be undone.',
    );
    expect(en.askDiscardAll(1000)).toBe(
      'Discard the unsaved changes in 1,000 documents? This cannot be undone.',
    );
    expect(en.sharedAlsoUsed).toBe('Also used on other pages.');
  });

  it('has the texts of the undo questions and their lines, exactly', () => {
    expect(en.undoNamed('Menu')).toBe('Undo Menu');
    expect(en.undoAll).toBe('Undo all');
    expect(en.askUndoChanged('Menu')).toBe(
      'Undo the saved changes in Menu? The published version will come back. This cannot be undone.',
    );
    expect(en.askUndoNew('Menu')).toBe(
      'Undo the new document Menu? It will be removed. This cannot be undone.',
    );
    expect(en.askUndoDeleted('Menu')).toBe(
      'Undo the deletion of Menu? The published version will come back.',
    );
    expect(en.askUndoAll(1)).toBe(
      'Undo the saved changes in 1 document? Its published version will come back. This cannot be undone.',
    );
    expect(en.askUndoAll(1000)).toBe(
      'Undo the saved changes in 1,000 documents? Their published versions will come back. This cannot be undone.',
    );
    expect(en.undoUnsavedLostOne).toBe('Its unsaved changes will be lost too.');
    expect(en.undoUnsavedLostMany).toBe(
      'Their unsaved changes will be lost too.',
    );
    expect(en.undoneLine).toBe('Saved changes undone.');
  });

  it('has the texts of the refused undos, exactly', () => {
    expect(en.undoNotDone).toBe('Nothing was undone. Try again.');
    expect(en.undoUnconfirmed).toBe(
      'We could not confirm the undo. Check the list.',
    );
    expect(en.undoStale).toBe(
      'The list was out of date. Check it and try again.',
    );
    expect(en.undoDuringPublish).toBe(
      'A publish is running. Undo again when it ends.',
    );
    expect(en.undoUnreadable('Menu')).toBe(
      'Menu cannot be undone on its own. Use "Undo all".',
    );
    expect(en.referencedByUndo('authors/ana', ['blog/a', 'blog/b'])).toBe(
      'authors/ana is used by blog/a, blog/b. Remove those references, then undo again.',
    );
    expect(en.referencedByDeletedUndo('blog/a', 'authors/ana')).toBe(
      'blog/a uses authors/ana, which was deleted. Undo that deletion first.',
    );
  });

  it('has the label of the language select', () => {
    expect(en.languageLabel).toBe('Language');
  });

  it('has the texts of the unsaved-changes marks and of Discard changes, exactly', () => {
    expect(en.changedMark).toBe('unsaved changes');
    expect(en.saveWithCount(3)).toBe('Save (3)');
    expect(en.saveWithCount(12345)).toBe('Save (12,345)');
    expect(en.discardChanges).toBe('Discard changes');
    expect(en.discardedLine).toBe('Changes discarded.');
    expect(en.undoing).toBe('Undoing…');
    expect(en.calculatedBySite).toBe('Not edited here: the site fills it in.');
    expect(en.undoDiscard).toBe('Undo');
  });
});

describe('the in-use text of a delete', () => {
  it('names the document, says it is in use, and to save once its references are removed', () => {
    expect(en.deleteInUse('A post')).toBe(
      'A post is in use. Before you delete, remove its reference from here and save:',
    );
  });
});

describe('the line of the places that are not listed', () => {
  it('counts the places after the shown ones, in English', () => {
    expect(en.placesMore(90)).toBe('and 90 more');
  });
});
