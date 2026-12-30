// A root path such as `/images/a.png`, as a field of a document holds it, and the file under `public/` that it names.
// The missing-image warning of a save and the image usage index read it with the same rules.

/** Whether a text is a path from the site root: one leading `/` (not `//`) and no `\`. */
export function isRootPath(text: string): boolean {
  return text.startsWith('/') && !text.startsWith('//') && !text.includes('\\');
}

/** The text before its first `?` or `#`. */
export function cutQueryAndHash(text: string): string {
  const cut = text.search(/[?#]/);
  return cut === -1 ? text : text.slice(0, cut);
}

/**
 * The segments below `public/` of the file a root path names: `?query` and `#hash` are cut off, then the text is
 * percent-decoded. Undefined for a decoded name with a `\`, or one that climbs above `public/`, so a caller never looks
 * outside the folder. (posix.normalize would clamp `/../x.png` to `/x.png`, so the climb is checked on the segments.)
 */
export function publicSegmentsOf(text: string): string[] | undefined {
  const name = decodedOf(cutQueryAndHash(text));
  if (name.includes('\\')) return undefined;
  const segments: string[] = [];
  for (const part of name.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') segments.push(part);
    else if (segments.length > 0) segments.pop();
    else return undefined;
  }
  return segments;
}

/** The text percent-decoded. Text that is not valid percent-encoding stays as it is, a name with a literal `%`. */
export function decodedOf(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
