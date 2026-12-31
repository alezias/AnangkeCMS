# How AnangkeCMS works

A short tour of the design. The two reference pages go deeper: [CMS server](cms-server.md) and [preview render server](preview-render-server.md). The reasons behind each choice are in [decisions](decisions.md).

## Vocabulary

| Term | Meaning | Example |
| --- | --- | --- |
| **Document** | One content entry, identified by `collection/id`, usually stored in one file. Entries of a `file()` loader share one file, so a save rewrites only that entry, and the editor creates and deletes only documents that are files of their own (a glob loader). JSON data files that components import directly are documents too, keyed `data:<path>`. They have no schema, so the editor builds their form from the value: strings, numbers and booleans get their own fields, objects become groups and lists of one kind become lists. A value with no single kind (null, an empty list, mixed kinds) is edited as JSON. | `pages/home` is `src/content/pages/home.json` |
| **Unsaved changes** | Edited data of a document that is not saved yet, held by the editor. | the text in a form field |
| **Changeset** | The documents (and uploaded images) changed since the last publish. | home page, navbar, one new image |
| **Page** | One route of the site, rendered as a whole. | `/`, `/blog/hola` |
| **Region** | An optional marked part of a rendered page that the preview can swap on its own. | header, main content, footer |
| **Overlay** | The documents sent with a render request, which replace the built content for that request only. | `{ "pages/home": { ... } }` |
| **Preview bundle** | The preview build of a site at one code revision: server, client assets, manifest. | `.build/sample-site/` |
| **Preview node** | A running preview bundle: one Node process for the site. | the process on port 4401 |

## The pieces

```text
 one machine
 ┌──────────────────────────────────────────────────────────────────────┐
 │ cms-server (Node)                    preview node (Node, child proc) │
 │  · serves the editor (a static app)   · the site's preview bundle    │
 │  · /api/* (saves, publish, ...)       · read-only, no credentials    │
 │  · starts and supervises the preview  · its own origin and port      │
 │  · builds bundles on code change          ▲                          │
 │        │                                  │ iframe + postMessage     │
 │        ▼                                                             │
 │  the CMS's own clone of your site ── push ──▶ your git remote        │
 └──────────────────────────────────────────────────────────────────────┘
```

