// The 200 and 201 answers of the CMS API. One schema per route; the error answers are in errors.ts.
import { z } from 'zod';
import type { ApiError } from './errors.ts';
import {
  documentEntrySchema,
  documentErrorSchema,
  documentFormatSchema,
  mediaFormatSchema,
  mediaInfoSchema,
  openFieldSchema,
  pathSegmentSchema,
  renamedDocumentSchema,
  visibilitySchema,
} from './shapes.ts';

// GET /api/schema: the collections of the bundle, each with its name beside its schema.json entry, and the
// schema-less `data:` collections beside them.
const loaderInfoSchema = z.object({
  kind: z.enum(['glob', 'file']),
  pattern: z.string(),
  base: z.string().optional(),
  customId: z.literal(true).optional(),
});

export const schemaAnswerSchema = z.object({
  collections: z
    .array(
      z.object({
        name: z.string(),
        loader: loaderInfoSchema.optional(),
        schema: z.record(z.string(), z.unknown()).optional(),
        error: z.string().optional(),
        readOnly: z.boolean().optional(),
        // Set for a collection whose files are a fixed set: its documents are edited, not created or deleted; additive.
        fixed: z.boolean().optional(),
        // Whether the page shows the Markdown body; additive, so an answer of an older server still parses.
        body: z.enum(['shown', 'hidden']).optional(),
        // The site config's say on the switch that hides a document; additive.
        visibility: visibilitySchema.optional(),
        // The format a new document of this collection is written in, when the site config names one; additive.
        newEntryFormat: z.enum(['json', 'md', 'mdx', 'yaml']).optional(),
        // The page of a document, as a path with `{id}` for the document id, when the site config names one; additive.
        permalink: z.string().optional(),
        // The name the site config gives the collection; additive, so an answer of an older server still parses.
        label: z.string().optional(),
        // The settings file's name for one of the collection's documents; additive.
        singular: z.string().optional(),
        // The settings file says the whole site uses the collection's documents; additive, so an answer of an older server still parses.
        shared: z.boolean().optional(),
      }),
    )
    .readonly(),
  // The schema-less collections, additive: the folders of the bundle's `data:` documents (`data:src/config`).
  // They have no entry in schema.json, so they are listed here and their documents with
  // GET /api/documents?collection=<name>. Optional, so an answer of an older server still parses.
  dataCollections: z.array(z.string()).readonly().optional(),
  // The site's fixed pages, as their route patterns without base (for example `/contact`), with `/` first and the error pages left
  // out. Optional, so an answer of an older server still parses.
  fixedPages: z.array(z.string()).readonly().optional(),
  // The settings file's `pages`: each address, without the site's base, to the key of the document it shows. Optional, so an
  // answer of an older server still parses.
  pages: z.record(z.string(), z.string()).optional(),
  // The settings file's own names of pages, by address without the base; additive.
  pageLabels: z.record(z.string(), z.string()).optional(),
  // The settings file's `documents`, in the order it gives them: a document's name, and whether it is kept out of the
  // editor. Additive.
  documents: z
    .record(
      z.string(),
      z.object({
        label: z.string().optional(),
        hidden: z.boolean().optional(),
      }),
    )
    .optional(),
  // The collections and folders of data files the settings file keeps out of the editor; additive.
  hiddenCollections: z.array(z.string()).readonly().optional(),
  // The sign the site's pages write decimals with; additive.
  decimalSign: z.enum(['.', ',']).optional(),
  /** The address the live site is served at, only when the site names one. */
  siteUrl: z.string().optional(),
  /** The site's `base`, only for a site that is not at the root. The preview's addresses carry it. */
  base: z.string().optional(),
});

export type SchemaBody = z.infer<typeof schemaAnswerSchema>;

// GET /api/documents?collection=: the list items.
export const documentListItemSchema = z.object({
  key: z.string(),
  file: z.string().optional(),
  revision: z.string().nullable(),
  format: documentFormatSchema,
  editable: z.boolean(),
  buildTime: z.boolean(),
  buildTimeFields: z.array(z.string()).readonly().optional(),
  title: z.string(),
  // The document's own text as written, only when the name shown differs from it (a label, or Markdown marks left out), so
  // that a search finds it too; additive.
  writtenTitle: z.string().optional(),
  error: z.literal(true).optional(),
  /** Set only when the document's switch is off, so the site does not show it. */
  hidden: z.literal(true).optional(),
});

