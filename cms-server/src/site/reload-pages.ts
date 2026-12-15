// The pages the site config marks to reload (`reload`). cms-server reads the same file as the preview node, and passes
// the list to the node when it starts (PREVIEW_RELOAD_PATHS), so both resolve the setting with one function.
import { pathToFileURL } from 'node:url';
import { reloadPathsOf } from 'preview-contract';

/** Imports a config file. The default is the real import; tests pass their own. */
type LoadConfig = (file: string) => Promise<unknown>;

const importConfig: LoadConfig = (file) => import(pathToFileURL(file).href);

/**
 * The paths of the config file's default export `reload`, or none when it has no such key. Throws, naming the file, when
 * the file cannot be loaded or the setting is not a list of paths: the node would refuse the same file.
 */
export async function readReloadPages(
  file: string,
  load: LoadConfig = importConfig,
): Promise<string[]> {
  let config: unknown;
  try {
    config = Reflect.get((await load(file)) as object, 'default');
  } catch (error) {
    throw new Error(
      `Cannot read the site config ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const value: unknown =
    typeof config === 'object' && config !== null
      ? Reflect.get(config, 'reload')
      : undefined;
  try {
    return reloadPathsOf(value, 'reload');
  } catch (error) {
    throw new Error(
      `${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
