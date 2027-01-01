// What the build does with a site's settings file (anangke.json, preview-contract/src/settings.ts): reads it, adds its
// settings to those of the preview site config, which win, and says which of its names match nothing in the site.
//
// The file only adds. It never takes a collection out of the read-only or fixed lists, and never narrows which fields of a
// document need a build before a publish.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { codeSourceOf, valueAtPath } from 'cms-contract';
import {
  type BuildTimeFields,
  hiddenBySettings,
  pageEntriesOf,
  parseReloadPaths,
  parseSettings,
  type RouteRecord,
  reloadPathsEnvironment,
  SETTINGS_FILE,
  SETTINGS_MANIFEST,
  SettingsError,
  type SettingsManifest,
  type SiteSettings,
  settingsManifestSchema,
  settingsWarning,
} from 'preview-contract';
import { type DataStore, dataFolderOf } from './manifest/documents.ts';
import type { ProjectScan } from './manifest/import-scan.ts';
import type { CollectionSchema } from './schema/json-schema.ts';
import {
  applyBodyHints,
  applyUiHints,
  applyVisibility,
} from './schema/ui-hints.ts';
import type { SiteConfig, UiHint } from './types.ts';

/** The settings file of the site folder, checked; undefined when the site has none. Throws a SettingsError. */
export function readSiteSettings(root: string): SettingsManifest | undefined {
  let source: string;
  try {
    source = readFileSync(path.join(root, SETTINGS_FILE), 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    // The system's message holds the file's full path, which the browser must not see.
    throw new SettingsError(`cannot be read (${code})`);
  }
  return parseSettings(source);
}

/** The `reload` list of a bundle's settings.json: none for a bundle without the file. */
function manifestReloadPaths(manifestDir: string): string[] {
  let source: string;
  try {
    source = readFileSync(path.join(manifestDir, SETTINGS_MANIFEST), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return settingsManifestSchema.parse(JSON.parse(source)).settings.reload ?? [];
}

/** PREVIEW_RELOAD_PATHS with the pages the bundle's settings file marks added. */
export function reloadEnvironmentWith(
  environment: string | undefined,
  manifestDir: string,
): string {
  return reloadPathsEnvironment([
    ...new Set([
      ...parseReloadPaths(environment),
      ...manifestReloadPaths(manifestDir),
    ]),
  ]);
}

const inBoth = (name: string): string =>
  settingsWarning(`${name} is also set in the preview site config, which wins`);

type SiteLists = Pick<
  SiteConfig,
  | 'readOnlyCollections'
  | 'fixedCollections'
  | 'extraLanguages'
  | 'reload'
  | 'body'
  | 'visibility'
  | 'uiHints'
>;

/** The lists of the site config with the file's added, and a warning for each setting both have. `reload` is added by
 *  the node when it starts (start.ts), so only its warnings come from here. */
export function withSiteLists(
  site: SiteLists,
  settings: SiteSettings | undefined,
): {
  readOnlyCollections: string[];
  /** The single documents the settings file keeps out of the editor, which are read-only too. */
  readOnlyDocuments: string[];
  fixedCollections: string[];
  extraLanguages: string[];
  warnings: string[];
} {
  const collections = Object.entries(settings?.collections ?? {});
  const warnings: string[] = [];
  const readOnly = new Set(site.readOnlyCollections);
  const fixed = new Set(site.fixedCollections);
  for (const [name, entry] of collections) {
    if (entry.readOnly !== undefined && readOnly.has(name))
      warnings.push(inBoth(`collections.${name}.readOnly`));
    if (entry.fixed !== undefined && fixed.has(name))
      warnings.push(inBoth(`collections.${name}.fixed`));
    for (const key of ['body', 'visibility'] as const)
      if (entry[key] !== undefined && Object.hasOwn(site[key] ?? {}, name))
        warnings.push(inBoth(`collections.${name}.${key}`));
  }
  for (const key of Object.keys(settings?.uiHints ?? {}))
    if (Object.hasOwn(site.uiHints ?? {}, key))
      warnings.push(inBoth(`uiHints[${JSON.stringify(key)}]`));
  for (const key of ['extraLanguages', 'reload'] as const)
    for (const item of settings?.[key] ?? [])
      if (site[key]?.includes(item))
        warnings.push(inBoth(`${key} ${JSON.stringify(item)}`));
  const listed = (key: 'readOnly' | 'fixed'): string[] =>
    collections.filter(([, entry]) => entry[key]).map(([name]) => name);
  const union = (...lists: Array<readonly string[]>): string[] => [
    ...new Set(lists.flat()),
  ];
  const hidden = hiddenBySettings(settings);
  return {
    readOnlyCollections: union(
      [...readOnly],
      listed('readOnly'),
      hidden.collections,
    ),
    readOnlyDocuments: hidden.documents,
    fixedCollections: union([...fixed], listed('fixed')),
    extraLanguages: union(
      site.extraLanguages ?? [],
      settings?.extraLanguages ?? [],
    ),
    warnings,
  };
}

/** The paths a UI hint can name in a schema, as `<collection>.<path>`. */
function hintPaths(node: unknown, prefix: string): string[] {
  if (typeof node !== 'object' || node === null) return [];
  const { properties, items, oneOf, anyOf } = node as Record<string, unknown>;
  const own = Object.entries(properties ?? {}).flatMap(([name, child]) => [
    `${prefix}.${name}`,
    ...hintPaths(child, `${prefix}.${name}`),
  ]);
  const branches = [oneOf, anyOf].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  return [
    ...own,
    ...hintPaths(items, `${prefix}[]`),
    ...branches.flatMap((branch) => hintPaths(branch, prefix)),
  ];
}

/** Puts the file's body, visibility and UI hints on the schema entries, where the site config sets none. What matches no
 *  field goes to `warnings`; a collection that does not exist is reported by unmatchedNames. */
export function applySchemaSettings(
  collections: Record<string, CollectionSchema>,
  site: Pick<SiteConfig, 'body' | 'visibility' | 'uiHints'>,
  settings: SiteSettings,
  warnings: string[],
): Record<string, CollectionSchema> {
  // The file's values of one key, for the collections that exist and that the site config says nothing about.
  const own = <K extends 'body' | 'visibility'>(key: K) =>
    Object.fromEntries(
      Object.entries(settings.collections ?? {}).flatMap(([name, entry]) => {
        const value = entry[key];
        return value !== undefined &&
          Object.hasOwn(collections, name) &&
          !Object.hasOwn(site[key] ?? {}, name)
          ? [[name, value] as const]
          : [];
      }),
    );
  let result = applyBodyHints(collections, own('body'), () => {});
  for (const [name, visibility] of Object.entries(own('visibility'))) {
    result = applyVisibility(result, { [name]: visibility }, (message) => {
      const field = typeof visibility === 'object' ? visibility.field : '';
      const schema = result[name]?.schema as
        | { properties?: object }
        | undefined;
      warnings.push(
        settingsWarning(message, field, Object.keys(schema?.properties ?? {})),
      );
    });
  }
  const paths = Object.entries(result).flatMap(([name, entry]) =>
    hintPaths(entry.schema, name),
  );
  for (const [key, hint] of Object.entries(settings.uiHints ?? {})) {
    if (Object.hasOwn(site.uiHints ?? {}, key)) continue;
    const warn = (message: string): void => {
      warnings.push(settingsWarning(message, key, paths));
    };
    try {
      result = applyUiHints(
        result,
        Object.fromEntries([[key, hint as UiHint]]),
        warn,
      );
    } catch (error) {
      // A hint the site config cannot check stops the build; one of the file only warns.
      warnings.push(settingsWarning((error as Error).message));
    }
  }
  return result;
}

/** A data file the settings file may add to the site's documents: JSON or YAML under src/, so never the site's own
 *  configuration such as package.json. */
function isDataFile(root: string, file: string): boolean {
  if (!/^src\/.+\.(json|ya?ml)$/.test(file) || file.includes('\\'))
    return false;
  if (file.split('/').includes('..')) return false;
  try {
    return statSync(path.join(root, file)).isFile();
  } catch {
    // Missing, or not to be looked at. The system's message holds the file's full path, which the browser must not see.
    return false;
  }
}

/** Whether the build's copy of a document has the field `path` (a dotted path): an entry's data in the content store, or a
 *  JSON data file under src/. Undefined when the build holds no copy to look in, or the file does not parse. */
export function hasFieldIn(
  store: DataStore,
  root: string,
  key: string,
  path: string,
): boolean | undefined {
  const data = key.startsWith('data:')
    ? jsonDataOf(root, key.slice('data:'.length))
    : storeDataOf(store, key);
  return data === undefined ? undefined : valueAtPath(data, path) !== undefined;
}

/** The data of a content entry in the store, by its `collection/id` key. */
function storeDataOf(store: DataStore, key: string): unknown {
  const [collection = '', ...id] = key.split('/');
  return store.get(collection)?.get(id.join('/'))?.data;
}

/** The parsed JSON data file `file` (a path under src/), or undefined when it is not one or does not parse. */
function jsonDataOf(root: string, file: string): unknown {
  if (!file.endsWith('.json') || !isDataFile(root, file)) return undefined;
  try {
    return JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  } catch {
    // The build reports a file it cannot read. This check only says it has no copy to look in.
    return undefined;
  }
}

/** The build-time fields of the site config with those the file adds. */
export function buildTimeFieldsWith(
  configured: BuildTimeFields | undefined,
  file: BuildTimeFields | undefined,
  scan: Pick<ProjectScan, 'buildTimeFiles' | 'dataModules'>,
  root: string,
): { fields: BuildTimeFields; warnings: string[] } {
  const fields = new Map(Object.entries(configured ?? {}));
  const warnings: string[] = [];
  const built = new Set(scan.buildTimeFiles.map((name) => `data:${name}`));
  const modules = new Set(scan.dataModules.map((name) => `data:${name}`));
  for (const [key, list] of Object.entries(file ?? {})) {
    const name = `buildTimeFields[${JSON.stringify(key)}]`;
    if (fields.has(key)) {
      warnings.push(inBoth(name));
    } else if (built.has(key)) {
      fields.set(key, ['*']);
      warnings.push(
        settingsWarning(
          `${name} is ignored: the build already reads this file, and a settings file cannot narrow which fields need a build`,
        ),
      );
    } else if (
      !key.startsWith('data:') ||
      modules.has(key) ||
      isDataFile(root, key.slice('data:'.length))
    ) {
      fields.set(key, list);
    } else {
      warnings.push(
        settingsWarning(
          `${name} is ignored: it is not a JSON or YAML file under src/`,
        ),
      );
    }
  }
  return { fields: Object.fromEntries(fields), warnings };
}

/** Whether a route pattern, such as `/blog/[...slug]`, serves `address` (without a trailing slash). */
function serves(pattern: string, address: string): boolean {
  const source = pattern
    .split(/(\/\[\.\.\.[^\]]+\]|\[[^\]]+\])/)
    .map((part) => {
      if (part.startsWith('/[...')) return '(?:/.*)?';
      if (part.startsWith('[')) return '[^/]+';
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}/?$`).test(address);
}

/** A warning for each name in the file that matches nothing in the built site. Data documents that the file itself adds
 *  are checked by buildTimeFieldsWith. */
export function unmatchedNames(
  settings: SiteSettings,
  site: {
    collections: readonly string[];
    documents: readonly string[];
    routes: readonly RouteRecord[];
    /** Whether a document of the build has a field; undefined when the build cannot tell. */
    hasField?: (key: string, field: string) => boolean | undefined;
  },
): string[] {
  const warnings: string[] = [];
  const documents = new Set(site.documents);
  // A folder of data files is listed as a collection too (cms-server's data collections). Only readOnly and hidden reach
  // it: it has no schema, loader or label of its own, and no new document.
  const dataFolders = new Set(
    site.documents.filter((key) => key.startsWith('data:')).map(dataFolderOf),
  );
  const collections = new Set([...site.collections, ...dataFolders]);
  for (const [name, entry] of Object.entries(settings.collections ?? {})) {
    if (!collections.has(name))
      warnings.push(
        settingsWarning(
          `collections.${name} matches no collection`,
          name,
          collections,
        ),
      );
    if (dataFolders.has(name))
      for (const key of Object.keys(entry))
        if (key !== 'readOnly' && key !== 'hidden')
          warnings.push(
            settingsWarning(
              `collections.${name}.${key} has no effect on a folder of data files; only readOnly and hidden work there`,
            ),
          );
  }

  const pages = site.routes.filter((route) => route.type !== 'endpoint');
  const fixed = pages
    .filter((route) => !route.dynamic)
    .map((route) => route.pattern);
  const checkAddress = (key: string, address: string): void => {
    if (!pages.some((route) => serves(route.pattern, address)))
      warnings.push(
        settingsWarning(
          `${key} ${JSON.stringify(address)} matches no page of the site`,
          address,
          fixed,
        ),
      );
  };
  for (const key of Object.keys(settings.documents ?? {}))
    if (!documents.has(key))
      warnings.push(
        settingsWarning(
          `documents[${JSON.stringify(key)}] matches no document`,
          key,
          documents,
        ),
      );
  for (const [address, { document }] of pageEntriesOf(settings)) {
    checkAddress('pages', address);
    if (document !== undefined && !documents.has(document))
      warnings.push(
        settingsWarning(
          `pages[${JSON.stringify(address)}] names ${JSON.stringify(document)}, which is no document`,
          document,
          documents,
        ),
      );
  }
  for (const address of settings.reload ?? []) checkAddress('reload', address);
  for (const key of Object.keys(settings.buildTimeFields ?? {}))
    if (!key.startsWith('data:') && !documents.has(key))
      warnings.push(
        settingsWarning(
          `buildTimeFields[${JSON.stringify(key)}] matches no document`,
          key,
          documents,
        ),
      );
  for (const [name, code] of Object.entries(settings.placeholders ?? {})) {
    const source = codeSourceOf(code.from);
    if (!documents.has(source.key))
      warnings.push(
        settingsWarning(
          `placeholders[${JSON.stringify(name)}] names ${JSON.stringify(source.key)}, which is no document`,
          source.key,
          documents,
        ),
      );
    else if (site.hasField?.(source.key, source.path) === false)
      warnings.push(
        settingsWarning(
          `placeholders[${JSON.stringify(name)}] names ${JSON.stringify(code.from)}, which has no such field`,
        ),
      );
  }
  return warnings;
}
