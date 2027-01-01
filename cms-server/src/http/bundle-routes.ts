// Bundle routes: GET /api/schema, GET /api/documents (a collection
// or one document by key) and GET /api/status. Each one reads the current bundle through the store, and the
// documents' revisions and values from the working copy. No bundle answers 503 (status: 200 with null), and a
// file of the bundle that fails to parse answers 500 with its message, which names the file and the field.
import {
  apiError,
  codeNamesOf,
  codeSourceOf,
  codeTextOf,
  type DocumentBody,
  type DocumentListItem,
  documentName,
  documentsQuerySchema,
  isHidden,
  type NameContext,
  ownText,
  type SchemaBody,
  type StatusAnswerBody,
  valueAtPath,
  visibilityOf,
} from 'cms-contract';
import type { Context, Hono } from 'hono';
import {
  type CollectionSchemaJson,
  hiddenBySettings,
  pageEntriesOf,
} from 'preview-contract';
import {
  type Bundle,
  BundleError,
  type DocumentEntry,
} from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import { type ChangesetRepo, changesetOf } from '../documents/changeset.ts';
import { collectionOf, dataCollectionOf } from '../documents/paths.ts';
import type { FileReads } from '../documents/read.ts';
import { errorOf, revisionOfDocument } from '../documents/revision.ts';
import { standingDocuments } from '../documents/standing.ts';
import { GitError } from '../git/exec.ts';
import type { StatusSource } from '../preview/status.ts';
import {
  collectionsWithSettings,
  documentLabelOf,
  singularOf,
} from '../site/settings.ts';
import { errorJson } from './errors.ts';

/** Registers the bundle routes on `app`. All of them read the bundle through one store; the documents are read from `workingCopy`, the site folder of the working copy. `repo`, when given, lets `GET /api/documents` find the documents that a save created, and leaves out the ones a save deleted. `status`, when given, adds the preview status to GET /api/status. */
export function registerBundleRoutes(
  app: Hono,
  store: BundleStore,
  workingCopy: string,
  repo?: ChangesetRepo,
  status?: StatusSource,
  collections: CmsConfig['collections'] = {},
): void {
  app.get('/api/schema', (c) =>
    withBundle(c, store, (bundle) => {
      const configured = collectionsWithSettings(collections, bundle);
      return c.json({
        collections: [...bundle.collections].map(([name, entry]) => ({
          name,
          ...entry,
          ...newEntryFormatOf(configured, name),
          ...permalinkOf(configured, name),
          ...labelOf(configured, name),
          ...singularOf(collections, bundle, name),
          ...sharedOf(bundle, name),
        })),
        dataCollections: dataCollectionsOf(bundle),
        fixedPages: fixedPagesOf(bundle.routes),
        ...pagesOf(bundle),
        ...fileSettingsOf(bundle),
        ...(bundle.identity.site === undefined
          ? {}
          : { siteUrl: bundle.identity.site }),
        ...(bundle.identity.base === undefined
          ? {}
          : { base: bundle.identity.base }),
      } satisfies SchemaBody);
    }),
  );

  app.get('/api/documents', (c) =>
    withBundle(c, store, (bundle) =>
      documentsAnswer(c, bundle, workingCopy, repo, collections),
    ),
  );

  // The bundle key is as before; the preview status (when given) is added beside it, with or without a bundle.
  app.get('/api/status', async (c) => {
    const extra = status === undefined ? {} : await status.snapshot();
    return withBundle(
      c,
      store,
      ({ identity }) =>
        c.json({
          bundle: {
            bundleId: identity.bundleId,
            siteCommit: identity.siteCommit,
          },
          ...extra,
        } satisfies StatusAnswerBody),
      () => c.json({ bundle: null, ...extra } satisfies StatusAnswerBody),
    );
  });
}

/** Runs `answer` on the current bundle. Without one it runs `missing`, which answers 503 unless a route says otherwise. */
export async function withBundle(
  c: Context,
  store: BundleStore,
  answer: (bundle: Bundle) => Response | Promise<Response>,
  missing: () => Response = () => errorJson(c, apiError('no-bundle', {})),
): Promise<Response> {
  try {
    const bundle = await store.current();
    return bundle === null ? missing() : await answer(bundle);
  } catch (error) {
    if (error instanceof BundleError) {
      return errorJson(
        c,
        apiError('bundle-invalid', { message: error.message }),
      );
    }
    throw error;
  }
}

/**
 * The new-document format the site config names for a collection, as a part of its schema entry. Empty when the config
 * names none: the editor then takes the format from the loader's pattern, as the planner does.
 */
