// The form a public image path takes on a site with a `base`, for a field that holds no path to say it: that of the
// site's own documents. Each call reads them from the working copy, and nothing is kept between calls.
import { withBase, withoutBase } from 'cms-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import { fieldsOf } from '../documents/paths.ts';
import type { FileReads } from '../documents/read.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { isRootPath } from '../media/public-path.ts';
import { publicFileOf } from '../media/public-uploads.ts';
import { forEachString } from './image-usage.ts';

/** How many documents are read at once. */
const READ_CONCURRENCY = 16;

/** The public image paths one document's fields hold, as written. None for a document that cannot be read. */
async function publicPathsOf(
  siteFolder: string,
  document: DocumentEntry,
  reads: FileReads,
): Promise<string[]> {
  const paths: string[] = [];
  try {
    const facts = await revisionOfDocument(siteFolder, document, reads, true);
    if (facts?.value === undefined) return paths;
    // An entry of a shared file is a raw value, whatever the format of its file.
    const fields =
      document.entryKey === undefined
        ? fieldsOf(facts.value, document.format)
        : facts.value;
    forEachString(fields, [], new Set(), (_path, text) => {
      if (!isRootPath(text)) return;
      const segments = publicFileOf(text, undefined);
      // `/src/` names a source image of an image() field, not a public one.
      if (segments !== undefined && segments[0] !== 'src') paths.push(text);
    });
  } catch {
    // A file that does not read says nothing.
  }
  return paths;
}

/** Whether the documents write their public image paths with `base`: they hold some, and every one carries it. */
async function writeTheBase(
  siteFolder: string,
  documents: readonly DocumentEntry[],
  base: string,
): Promise<boolean> {
  const reads: FileReads = new Map();
  let found = false;
  for (let at = 0; at < documents.length; at += READ_CONCURRENCY) {
    const paths = (
      await Promise.all(
        documents
          .slice(at, at + READ_CONCURRENCY)
          .map((document) => publicPathsOf(siteFolder, document, reads)),
      )
    ).flat();
    if (paths.some((path) => withoutBase(base, path) === path)) return false;
    found ||= paths.length > 0;
  }
  return found;
}

/**
 * The value whose form a new public image path takes: `current` when it is a path, and on a site at the root. Under a
 * `base`, with no path there, the site's folder with the base when the documents write it, else `current` as it is.
 */
export async function formValueOf(
  current: string | undefined,
  base: string | undefined,
  siteFolder: string,
  documents: () => Promise<readonly DocumentEntry[]>,
): Promise<string | undefined> {
  if (current !== undefined && isRootPath(current)) return current;
  const root = withBase(base, '/');
  if (base === undefined || root === '/') return current;
  return (await writeTheBase(siteFolder, await documents(), base))
    ? root
    : current;
}

/** The value whose form a new public image path takes, from the value the field holds and the site's `base`. */
export type FormValue = (
  current: string | undefined,
  base: string | undefined,
) => Promise<string | undefined>;

/** `formValueOf` over the documents of the current build. A bundle that does not read holds none. */
export function formValueIn(
  bundles: BundleStore,
  siteFolder: string,
): FormValue {
  return (current, base) =>
    formValueOf(current, base, siteFolder, () =>
      bundles.current().then(
        (bundle) => [...(bundle?.documents.values() ?? [])],
        () => [],
      ),
    );
}
