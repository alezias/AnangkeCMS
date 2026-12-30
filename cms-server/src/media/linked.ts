// Whether a path of the site is reached through a symlink or a junction. A save writes no file through one: the bytes
// would land outside the folder they are meant for, and git stages no path beyond a link.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '../fs/atomic.ts';

/**
 * The first part of `path` (from `root`, with `/` between names) that is a link, as a path from `root`, or undefined
 * when none is. The part of a path that does not exist yet has no link. `root` itself is not checked: it may be
 * reached through one.
 */
export async function linkedPartOf(
  root: string,
  path: string,
): Promise<string | undefined> {
  const names = path.split('/');
  for (let length = 1; length <= names.length; length += 1) {
    const part = names.slice(0, length).join('/');
    try {
      if ((await lstat(join(root, part))).isSymbolicLink()) return part;
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
      throw error;
    }
  }
  return undefined;
}