function newEntryFormatOf(
  collections: CmsConfig['collections'],
  name: string,
): {
  readonly newEntryFormat?: CmsConfig['collections'][string]['newEntryFormat'];
} {
  const format = Object.hasOwn(collections, name)
    ? collections[name]?.newEntryFormat
    : undefined;
  return format === undefined ? {} : { newEntryFormat: format };
}

/** The permalink template the site config names for a collection, as a part of its schema entry. Empty when it names none. */
function permalinkOf(
  collections: CmsConfig['collections'],
  name: string,
): { readonly permalink?: string } {
  const template = Object.hasOwn(collections, name)
    ? collections[name]?.permalink
    : undefined;
  return template === undefined ? {} : { permalink: template };
}

/** The label the site config gives a collection, as a part of its schema entry. Empty when it names none: the editor then reads the slug. */
export function labelOf(
  collections: CmsConfig['collections'],
  name: string,
): { readonly label?: string } {
  const label = Object.hasOwn(collections, name)
    ? collections[name]?.label
    : undefined;
  return label === undefined ? {} : { label };
}

/** Whether the settings file says the whole site uses a collection's documents, as a part of its schema entry. Empty when it does not. */
function sharedOf(
  bundle: Pick<Bundle, 'settings'>,
  name: string,
): { readonly shared?: true } {
  const entries = bundle.settings?.settings.collections ?? {};
  return Object.hasOwn(entries, name) && entries[name]?.shared === true
    ? { shared: true }
    : {};
}

/** The settings file's `pages`, as parts of the schema answer: the document and the name of each address. */
function pagesOf({
  settings,
}: Pick<Bundle, 'settings'>): Pick<SchemaBody, 'pages' | 'pageLabels'> {
  const entries = pageEntriesOf(settings?.settings);
  const part = (key: 'document' | 'label') =>
    Object.fromEntries(
      entries.flatMap(([address, entry]) =>
        entry[key] === undefined ? [] : [[address, entry[key]]],
      ),
    );
  const documents = part('document');
  const labels = part('label');
  return {
    ...(settings?.settings.pages === undefined ? {} : { pages: documents }),
    ...(Object.keys(labels).length === 0 ? {} : { pageLabels: labels }),
  };
}

/** What else of the settings file the editor takes, as parts of the schema answer. */
function fileSettingsOf({
  settings,
}: Pick<Bundle, 'settings'>): Pick<
  SchemaBody,
  'documents' | 'hiddenCollections' | 'decimalSign'
> {
  const file = settings?.settings;
  const hidden = hiddenBySettings(file).collections;
  return {
    ...(file?.documents === undefined ? {} : { documents: file.documents }),
    ...(hidden.length === 0 ? {} : { hiddenCollections: hidden }),
    ...(file?.decimalSign === undefined
      ? {}
      : { decimalSign: file.decimalSign }),
  };
}

/** GET /api/documents: `key` (one document) wins over `collection`, which lists a collection. */
async function documentsAnswer(
  c: Context,
  bundle: Bundle,
  workingCopy: string,
  repo: ChangesetRepo | undefined,
  collections: CmsConfig['collections'],
): Promise<Response> {
  const { key, collection } = documentsQuerySchema.parse({
    key: c.req.query('key'),
    collection: c.req.query('collection'),
  });
  if (key !== undefined)
    return documentAnswer(c, bundle, key, workingCopy, repo);
  if (collection === undefined) {
    return errorJson(
      c,
      apiError('missing-query', { message: 'Give a collection or a key.' }),
    );
  }
  if (!bundle.collections.has(collection) && !isDataCollection(collection)) {
    return errorJson(
      c,
      apiError('unknown-collection', {
        message: `The bundle has no collection "${collection}".`,
      }),
    );
  }
  // One memo for the request: a file shared by several entries is read once.
  const reads: FileReads = new Map();
  let listed: DocumentEntry[];
  try {
    listed = await listedDocumentsOf(bundle, workingCopy, repo);
  } catch (error: unknown) {
    // The changes could not be read, so the list cannot tell which documents the saves created or deleted.
    if (!(error instanceof GitError)) throw error;
    return errorJson(
      c,
      apiError('changes-unavailable', { message: error.message }),
    );
  }
  const matching = listed.filter(
    (doc) => collectionOfDocument(doc.key) === collection,
  );
  // A `data:` collection is not in schema.json, so it exists only through its documents.
  if (matching.length === 0 && !bundle.collections.has(collection)) {
    return errorJson(
      c,
      apiError('unknown-collection', {
        message: `The bundle has no collection "${collection}".`,
      }),
    );
  }
  const entry = bundle.collections.get(collection);
  const collectionLabel = labelOf(
    collectionsWithSettings(collections, bundle),
    collection,
  ).label;
  const documents = await Promise.all(
    matching.map((doc) =>
      listItem(workingCopy, doc, reads, {
        label: documentLabelOf(bundle, doc.key),
        collectionLabel,
        entry,
      }),
    ),
  );
  return c.json({ documents } satisfies { documents: DocumentListItem[] });
}