export const documentListAnswerSchema = z.object({
  documents: z.array(documentListItemSchema).readonly(),
});

export type DocumentListBody = z.infer<typeof documentListAnswerSchema>;
export type DocumentListItem = z.infer<typeof documentListItemSchema>;

// GET /api/documents?key=: one document, with its value when it is editable.
export const documentAnswerSchema = z.object({
  key: z.string(),
  file: z.string().optional(),
  value: z.unknown().optional(),
  revision: z.string().nullable(),
  format: documentFormatSchema,
  editable: z.boolean(),
  buildTime: z.boolean(),
  buildTimeFields: z.array(z.string()).readonly().optional(),
  error: documentErrorSchema.optional(),
  // The settings file's codes that this document's help texts name, each with the document and field its value is read from
  // (`from`) and the text it draws as, when that value is text or a number; additive.
  placeholders: z
    .record(
      z.string(),
      z.object({ from: z.string(), text: z.string().optional() }),
    )
    .optional(),
});

export type DocumentBody = z.infer<typeof documentAnswerSchema>;

// GET /api/status: the bundle, and beside it the preview status (preview/status.ts). Without a status source only `bundle`.
export const publishStateSchema = z.enum(['idle', 'publishing', 'failed']);

export const statusBodySchema = z.object({
  builder: z.enum(['on', 'off']),
  build: z.object({
    state: z.enum(['off', 'idle', 'building', 'failed']),
    error: z.string().nullable(),
    // The address of the page that broke in the last failed build, when its log names it (a URL path), or null. Additive.
    page: z.string().nullable().optional(),
    failedCommit: z.string().nullable(),
  }),
  node: z.object({
    state: z.enum(['stopped', 'starting', 'ready', 'restarting', 'failed']),
    bundleId: z.string().nullable(),
    error: z.string().nullable(),
  }),
  lastSync: z.string().nullable(),
  syncError: z.string().nullable(),
  renamed: z.array(renamedDocumentSchema).readonly(),
  changesetSize: z.number().nullable(),
  // The documents of the changeset whose saved change replaced an upstream change (their `CMS-Overwrote` trailers). A sync
  // can set one without changing the size, so the editor compares this count too.
  overwrittenSize: z.number().nullable(),
  publish: z.object({
    state: publishStateSchema,
    error: z.string().nullable(),
  }),
  // The backup of the saved work on the remote, in hosted mode; absent otherwise. `pending` while a push is owed,
  // `failed` after one did not land. `since` is when the state began. Additive.
  backup: z
    .object({
      state: z.enum(['ok', 'pending', 'failed']),
      since: z.string(),
    })
    .optional(),
  // The render isolation mode the preview runs in: the mode the node last rendered in (`fresh` or `shared`), or
  // `auto (checking)` while `auto` has not decided yet. Until the first answer of the node it is the configured mode.
  renderMode: z.enum(['fresh', 'shared', 'auto (checking)']),
  // The warm spares the preview keeps, after its memory cap (the node's own answer), or null until it has answered.
  renderSpares: z.number().int().min(0).max(2).nullable(),
  errors: z.object({
    protocolMismatch: z.string().nullable(),
    // The origin tip that does not build, its first error (the shape of PublishFailure's firstError) and the address of
    // its page when its log names it (a URL path, or null), or null.
    upstreamBuildFailed: z
      .object({
        sha: z.string(),
        firstError: z.string(),
        page: z.string().nullable().optional(),
      })
      .nullable(),
    swap: z.string().nullable(),
  }),
});

export type StatusBody = z.infer<typeof statusBodySchema>;

export const statusAnswerSchema = statusBodySchema.partial().extend({
  bundle: z
    .object({
      bundleId: z.string(),
      siteCommit: z.string().nullable(),
    })
    .nullable(),
});

export type StatusAnswerBody = z.infer<typeof statusAnswerSchema>;

