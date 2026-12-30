// The open fields of a re-applied save: where the saved value stands over a different upstream one. They travel in a
// trailer of the local commit, as JSON on one line, so a key with a space or a colon survives, and a published commit
// names them in words. Pure.
import type { FieldSegments } from 'cms-contract';
import type { DocumentRecord } from 'preview-contract';

/** The trailer that names the open fields of one document. */
export const ASKED_TRAILER = 'CMS-Asked';

/** The open fields of documents, by document key. */
export type OpenFields = ReadonlyMap<string, readonly FieldSegments[]>;

/** The trailer line of one document. */
export function askedLine(
  key: string,
  fields: readonly FieldSegments[],
): string {
  return `${ASKED_TRAILER}: ${JSON.stringify({ key, fields })}`;
}

/**
 * Reads the values of the trailer, one per line, oldest first: a later line for a key replaces an earlier one. A line
 * that cannot be read is ignored.
 */
export function parseAsked(
  output: string,
): Map<string, readonly FieldSegments[]> {
  const found = new Map<string, readonly FieldSegments[]>();
  for (const line of output.split('\n')) {
    const read = readLine(line);
    if (read !== undefined) found.set(read.key, read.fields);
  }
  return found;
}

function readLine(
  line: string,
): { key: string; fields: FieldSegments[] } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  if (!('key' in value) || !('fields' in value)) return undefined;
  const { key, fields } = value;
  if (typeof key !== 'string' || !Array.isArray(fields)) return undefined;
  if (fields.length === 0 || !fields.every(isPath)) return undefined;
  return { key, fields };
}

function isPath(value: unknown): value is FieldSegments {
  return (
    Array.isArray(value) &&
    value.every(
      (segment) =>
        typeof segment === 'string' ||
        (Number.isSafeInteger(segment) && segment >= 0),
    )
  );
}

/**
 * A field in words, such as `sections › item 3`. The frontmatter of a Markdown document is its fields, so its `data` is
 * not named. Empty for the whole document. A key comes from the content, so it cannot start a line of a commit message.
 */
export function fieldInWords(
  path: FieldSegments,
  format: DocumentRecord['format'] | undefined,
): string {
  const inData = (format === 'md' || format === 'mdx') && path[0] === 'data';
  return (inData ? path.slice(1) : path)
    .map((segment) =>
      typeof segment === 'number'
        ? `item ${segment + 1}`
        : segment.replace(/[\s\p{Cc}]+/gu, ' ').trim(),
    )
    .join(' › ');
}