/**
 * The documents a collection list is read from: the bundle's that are still there (standingDocuments), then the ones the
 * saves created (the changeset's createdRecords, one per key), less the ones the changeset deletes. Without a repo there is
 * no changeset, so the bundle's documents alone. Exported for the other routes that read the same documents.
 */
export async function listedDocumentsOf(
  bundle: Bundle,
  workingCopy: string,
  repo: ChangesetRepo | undefined,
): Promise<DocumentEntry[]> {
  if (repo === undefined) return [...bundle.documents.values()];
  const [{ documents, createdRecords }, standing] = await Promise.all([
    changesetOf({ bundle, repo, siteFolder: workingCopy }),
    standingDocuments(bundle.documents.values(), {
      repo,
      siteFolder: workingCopy,
    }),
  ]);
  const deleted = new Set(
    documents
      .filter((document) => document.status === 'deleted')
      .map((document) => document.key),
  );
  return [...standing, ...firstPerKey(createdRecords)].filter(
    (doc) => !deleted.has(doc.key),
  );
}

/**
 * The first record of each key, in the order the changed files come. Two changed files can name one key (the same
 * frontmatter slug), and the key route answers with the first record, so the list shows that one record too.
 */
function firstPerKey(records: readonly DocumentEntry[]): DocumentEntry[] {
  const first = new Map<string, DocumentEntry>();
  for (const record of records) {
    if (!first.has(record.key)) first.set(record.key, record);
  }
  return [...first.values()];
}

/** The collection a document is listed under: its schema collection, or the folder of a `data:` document. */
function collectionOfDocument(key: string): string | undefined {
  return key.startsWith('data:') ? dataCollectionOf(key) : collectionOf(key);
}

/** True for a collection with no entry in schema.json: the folder of a `data:` document (`data:src/config`). */
function isDataCollection(collection: string): boolean {
  return collection.startsWith('data:');
}