// GET /api/site: the site's name, the preview origin, the render isolation settings of the site config and the versions
// Without the `ui` hints (they stay in GET /api/schema). The effective mode is in GET /api/status.
export const versionsSchema = z.object({
  avc: z.string(),
  protocol: z.number().int().positive(),
  astro: z.string().nullable(),
  node: z.string(),
});

export type VersionsBody = z.infer<typeof versionsSchema>;

export const renderIsolationSchema = z.object({
  mode: z.enum(['fresh', 'shared', 'auto']),
  spares: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  // The editing session ends after this many minutes with no render or warm call, and the render workers exit.
  idleMinutes: z.number().positive(),
});

export type RenderIsolationBody = z.infer<typeof renderIsolationSchema>;

export const siteAnswerSchema = z.object({
  site: z.string(),
  previewOrigin: z.string(),
  renderIsolation: renderIsolationSchema,
  versions: versionsSchema,
  // The pages the site marks to reload instead of patch (the `reload` list of the site config). The editor
  // reads them to use a longer pause before it sends a draft on such a page.
  reloadPaths: z.array(z.string()),
  // The name of who is signed in. Absent from a server that has no sign-in.
  signedIn: z.object({ name: z.string() }).optional(),
});

export type SiteBody = z.infer<typeof siteAnswerSchema>;

// GET /api/diagnostics: what a problem report needs, and no content and no secrets. Every path in it is relative to the
// site, and the remote has no credentials or query. `errors.build` is the first line of the build's
// error, and `errors.buildPage` the address of the page that broke beside it, when its log names one; the other errors
// are the status fields as they are.
export const diagnosticsAnswerSchema = z.object({
  site: z.string(),
  versions: versionsSchema,
  os: z.object({
    platform: z.string(),
    release: z.string(),
    arch: z.string(),
  }),
  remote: z.string(),
  bundle: z
    .object({
      bundleId: z.string(),
      siteCommit: z.string().nullable(),
      protocolVersion: z.number().int().positive(),
      schemaVersion: z.number().int().positive().nullable(),
      astroVersion: z.string(),
      builtAt: z.string(),
    })
    .nullable(),
  build: z.object({
    builder: statusBodySchema.shape.builder,
    state: statusBodySchema.shape.build.shape.state,
    failedCommit: z.string().nullable(),
  }),
  sync: z.object({ lastSync: z.string().nullable() }),
  publish: z.object({ state: publishStateSchema }),
  // The render isolation the site config sets (mode, spares, idle minutes) and the mode the preview last rendered in.
  renderIsolation: renderIsolationSchema,
  renderMode: statusBodySchema.shape.renderMode,
  renderSpares: statusBodySchema.shape.renderSpares,
  errors: z.object({
    build: z.string().nullable(),
    buildPage: z.string().nullable(),
    sync: z.string().nullable(),
    publish: z.string().nullable(),
    swap: z.string().nullable(),
    protocolMismatch: z.string().nullable(),
    upstreamBuildFailed:
      statusBodySchema.shape.errors.shape.upstreamBuildFailed,
  }),
});

export type DiagnosticsBody = z.infer<typeof diagnosticsAnswerSchema>;

// GET /api/changes: the documents that differ from the merge base, the documents cms/work created, and the broken shared files.
export const changedDocumentSchema = z.object({
  key: z.string(),
  status: z.enum(['created', 'modified', 'deleted']),
  baseRevision: z.string().nullable(),
  /** The revision in the working copy now, null when deleted: what an undo is sent with. */
  revision: z.string().nullable(),
  value: z.unknown().optional(),
  overwritten: z.string().optional(),
  // The fields of an overwritten document that a person can still answer; additive.
  open: z.array(openFieldSchema).readonly().optional(),
  error: documentErrorSchema.optional(),
});

export type ChangedDocument = z.infer<typeof changedDocumentSchema>;

export const changesAnswerSchema = z.object({
  documents: z.array(changedDocumentSchema).readonly(),
  createdRecords: z.array(documentEntrySchema).readonly(),
  fileErrors: z
    .array(z.object({ path: z.string(), error: documentErrorSchema }))
    .readonly(),
});

export type ChangesBody = z.infer<typeof changesAnswerSchema>;

