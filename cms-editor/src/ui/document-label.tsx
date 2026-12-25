// A document in a list or a heading: its readable name, with its key in small muted type under it. While the name is not
// known (its collection's list has not arrived), or when the name is the key itself, the key is the only line, so a row
// is never blank and never says the same thing twice.
import type { ComponentChildren } from 'preact';

export interface DocumentLabelProps {
  /** The key of the document: its id in the site's content. */
  readonly documentKey: string;
  /** The readable name, or undefined while it is not known. */
  readonly name: string | undefined;
  /** A mark that comes first on the line of the name (the key's own line when there is no name), such as the dot of a draft. */
  readonly mark?: ComponentChildren;
  /** A tag that comes right after the key, on the key's line, with a space before it. */
  readonly tag?: ComponentChildren;
}

export function DocumentLabel({
  documentKey,
  name,
  mark,
  tag,
}: DocumentLabelProps) {
  const after = tag && <> {tag}</>;
  if (name === undefined || name === documentKey)
    return (
      <>
        {mark}
        {documentKey}
        {after}
      </>
    );
  return (
    <>
      <span class="doc-name">
        {mark}
        {name}
      </span>{' '}
      <span class="doc-id">
        {documentKey}
        {after}
      </span>
    </>
  );
}
