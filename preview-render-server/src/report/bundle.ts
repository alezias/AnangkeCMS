// What the report reads from a built bundle's manifest folder. Every file is parsed with its schema, not cast.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  bundleJsonSchema,
  type CollectionSchemaJson,
  type DocumentRecord,
  documentRecordSchema,
  type RouteRecord,
  routeRecordSchema,
  SETTINGS_MANIFEST,
  type SettingsManifest,
  schemaJsonSchema,
  settingsManifestSchema,
} from 'preview-contract';

export interface BundleFacts {
  bundleId: string;
  siteCommit: string | null;
  base: string;
  routes: RouteRecord[];
  documents: DocumentRecord[];
  /** schema.json: the content collections. Empty for a bundle that wrote none. */
  collections: Record<string, CollectionSchemaJson>;
  /** settings.json: undefined for a site with no settings file. */
  settings: SettingsManifest | undefined;
}

function readJson<T>(
  dir: string,
  name: string,
  schema: { parse(value: unknown): T },
): T | undefined {
  let text: string;
  try {
    text = readFileSync(path.join(dir, name), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return schema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(
      `${name} of the bundle cannot be read: ${(error as Error).message}`,
    );
  }
}

/** The facts of the bundle in `bundleDir`. Throws when it is no built bundle. */
export function readBundle(bundleDir: string): BundleFacts {
  const dir = path.join(bundleDir, 'manifest');
  const bundle = readJson(dir, 'bundle.json', bundleJsonSchema);
  const documents = readJson(
    dir,
    'documents.json',
    documentRecordSchema.array(),
  );
  const routes = readJson(dir, 'routes.json', routeRecordSchema.array());
  if (!bundle || !documents || !routes) {
    throw new Error(
      `${bundleDir} is not a built preview bundle: bundle.json, documents.json and routes.json are needed. Build the preview first.`,
    );
  }
  return {
    bundleId: bundle.bundleId,
    siteCommit: bundle.siteCommit,
    base: bundle.base ?? '/',
    routes,
    // The parsed optional fields are typed `| undefined`, which the record type refuses.
    documents: documents as DocumentRecord[],
    collections: readJson(dir, 'schema.json', schemaJsonSchema) ?? {},
    settings: readJson(dir, SETTINGS_MANIFEST, settingsManifestSchema),
  };
}
