// The page of a document: a collection's permalink template (`/blog/{id}`, from the site config) filled with the document's
// id. The result is always a path on the preview origin, which the shell asks the server to turn into a preview URL.

/** The text in a template that the document id replaces. */
const PLACEHOLDER = '{id}';

/**
 * The path of a document's page. Each `/`-separated segment of the id is percent-encoded and the segments are joined with
 * `/`, so a nested id stays a nested path and no character of the id can end the path or start a query.
 */
export function permalinkOf(template: string, id: string): string {
  return template.replace(PLACEHOLDER, () =>
    id.split('/').map(encodeURIComponent).join('/'),
  );
}

/**
 * The path of the page of a document key (`collection/id`), or undefined when its collection has no permalink. `permalinks`
 * maps a collection name to its template.
 */
export function pagePathOfKey(
  permalinks: ReadonlyMap<string, string>,
  key: string,
): string | undefined {
  const slash = key.indexOf('/');
  if (slash < 0) return undefined;
  const template = permalinks.get(key.slice(0, slash));
  return template === undefined
    ? undefined
    : permalinkOf(template, key.slice(slash + 1));
}
