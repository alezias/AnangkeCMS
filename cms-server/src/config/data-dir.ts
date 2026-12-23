// The file-system check of DATA_DIR. It only looks: it never creates the folder or writes into it.
import { accessSync, constants, statSync } from 'node:fs';
import type { DataDirState } from './deployment.ts';

// A missing folder, or a path that runs through a file.
const MISSING = new Set(['ENOENT', 'ENOTDIR']);

export function checkDataDir(
  path: string,
  access: (path: string, mode: number) => void = accessSync,
): DataDirState {
  try {
    if (!statSync(path).isDirectory()) return 'not-folder';
    // Writing into a folder also needs the right to enter it.
    access(path, constants.W_OK | constants.X_OK);
    return 'ok';
  } catch (error) {
    return MISSING.has(String((error as NodeJS.ErrnoException).code))
      ? 'missing'
      : 'not-writable';
  }
}
