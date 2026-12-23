// Loads a site's `cms.config.ts`. The file's default export is the config.
import { pathToFileURL } from 'node:url';
import { type ConfigOverrides, mergeDeployment } from './deployment.ts';
import { type CmsConfig, parseConfig } from './schema.ts';

/**
 * Imports the config file and parses its default export, with the deployment variables of hosted mode over
 * it. Rejects with a `ZodError` if the result is invalid.
 */
export async function loadConfig(
  path: string,
  overrides?: ConfigOverrides,
): Promise<CmsConfig> {
  // A dynamic import is always a module namespace object, so `.default` is the only check needed:
  // it is undefined when the file has no default export, and parseConfig refuses that.
  const loaded: { default?: unknown } = await import(pathToFileURL(path).href);
  return parseConfig(
    overrides === undefined
      ? loaded.default
      : mergeDeployment(loaded.default, overrides),
  );
}
