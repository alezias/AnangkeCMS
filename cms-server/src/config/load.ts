// Loads a site's `cms.config.ts`. The file's default export is the config.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { type ConfigOverrides, mergeDeployment } from './deployment.ts';
import { type CmsConfig, parseConfig } from './schema.ts';

/**
 * Imports the config file and parses its default export, with the deployment variables of hosted mode over
 * it. Rejects with a `ZodError` if the result is invalid, and with one line when there is no file.
 */
export async function loadConfig(
  path: string,
  overrides?: ConfigOverrides,
): Promise<CmsConfig> {
  // Said here: the import's own error is a stack of the module loader. The published image holds no config.
  if (!existsSync(path))
    throw new Error(
      `There is no config file at ${path}. A container image of a site adds it: see the site's cms/Dockerfile`,
    );
  // A dynamic import is always a module namespace object, so `.default` is the only check needed:
  // it is undefined when the file has no default export, and parseConfig refuses that.
  const loaded: { default?: unknown } = await import(pathToFileURL(path).href);
  return parseConfig(
    overrides === undefined
      ? loaded.default
      : mergeDeployment(loaded.default, overrides),
  );
}