/** The folders that hold the bundle's `data:` documents, sorted. The editor lists each with GET /api/documents?collection=. */
function dataCollectionsOf(bundle: Bundle): string[] {
  const names = new Set<string>();
  for (const key of bundle.documents.keys()) {
    const name = dataCollectionOf(key);
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

/**
 * The site's fixed pages: every static `page` route, without the error pages (`404` and `500`, also under a
 * locale prefix), each pattern once, in plain string order (which puts `/` first). A pattern is without base.
 */
function fixedPagesOf(routes: Bundle['routes']): string[] {
  const pages = new Set<string>();
  for (const route of routes) {
    if (route.type !== 'page' || route.dynamic) continue;
    const lastSegment = route.pattern.slice(route.pattern.lastIndexOf('/') + 1);
    if (lastSegment === '404' || lastSegment === '500') continue;
    pages.add(route.pattern);
  }
  return [...pages].sort();
}

/** GET /api/documents?key=: one document with its revision and, when it is editable, its value. A key the bundle lacks, or a document whose file or entry is gone, is 404. A file that does not parse answers 200 with `error` and no value. */
async function documentAnswer(
  c: Context,
  bundle: Bundle,
  key: string,
  workingCopy: string,
  repo: ChangesetRepo | undefined,
): Promise<Response> {
  let document: DocumentEntry | undefined;
  try {
    document = await documentOf(bundle, key, workingCopy, repo);
  } catch (error: unknown) {
    // The changes could not be read, so the key is not known to be absent: a 404 would say it is.
    if (!(error instanceof GitError)) throw error;
    return errorJson(
      c,
      apiError('changes-unavailable', { message: error.message }),
    );
  }
  if (document === undefined) {
    return errorJson(
      c,
      apiError('unknown-document', {
        message: `The bundle has no document "${key}".`,
      }),
    );
  }
  // A read-only document (editable false in the manifest) is not parsed, so it has no value.
  const readable = document.editable !== false;
  const facts = await revisionOfDocument(
    workingCopy,
    document,
    new Map(),
    readable,
  );
  if (facts === null) {
    return errorJson(
      c,
      apiError('document-missing', {
        message: `Document "${key}" is missing from the working copy.`,
      }),
    );
  }
  const editable = readable && facts.value !== undefined;
  const placeholders = editable
    ? await placeholdersOf(bundle, key, workingCopy, repo)
    : undefined;
  const answer: DocumentBody = {
    key,
    file: document.file,
    revision: facts.revision,
    format: document.format,
    editable,
    buildTime: document.buildTime,
    buildTimeFields: document.buildTimeFields,
    ...(editable ? { value: facts.value } : {}),
    ...(facts.error === undefined ? {} : { error: errorOf(facts.error) }),
    ...(placeholders === undefined ? {} : { placeholders }),
  };
  return c.json(answer);
}

/** The text of each description in a schema entry, at any depth: the help texts of its fields, its blocks and its root. */
function descriptionsOf(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(descriptionsOf);
  if (!isRecord(node)) return [];
  return Object.entries(node).flatMap(([name, child]) =>
    name === 'description' && typeof child === 'string'
      ? [child]
      : descriptionsOf(child),
  );
}

/**
 * The codes of the settings file that the help texts of a document's collection name, each with the document and field its
 * value is read from (`from`) and the text it draws as, when that value is text or a number. Undefined when no help text
 * names a declared code, so a document is read for its codes only when a code is named.
 */
async function placeholdersOf(
  bundle: Bundle,
  key: string,
  workingCopy: string,
  repo: ChangesetRepo | undefined,
): Promise<DocumentBody['placeholders']> {
  const collection = collectionOf(key);
  const schema =
    collection === undefined ? undefined : bundle.collections.get(collection);
  const named = new Set(descriptionsOf(schema).flatMap(codeNamesOf));
  const codes = Object.entries(
    bundle.settings?.settings.placeholders ?? {},
  ).filter(([name]) => named.has(name));
  if (codes.length === 0) return undefined;
  // One memo for the answer: a file that two codes read is read once.
  const reads: FileReads = new Map();
  return Object.fromEntries(
    await Promise.all(
      codes.map(async ([name, { from }]) => {
        try {
          const source = codeSourceOf(from);
          const document = await documentOf(
            bundle,
            source.key,
            workingCopy,
            repo,
          );
          if (document === undefined) return [name, { from }] as const;
          const facts = await revisionOfDocument(
            workingCopy,
            document,
            reads,
            true,
          );
          const text = codeTextOf(
            valueAtPath(fieldsOf(facts?.value, document.format), source.path),
          );
          return [
            name,
            text === undefined ? { from } : { from, text },
          ] as const;
        } catch {
          // A source that cannot be read (git fails, a file is unreadable) leaves its code as it is written: the document
          // it appears in still opens.
          return [name, { from }] as const;
        }
      }),
    ),
  );
}

/** The entry of a key: the bundle's unless it was removed, or else the one an earlier save created (the changeset's createdRecords). Undefined when neither has it. */
async function documentOf(
  bundle: Bundle,
  key: string,
  workingCopy: string,
  repo: ChangesetRepo | undefined,
): Promise<DocumentEntry | undefined> {
  const listed = bundle.documents.get(key);
  if (repo === undefined) return listed;
  if (listed !== undefined) {
    const [standing] = await standingDocuments([listed], {
      repo,
      siteFolder: workingCopy,
    });
    return standing;
  }
  const { createdRecords } = await changesetOf({
    bundle,
    repo,
    siteFolder: workingCopy,
  });
  return createdRecords.find((record) => record.key === key);
}

/** One list item. The revision and error come from the working copy. The title is the display name and is always set: a document with no value (unreadable, or read-only) is named by its id. A `data:` document has no schema, so its file name, made readable, is its title. `hidden` is set when the collection's switch takes the document off the site, read from its value; a document with no value has no flag. */
async function listItem(
  workingCopy: string,
  document: DocumentEntry,
  reads: FileReads,
  context: NameContext & {
    readonly entry: CollectionSchemaJson | undefined;
  },
): Promise<DocumentListItem> {
  const { key, file, format, buildTime, buildTimeFields } = document;
  const editable = document.editable !== false;
  const facts = await revisionOfDocument(
    workingCopy,
    document,
    reads,
    editable,
  );
  const data = fieldsOf(facts?.value, format);
  const rule =
    facts?.value === undefined ? undefined : visibilityOf(context.entry, data);
  const title = documentName(key, data, context);
  const own = ownText(key, data, context.entry);
  return {
    key,
    file,
    revision: facts === null ? null : facts.revision,
    format,
    editable,
    buildTime,
    buildTimeFields,
    title,
    ...(own === undefined || own === title ? {} : { writtenTitle: own }),
    ...(facts === null || facts.error !== undefined ? { error: true } : {}),
    ...(rule !== undefined && isHidden(rule, data) ? { hidden: true } : {}),
  };
}

/** The fields a document's name is read from: a Markdown or MDX document keeps them under `data`. */
function fieldsOf(value: unknown, format: DocumentEntry['format']): unknown {
  return (format === 'md' || format === 'mdx') && isRecord(value)
    ? value.data
    : value;
}

/** True for a plain object: not null and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