// PUT /api/changes, 200: the revisions after the commit, the warnings (never blocking) and whether a rebuild was asked.
export const saveWarningSchema = z.object({
  key: z.string(),
  path: z.array(pathSegmentSchema).readonly(),
  code: z.string(),
});

export const saveAnswerSchema = z.object({
  revisions: z.record(z.string(), z.string()),
  warnings: z.array(saveWarningSchema).readonly(),
  rebuild: z.boolean(),
});

export type SaveBody = z.infer<typeof saveAnswerSchema>;
export type SaveWarning = z.infer<typeof saveWarningSchema>;

// POST /api/changes/undo, 200: whether a rebuild was asked.
export const undoAnswerSchema = z.object({ rebuild: z.boolean() });

export type UndoBody = z.infer<typeof undoAnswerSchema>;

// GET /api/overlay: the working copy against the bundle, in the render request's shape (preview-contract's RenderRequest).
export const overlayAnswerSchema = z.object({
  documents: z.record(z.string(), z.unknown()),
  media: z.record(z.string(), mediaInfoSchema),
  // The file of each document the build lacks that is not at the usual one.
  files: z.record(z.string(), z.string()).optional(),
});

// The overlay answer mirrors preview-contract's RenderRequest, so it carries the request's additive flags. `probe` and
// `base` are named explicitly (not inferred from the schema): the overlay never sends them, and zod's `.optional()`
// infers `?: T | undefined`, which exactOptionalPropertyTypes reads as wider than the request's `?: T`.
export type OverlayBody = {
  documents: Record<string, unknown>;
  media: Record<string, z.infer<typeof mediaInfoSchema>>;
  files?: Record<string, string> | undefined;
  probe?:
    | true
    | { json?: false; exclude?: Record<string, (string | number)[][]> };
  base?: string;
};

// GET /api/preview-url: the iframe URL with a fresh token, and the preview origin.
export const previewUrlAnswerSchema = z.object({
  url: z.string(),
  origin: z.string(),
});

export type PreviewUrlBody = z.infer<typeof previewUrlAnswerSchema>;

// POST /api/publish, 200. `commit` is null when nothing differed from upstream. `buildCheckSkipped` is set when the build
// check was skipped because the upstream code does not build.
export const publishAnswerSchema = z.object({
  commit: z.string().nullable(),
  overwritten: z
    .array(z.object({ key: z.string(), commit: z.string() }))
    .readonly(),
  renamed: z.array(renamedDocumentSchema).readonly(),
  buildCheckSkipped: z.literal('upstream-broken').optional(),
});

export type PublishBody = z.infer<typeof publishAnswerSchema>;

// What POST /api/publish answers: 200 with the body, or an error of the table. The server's publish and its
// route share this type (moved here from sync/publish.ts).
export type PublishAnswer =
  | { readonly status: 200; readonly body: PublishBody }
  | ApiError;

// POST /api/media, 201: the staged image, its id, its URL on the CMS origin and its measures. With
// `?for=public&name=<file name>&current=<the field's value>`, also `path`: the public path a public image field takes.
export const mediaAnswerSchema = z.object({
  id: z.string(),
  url: z.string(),
  width: z.number(),
  height: z.number(),
  format: mediaFormatSchema,
  path: z.string().optional(),
});

export type MediaBody = z.infer<typeof mediaAnswerSchema>;

// GET /api/media/public: the image files under the site's `public/` folder, a live listing and not a bundle field.
// `path` is the URL the site serves the file at, percent-encoded, in the form of the `current` query (with the site's
// base when that value has it), so a choice writes it as it is; `size` is in bytes. `truncated` is set when the cap
// cut the list.
export const publicMediaFileSchema = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
});

export const publicMediaAnswerSchema = z.object({
  files: z.array(publicMediaFileSchema).readonly(),
  truncated: z.boolean(),
});

export type PublicMediaBody = z.infer<typeof publicMediaAnswerSchema>;
export type PublicMediaFile = z.infer<typeof publicMediaFileSchema>;