- The CMS works on **its own clone** of your site, under `.cms/`. It never touches your working folder.
- The editor and the preview run on **two origins** (for example `cms.localhost:4400` and `preview.localhost:4401`). The previewed page runs the site's own scripts, and on the editor's origin those scripts could call the CMS API with the editor's cookies.
- The preview opens with a short-lived signed token that the CMS puts in the iframe URL. The preview turns it into its own cookie. There is no login form on the preview.
- Site code never runs in the CMS process: the preview renders in a separate process, and builds run in a git worktree with a scrubbed environment. In the [container image](docker.md#the-two-users) both run as a system user of their own.

## Preview rendering

The unit of rendering is the **page**. The preview renders the whole page again with a content overlay, so a component that loads its own data (a navbar, a footer) shows the unsaved changes without any extra wiring.

```text
 editor (unsaved changes)              preview node (read-only)
 ────────────────────────              ────────────────────────
        │ postMessage                    · serves the built pages and assets
        ▼                                · POST /__preview/render
 ┌──────────────── iframe ───────────────┐· getEntry / getCollection read the overlay
 │ site page + bridge                    │
 │  1. gets { documents, media }         │
 │     from the editor ──────────────────┼──▶ renders the whole page with the overlay
 │  3. patches the changed regions,  ◀───┼─── 2. { html, documents, limits, ms }
 │     head, or morphs <body>            │
 └───────────────────────────────────────┘
```

**The overlay.** In preview builds only, a Vite plugin rewrites the site's `astro:content` imports to a shim. The shim re-exports everything and wraps the read functions: when the overlay holds `collection/id`, the entry carries the unsaved changes; otherwise it is the built entry. The overlay lives in `AsyncLocalStorage`, set per request, so concurrent renders never see each other's unsaved changes. Every render also answers with the list of documents the page read, which is how the editor knows which forms belong to the page. It also names [the page's own document and the entries read by name](preview-render-server.md#the-pages-own-document).

**Raw data versus parsed data.** A built entry has been parsed by the collection's Zod schema (defaults applied, `image()` turned into image metadata, `reference()` into `{ collection, id }`). Unsaved changes are the file's raw data. The shim parses them with a copy of the schema that stubs `image()` and `reference()`, then converts those fields.

**Which component renders a URL.** The bundle ships a route manifest. The render route matches the path, calls the page's `getStaticPaths()` with the overlay active (so a renamed slug or a new unsaved entry can be previewed), and renders the page with Astro's container API.

**The bridge.** A small script inside the previewed page sends the editor's unsaved changes to the render route and patches the answer into the live page: a region whose HTML changed is morphed into place, the head is updated, and a change outside any region morphs the body. A morph keeps unchanged nodes, so scroll position and focus survive. The newest edit wins; older answers are dropped. The bridge accepts messages only from the configured editor origin.

**What still needs a rebuild.** Markup, styles, new block types and schema changes are code, so they need a new preview bundle. Content never does: content saved since the last bundle travels in the overlay. Data read at build time (a theme file read by the Astro config, say) takes effect after an update that starts when you save; the editor says so once, above the form. The note appears when the document already holds a value at a listed field, or the listed field is an editable field reached through plain groups and the active branch of a block. Adding a listed key inside a JSON control or an unknown object under "Other fields" may start an update without showing the note; the note is advisory, and the save still starts the update, with the status bar showing the build. A listing inside a list (`blocks[].title`) counts as a change to the whole list: saving any change to that list starts the update.

## Unsaved changes, saving and publishing

```text
  unsaved ──Save──▶ saved ──Publish──▶ published
  (editor)          (the CMS's clone,    (a commit pushed to your remote;
                     not public yet)      your host rebuilds the site)
```

| State | Where it lives | Who sees it |
| --- | --- | --- |
| **Unsaved changes** | editor memory, mirrored to `localStorage` | the editor who made it |
| **Saved** | files in the CMS's clone | the editor, through the preview |
| **Published** | a commit on your remote's branch | the public, after your host rebuilds |

- **Unsaved changes are keyed by document**, with the revision they started from: a hash of the document as loaded. For a standalone file that is a hash of the file's bytes; for an entry of a `file()` collection it is a hash of that entry, not of the shared file.
- **Save sends a changeset, all or nothing.** If any file changed on disk since the unsaved changes began, the save answers `409` with the conflicting documents and writes nothing, and the editor [joins the two changes](cms-editor.md#a-document-changed-elsewhere), asking only for a field both changed. A document that fails schema validation is not saved, and the editor shows the field errors.
- **Writes are atomic per file**, and each format has a codec that keeps what the original file had: key order and indentation for JSON, comments and order for YAML, the frontmatter and the body of Markdown and MDX. A save never converts a document's format.
- **Validation has two levels.** The preview build exports each collection's schema as JSON Schema; the editor uses it for forms and quick checks. Before a save, the CMS asks the preview node to run the real schema, refinements included.
- **Images.** An upload goes to a staging area and moves into the site on save. The path written into the document is relative to the file that holds it, which is what `image()` expects.
- **A saved change can be undone.** The server takes named documents, or all of them, back to the published version in one new commit, or writes nothing. In the editor, the *Saved, not published* drawer has an **Undo** for each document and **Undo all**.
- **Publish** turns the saved changes into **one commit**, with a message that lists the documents, and pushes it without force. The remote is the truth: saved documents are re-applied onto the latest remote, per document, so a developer's unrelated commits are never lost. If someone changed the same document on the remote, the two changes are joined field by field; on a field both changed, the CMS version reaches the site and the commit message names what it overwrote. Before the push, the CMS can build the candidate commit (`publish.buildCheck`) so a change that breaks the site is not pushed.
- **While a publish runs**, a save or an undo answers `409 publish-in-progress` and writes nothing, so the saved state cannot move between the build and the push.

## The API

| Route | Does |
| --- | --- |
| `GET /api/schema` | collections, fields, JSON Schema, the folders of the schema-less `data:` documents, and the site's fixed pages |
| `GET /api/documents` | list documents (of a collection or a `data:` folder), or read one by key |
| `POST /api/media` | upload an image to staging |
| `PUT /api/changes` | save a changeset: `200` new revisions, `409` conflicts, `422` validation errors |
| `GET /api/changes` | saved but unpublished documents |
| `POST /api/changes/undo` | take saved changes back to the published version |
| `POST /api/changes/settle` | keep the saved value of a field both sides changed, or take the other one |
| `POST /api/publish` | commit, re-apply on the remote, push |
| `GET /api/overlay` | the documents that differ from the current preview bundle, sent with every render |

The full contract is in [cms-server.md](cms-server.md).

## Footprint

`cms-server` starts the preview node and keeps it running. The node starts its render workers when someone edits, and stops them after a period with no editing. With no one editing, the CMS server uses about 90 MB of memory and the preview node about 60 MB. While someone edits, the node renders in separate worker processes (in `shared` mode one long-lived worker, in `fresh` mode a new one per render, plus optional warm spares), and the preview grows with the site and its isolation mode: about 0.3 GB for a site that keeps no state between renders (`shared`), and about 0.5 GB, up to 0.8 GB at peak, for one that does (`fresh`). A preview build takes from a few seconds to about a minute, depending on the site; the old preview keeps serving until the new bundle is ready. The build is a separate process that uses about 0.7 GB at its peak on the sample site, on top of the figures above, and more on a larger site. These figures were measured on Windows in December 2026, as memory committed by the processes.
