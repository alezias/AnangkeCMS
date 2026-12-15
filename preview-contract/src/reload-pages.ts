// The pages a site marks to reload instead of patch (`reload` in the site config). cms-server reads the config
// file and passes the list to the preview node as PREVIEW_RELOAD_PATHS, a JSON array; the node answers it on
// GET /__preview/config. Each entry is a URL path that starts with one slash, such as "/landing/home-v2".

/** The list a config value holds. Undefined means no marked pages. Throws, naming `name`, when a value is not a list of paths. */
export function reloadPathsOf(value: unknown, name = 'reload'): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isPath)) {
    throw new Error(
      `${name} must be a list of paths that start with "/", not ${JSON.stringify(value)}`,
    );
  }
  return [...value];
}

function isPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//')
  );
}

/** The value of PREVIEW_RELOAD_PATHS for a list of paths: the list as JSON. */
export function reloadPathsEnvironment(paths: readonly string[]): string {
  return JSON.stringify(reloadPathsOf(paths));
}

/** The list that PREVIEW_RELOAD_PATHS holds. An unset or empty variable is no marked pages. Throws when it is not
 *  a JSON list of paths. */
export function parseReloadPaths(text: string | undefined): string[] {
  if (text === undefined || text === '') return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('PREVIEW_RELOAD_PATHS must be a JSON list of paths');
  }
  return reloadPathsOf(value, 'PREVIEW_RELOAD_PATHS');
}
