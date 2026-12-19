// A document in a list or a heading: its readable name, with its key in small muted type under it. While the name is not
// known (its collection's list has not arrived), or when the name is the key itself, the key is the only line, so a row
// is never blank and never says the same thing twice.

export interface DocumentLabelProps {
  /** The key of the document: its id in the site's content. */
  readonly documentKey: string;
  /** The readable name, or undefined while it is not known. */
  readonly name: string | undefined;
}

export function DocumentLabel({ documentKey, name }: DocumentLabelProps) {
  if (name === undefined || name === documentKey) return <>{documentKey}</>;
  return (
    <>
      <span class="doc-name">{name}</span>{' '}
      <span class="doc-id">{documentKey}</span>
    </>
  );
}
