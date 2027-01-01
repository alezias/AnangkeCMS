// The hash of the CMS code that a preview build compiles into a bundle: the CMS version of the root package.json, the
// source folders below, and package-lock.json. A bundle records it, so an upgrade of the CMS is seen at start. Line
// endings, file times and test files do not change it, and no git is needed. A missing file or folder is left out.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { versionField } from '../site/versions.ts';

/** The workspace folder of this CMS. */
const WORKSPACE = path.resolve(import.meta.dirname, '../../..');
/** The source a preview build compiles in: the renderer, and the workspace packages it imports. */
const SOURCE_FOLDERS = [
  'preview-render-server/src',
  'preview-protocol/src',
  'preview-contract/src',
  'cms-contract/src',
];
/** Names no build reads: test files, and the hidden files that editors and file managers leave. */
const SKIPPED = /^\.|\.test\.tsx?$/;

/** The code hash of the workspace at `root`. Rejects when a file is there and cannot be read. */
export async function codeHashOf(root: string = WORKSPACE): Promise<string> {
  const files = ['package-lock.json'];
  for (const folder of SOURCE_FOLDERS) {
    files.push(...(await filesUnder(root, folder)));
  }
  // Only the version of package.json: the image build rewrites the rest of it.
  const version = await versionField(path.join(root, 'package.json')).catch(
    () => null,
  );
  const hash = createHash('sha256').update(`${version}\0`);
  for (const file of files.sort()) {
    // latin1 keeps every byte as it is, so only the line endings are changed.
    const text = await readFile(path.join(root, file), 'latin1').catch(
      ifMissing(undefined),
    );
    if (text !== undefined)
      hash.update(`${file}\0${text.replaceAll('\r\n', '\n')}\0`);
  }
  return hash.digest('hex');
}

/**
 * What a bundle records: the code hash of the workspace at `root`, and where that folder is, since a bundle holds full paths
 * into it. Windows gives one folder's path in more than one case.
 */
export async function builderHashOf(root: string = WORKSPACE): Promise<string> {
  const place = process.platform === 'win32' ? root.toLowerCase() : root;
  return createHash('sha256')
    .update(`${await codeHashOf(root)}\0${place}`)
    .digest('hex');
}

/** The files under `folder`, as paths from `root` with `/`, so the hash is the same on every system. */
async function filesUnder(root: string, folder: string): Promise<string[]> {
  const entries = await readdir(path.join(root, folder), {
    withFileTypes: true,
  }).catch(ifMissing<Dirent[]>([]));
  const found: string[] = [];
  for (const entry of entries) {
    if (SKIPPED.test(entry.name)) continue;
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await filesUnder(root, name)));
    else found.push(name);
  }
  return found;
}

/** A rejection handler that answers `value` for a path that does not exist, and rethrows any other error. */
function ifMissing<T>(value: T): (error: unknown) => T {
  return (error) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return value;
    throw error;
  };
}