// GET /api/media/source?document=: the image files under the site's `src/` folder that an `image()` field can name, a
// live listing and not a bundle field. `file` is the path from the site folder. `path` is what a field of the document
// writes to name it. `media` is given for a
// file the bundle does not hold: the preview needs it to show a draft that names the file. `truncated` is set when the
// cap cut the list.
export const sourceMediaFileSchema = z.object({
  file: z.string(),
  path: z.string(),
  media: z
    .object({
      url: z.string(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      format: z.string(),
    })
    .optional(),
});

export const sourceMediaAnswerSchema = z.object({
  files: z.array(sourceMediaFileSchema).readonly(),
  truncated: z.boolean(),
});

export type SourceMediaBody = z.infer<typeof sourceMediaAnswerSchema>;
export type SourceMediaFile = z.infer<typeof sourceMediaFileSchema>;

// GET /api/media/usage: each image file under the site's `src/` and `public/` folders, with the fields that name it, and
// the documents that could not be read in full. `file` is the path from the site folder. `path` is the field's path in the
// document's data (the frontmatter of a Markdown or MDX document). An image with no `usedBy` entry is named by no field
// that was read.
export const mediaUsageAnswerSchema = z.object({
  images: z
    .array(
      z.object({
        file: z.string(),
        usedBy: z
          .array(
            z.object({
              document: z.string(),
              path: z.array(pathSegmentSchema).readonly(),
            }),
          )
          .readonly(),
      }),
    )
    .readonly(),
  unread: z
    .array(
      z.object({
        document: z.string(),
        reason: z.enum([
          'parse-error',
          'unreadable',
          'no-schema',
          'unresolved-image',
        ]),
      }),
    )
    .readonly(),
  /** False when files that differ from the commit of the bundle may hold uses that were not counted. */
  complete: z.boolean(),
});

export type MediaUsageBody = z.infer<typeof mediaUsageAnswerSchema>;

// GET /api/documents/usage?key=: the places that name a document, each a field of another document that points at it. `path`
// is the field's path as the editor opens it (a Markdown or MDX document's fields are under `data`). The editor names each
// place from the field's document and its tree, so the answer carries no labels of its own.
export const documentUsageAnswerSchema = z.object({
  places: z
    .array(
      z.object({
        document: z.string(),
        title: z.string(),
        path: z.array(pathSegmentSchema).readonly(),
      }),
    )
    .readonly(),
});

export type DocumentUsageBody = z.infer<typeof documentUsageAnswerSchema>;

// GET /api/documents/page?key=: the page of the site that shows a document. `none`: the site's pages were looked at and none
// shows it. The other two say it is not known: `pending`, the preview is still finding out, so a later request may know;
// `unknown`, the preview cannot tell with the build it has. A plain union: a discriminated one adds its own class of zod to
// the editor's bundle, some 500 bytes, and takes the same answers.
export const documentPageAnswerSchema = z.union([
  // The path is without the site's base, as a permalink is. `own`: it is the document's own page, not one that only shows
  // it or that belongs to a document that names it.
  z.object({
    state: z.literal('page'),
    path: z.string(),
    own: z.literal(true).optional(),
  }),
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('unknown') }),
]);

export type DocumentPageBody = z.infer<typeof documentPageAnswerSchema>;

// GET /api/documents/page-kinds: the collections with an entry that has a page of its own, as far as the preview knows.
// `pending`: it is still finding out, so a later request may name more.
export const pageKindsAnswerSchema = z.object({
  collections: z.array(z.string()),
  pending: z.literal(true).optional(),
});

export type PageKindsBody = z.infer<typeof pageKindsAnswerSchema>;

// POST /api/documents/page-address: where the site would show a document that is not saved yet.
export const draftPageRequestSchema = z.object({
  key: z.string().min(1),
  value: z.record(z.string(), z.unknown()),
  // The file the document will have, when it is not the usual one of its id.
  file: z.string().optional(),
});

// `path`: without the site's base, as a permalink is. `errors`: the fields that keep the site from reading the draft.
// Neither: no page shows it.
export const draftPageAnswerSchema = z.object({
  path: z.string().optional(),
  errors: z.array(z.array(pathSegmentSchema)).optional(),
});

export type DraftPageBody = z.infer<typeof draftPageAnswerSchema>;
