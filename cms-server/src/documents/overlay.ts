// The overlay of GET /api/overlay: what the working copy changes against the bundle, in
// the render request's shape (preview-contract's RenderRequest), so the editor sends it to the render route unconverted.
// A document is compared by revision with the bundle's documents.json, and a document the bundle lacks
// (recordsBundleLacks) is added. A document with no value to give (not editable, or a file that does not parse) is left out,
// so the preview keeps its bundle version rather than a broken one. Keys come from content: the documents object is built
// with Object.fromEntries, never by assignment.
import type { RenderRequest } from 'preview-contract';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import type { CmsConfig } from '../config/schema.ts';
import { sideBySide } from '../fs/side-by-side.ts';
import type { Logger } from '../log.ts';
import { type NamingDocument, sourceMediaOf } from '../media/source-images.ts';
import type { MediaFiles } from '../save/context.ts';
import { mediaMapOf } from '../save/validate.ts';
import { collectionsWithSettings } from '../site/settings.ts';
import {
  type ChangesetRepo,
  changesetOf,
  recordsBundleLacks,
} from './changeset.ts';
import type { FileReads } from './read.ts';
import { revisionOfDocument } from './revision.ts';
import { unusualFiles } from './unusual-files.ts';

/** What the overlay reads: the bundle, the repo and the working copy, the media files, and the folder of the site's images. */
interface OverlayInput {
  readonly bundle: Bundle;
  readonly repo: ChangesetRepo;
  /** The site folder of the working copy, where the files of the documents are. */
  readonly siteFolder: string;
  readonly media: MediaFiles;
  /** config.media.folder: a saved image's project path starts with it. */
  readonly mediaFolder: string;
  readonly log: Logger;
  /** cms.config.ts' collections: the format of a new document's file. */
  readonly collections?: CmsConfig['collections'] | undefined;
}

/**
 * The render request of the working copy's changes. `documents` holds each changed document's value by key, and null for
 * a document the bundle has that the working copy no longer does. `media` holds the staged images that the bundle's
 * images.json lacks, under their staging URL and their project path (mediaMapOf), and the other `src/` images that the
 * changed documents name and images.json lacks, under their project path (sourceMediaOf).
 */
export async function overlayOf(input: OverlayInput): Promise<RenderRequest> {
  const { bundle, repo, siteFolder, media, mediaFolder, log } = input;
  const working = { bundle, repo, siteFolder };
  const added = await recordsBundleLacks(working, changesetOf(working));
  // One memo for the request: a file shared by several entries is read once.
  const reads: FileReads = new Map();
  const entries: [string, unknown][] = [];
  const naming: NamingDocument[] = [];
  const add = (document: DocumentEntry, entry: [string, unknown]) => {
    entries.push(entry);
    naming.push({
      key: document.key,
      value: entry[1],
      file: document.file,
      markdown:
        (document.format === 'md' || document.format === 'mdx') &&
        document.entryKey === undefined,
    });
  };
  // Each document with the revision the bundle holds of it: none for a document the bundle lacks.
  const all: { document: DocumentEntry; bundled: string | undefined }[] = [
    ...[...bundle.documents.values()].map((document) => ({
      document,
      bundled: document.revision,
    })),
    ...added.map((document) => ({ document, bundled: undefined })),
  ];
  const answers = await sideBySide(all, async ({ document, bundled }) => ({
    document,
    entry: await overlayEntry(siteFolder, document, reads, bundled),
  }));
  for (const { document, entry } of answers)
    if (entry !== undefined) add(document, entry);
  // An image whose 16-character name the bundle's images.json holds is in the bundle already (revisionOf is that name).
  const bundled = new Set(bundle.images.map((image) => image.hash));
  const files = unusualFiles(
    added.filter((document) => entries.some(([key]) => key === document.key)),
    {
      collections: bundle.collections,
      config: {
        collections: collectionsWithSettings(input.collections ?? {}, bundle),
      },
    },
  );
  return {
    ...(files === undefined ? {} : { files }),
    documents: Object.fromEntries(entries),
    media: {
      ...(await sourceMediaOf({
        siteFolder,
        cmsOrigin: media.cmsOrigin,
        bundle,
        documents: naming,
      })),
      ...(await mediaMapOf(
        media,
        mediaFolder,
        log,
        (name) => !bundled.has(name),
      )),
    },
  };
}

/**
 * The overlay entry of one document, or undefined when the overlay leaves it out. `bundled` is the revision the bundle
 * holds, or undefined for a document the bundle lacks. A document whose file or entry is gone is null. A document with
 * no file has nothing in the working copy to compare, so it is left out, not taken for a deleted one.
 */
async function overlayEntry(
  siteFolder: string,
  document: DocumentEntry,
  reads: FileReads,
  bundled: string | undefined,
): Promise<[string, unknown] | undefined> {
  if (document.file === undefined) return undefined;
  // The revision alone first: a document that the bundle holds as it is gets no parse.
  const revised = await revisionOfDocument(siteFolder, document, reads, false);
  // A read-only document whose file is gone is left out too, like a changed one: the overlay has no value for it.
  if (revised === null)
    return document.editable === false ? undefined : [document.key, null];
  // A read-only document (editable false) is not parsed, so it has no value and is left out when it changed.
  if (revised.revision === bundled || document.editable === false)
    return undefined;
  const facts = await revisionOfDocument(siteFolder, document, reads, true);
  if (facts?.value === undefined) return undefined;
  return [document.key, facts.value];
}
