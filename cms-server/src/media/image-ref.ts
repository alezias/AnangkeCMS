// The text an `image()` field writes for a file of the site. A choice of an existing image and an upload both take it
// from here, so they write the same form.
import { posix } from 'node:path';

/** A scheme (`https:`, `data:`) or a drive letter, at the start of a text. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Whether a value is a path that starts at a name (`cover.png`, `images/cover.png`): not `./`, `../`, `/`, an alias
 *  (`~/`, `@/`) or an address. */
function isBare(value: string): boolean {
  return value !== '' && !/^[./~@#]/.test(value) && !SCHEME.test(value);
}

/**
 * The path that names `file` in a field of the document held by `holding`, both paths from the site folder. It keeps the
 * form of `current`, the value the field holds: a path from the site root (`/src/...`), or a bare name when the file is
 * not above the document's folder. Any other value gives the relative path, `./x.png` or `../x.png`.
 */
export function imageRefOf(
  holding: string,
  file: string,
  current: unknown,
): string {
  if (
    typeof current === 'string' &&
    current.startsWith('/src/') &&
    file.startsWith('src/')
  )
    return `/${file}`;
  const relative = posix.relative(posix.dirname(holding), file);
  if (relative.startsWith('../')) return relative;
  return typeof current === 'string' && isBare(current)
    ? relative
    : `./${relative}`;
}
