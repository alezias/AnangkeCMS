// What cms-server takes from a site's settings file (anangke.json), as the build wrote it to the bundle. The file is the
// site's own, so it only fills what cms.config.ts leaves open: where both say something, cms.config.ts wins.
import { type SiteSettings, settingsWarning } from 'preview-contract';
import type { Bundle } from '../bundle/read.ts';
import type { CmsConfig } from '../config/schema.ts';

type Collections = CmsConfig['collections'];
type FileEntry = NonNullable<SiteSettings['collections']>[string];

/** The keys of a collection that both files can set. */
const SHARED_KEYS = ['label', 'permalink', 'newEntryFormat'] as const;

/** A file's entry in the form of the config's: the editor's one label is the name for many, and `permalink: false`
 *  (no page of its own) is no permalink. */
function asConfigEntry(entry: FileEntry): Collections[string] {
  const label =
    typeof entry.label === 'string' ? entry.label : entry.label?.many;
  const { permalink, newEntryFormat } = entry;
  return {
    ...(label === undefined ? {} : { label }),
    ...(typeof permalink === 'string' ? { permalink } : {}),
    ...(newEntryFormat === undefined ? {} : { newEntryFormat }),
  };
}

/** The config's collections with the settings file's added, field by field. */
export function collectionsWithSettings(
  configured: Collections,
  { settings }: Pick<Bundle, 'settings'>,
): Collections {
  const merged = new Map(Object.entries(configured));
  for (const [name, entry] of Object.entries(
    settings?.settings.collections ?? {},
  ))
    merged.set(name, { ...asConfigEntry(entry), ...merged.get(name) });
  return Object.fromEntries(merged);
}

/** The settings file's name for one document of a collection, as a part of its schema entry. Empty when it names none, or
 *  when cms.config.ts names the collection itself, which wins. */
export function singularOf(
  configured: Collections,
  { settings }: Pick<Bundle, 'settings'>,
  name: string,
): { readonly singular?: string } {
  if (Object.hasOwn(configured, name) && configured[name]?.label !== undefined)
    return {};
  const entries = settings?.settings.collections ?? {};
  const label = Object.hasOwn(entries, name) ? entries[name]?.label : undefined;
  return typeof label === 'object' && label.one !== undefined
    ? { singular: label.one }
    : {};
}

/** The settings file's name for one document, undefined when it gives none. */
export function documentLabelOf(
  { settings }: Pick<Bundle, 'settings'>,
  key: string,
): string | undefined {
  const documents = settings?.settings.documents ?? {};
  return Object.hasOwn(documents, key) ? documents[key]?.label : undefined;
}

/** A warning for each setting that the file and cms.config.ts both have. */
export function settingsOverridden(
  configured: Collections,
  settings: SiteSettings,
): string[] {
  const byName = new Map(Object.entries(configured));
  return Object.entries(settings.collections ?? {}).flatMap(([name, entry]) =>
    SHARED_KEYS.filter(
      (key) =>
        entry[key] !== undefined && byName.get(name)?.[key] !== undefined,
    ).map((key) =>
      settingsWarning(
        `collections.${name}.${key} is also set in cms.config.ts, which wins`,
      ),
    ),
  );
}
