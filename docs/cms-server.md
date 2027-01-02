# How cms-server works (system view)

Covers `cms-server/` and `cms-contract/`. It is the companion of [preview-render-server.md](preview-render-server.md): that file explains the renderer, this one explains the process that owns the git repo, the saves, the publish and the preview node's life. The reasons behind it are in [how it works](how-it-works.md) and [decisions](decisions.md). To start it on a site, read [run the CMS on your own site](own-site.md).

Each statement here was checked against the code on 2026-12-04. Where this file and the code disagree, the code is right: fix this file.

## In one sentence

One Node process, single tenant, serves the built editor and a JSON API on the CMS origin, keeps a git clone of the site's remote, saves each change as a local commit, publishes the saved changes as one commit on the remote, and runs the preview node (the renderer) as a child process that it builds, swaps and supervises.

## The processes

```text
  BROWSER                                CMS HOST (one machine)
  ─────────────────────                  ────────────────────────────────────────────────────────────
                                          cms-server  (Node, Hono)            127.0.0.1:<origins.cms port>
  editor tab ──── origins.cms ──────────▶  /, /editor/       the built editor (page and hashed files)
   (served by cms-server)                  /api/*            schema, documents, changes, media,
        │                                                    overlay, preview-url, status, publish
        │                                  /media/staging/*  uploaded images, until a save moves them
        │                                       │
        │                                       │ git (CLI, no shell)          ┌───────────────────┐
        │                                       ├──────────────────────────────▶│ the site's remote │
        │                                       │ fetch, push (never forced)    │ (GitHub, a bare   │
        │                                       │                              │  repo in tests)   │
        │                                       │                              └───────────────────┘
        │                                       │ spawn, restart, swap
        │                                       ▼
        │                                  preview node  (child process)       127.0.0.1:<origins.preview port>
        └─ iframe ─ origins.preview ─────▶  front server: token → cookie, CSP, gate
              (the bridge talks to the        then the Astro Node adapter: pages, /_astro, /__preview/*
               editor with postMessage)       cms-server calls /__preview/validate, /warm and
                                             /addresses with a bearer secret

  .cms/<site>/  (next to cms.config.ts, gitignored)
  ├─ repo/            the clone. Local branch `cms/work` holds the saves
  ├─ worktrees/       one git worktree per build; builds never run on `repo/`
  ├─ bundles/<id>/    one built preview site per build (+ `<id>-regions/`, generated wrappers)
  ├─ logs/<id>.log    the full log of each build
  ├─ staging/         uploaded images, until a save moves them into the site
  ├─ media.json       image metadata cache
  ├─ state.json       which bundle serves (`current`) and the last good one (`lastGood`)
  ├─ secrets.json     the preview secrets, when they are not in the environment
  ├─ auth.db          accounts and sessions (SQLite), only when `AUTH_MODE` is set; no session id or link, only hashes
  └─ no-hooks/        an empty hooks folder: git runs none of the repo's hooks
```

Two origins, on purpose. Cookies ignore the port, so `origins.cms` and `origins.preview` should be two host names (`cms.localhost` and `preview.localhost`); start-up logs a warning when they share a host. The preview frames only `origins.cms` (its `frame-ancestors`), and `cms-server` accepts only a `Host` of its own (below).

## The code

```text
cms-server/src/
├─ main.ts, run.ts       start-up: config, clone, builds, the node, the poll loop, the server (run.ts wires every dependency once)
├─ stop.ts               the order of the stop and its limit
├─ server.ts             the HTTP listener on 127.0.0.1, or on every address when `AUTH_MODE` is set; answers 500 `internal_error` for what no route caught
├─ config/               cms.config.ts schema (Zod, strict) and loader
├─ http/                 the only place that imports Hono: one file per route group, plus guards and the editor page routes
├─ auth/                 accounts, sessions, sign-in links and the OpenID Connect client (`oidc.ts`, with `openid-client`): the store, the words of the pages, the command that prints a link. Off unless `AUTH_MODE` is set
├─ editor/               reads the built editor (`cms-editor/dist/`); `http/` serves it at `/` and `/editor/`
├─ diagnostics/          GET /api/diagnostics: the report, its redaction (by value, paths relative to the site) and the remote's URL
├─ site/                 the versions GET /api/site and the diagnostics report: the CMS, the protocol, the site's Astro, Node
├─ bundle/               reads a bundle's manifests (`documents.json`, `schema.json`, `bundle.json`); the bundle store
├─ documents/            reading documents, revisions, the changeset, the overlay, write plans, re-apply
├─ codecs/               JSON, YAML, Markdown and MDX codecs; `file()` entries
├─ references/           the reference index behind the delete guard
├─ save/                 the save pipeline (stages), validation, images, warnings, the write
├─ media/                upload measuring (sharp), removal of hidden data (strip/), staging, the metadata cache
├─ git/                  the git CLI wrapper, the repo lock, the repo operations, sync, push, the backup of the saves
├─ sync/                 publish, the publish gate, the build check, the poll loop
├─ preview/              supervisor (the node), bundle lifecycle (builds, swap), the user that site code runs as, status, preview URLs, child environment
└─ schema/, fs/          schema helpers and atomic file writes
cms-contract/src/        the wire shapes: request and answer schemas and the error table (leaf package, Zod only)
```

Rules the dependency checker enforces: only `http/` imports `hono`; only `git/` and `preview/` import `child_process`; the `cms-editor` package imports only `cms-contract`, `preview-contract` (types only), `preview-protocol`, Preact and `@preact/signals`; `cms-server` and the renderer meet only through `preview-contract` and `preview-protocol`.

## Start-up and the preview node

1. Read and validate `cms.config.ts`. An unknown key is an error.
2. In hosted mode only: lock the data folder (`.cms/<site>/lock.db`, an exclusive SQLite transaction held until the stop has ended, or the process), then remove the lock files git left in the clone ([configuration](configuration.md#deployment-variables-hosted-mode)).
3. Clone the remote into `.cms/<site>/repo/` (or reuse it), in hosted mode settle `cms/work` against [its backup](#the-backup-of-the-saved-work-hosted-mode), check out `cms/work`, and check that `astro` resolves from the clone (`dependencies-missing` otherwise: the config must be inside the workspace, see "How a site gets its packages" in [configuration](configuration.md)).
4. Read `state.json`. If it names a bundle, check that its files are valid; a missing or invalid bundle logs a warning and asks for a build with the reason `invalid-bundle`. With no bundle at all the reason is `first-start`. A bundle that other CMS code built, or that was built on other packages, is built again (the upgrade check below).
5. Start the preview node on the served bundle and wait until `GET /__preview/config` answers. `--bundle <folder>` serves a built folder instead and turns the builder off.
6. Listen. The log line `cms started` carries both ports.

The node is a child process (`start.ts --out <bundle>`) with a scrubbed environment: `PATH`, the temp folders, on Windows `SystemRoot` and `windir`, `HOST=127.0.0.1`, `PORT`, `PREVIEW_EDITOR_ORIGINS` (the CMS origin; the bridge reads it from `GET /__preview/config`), `PREVIEW_TOKEN_SECRET`, `PREVIEW_INTERNAL_SECRET` and `PREVIEW_SITE`. No SSH agent, no `GIT_*`, no other secret of `cms-server`. The node and its render workers run in the site folder of the clone (`.cms/<site>/repo/<siteDir>`), as the build runs in the site folder of the commit it builds, so a page that reads a file by a relative path, or through `process.cwd()`, finds it in the preview too. In the preview such a read sees the saved files, not the edits that are not saved yet.

- **Crashes:** the supervisor restarts the node after 1 s, 2 s, 4 s and 8 s, each wait twice the last; after 5 failures in a row `GET /api/status` shows the node as `failed` with the error. A failure counter resets once a node has stayed up.
- **Output:** each stderr line of the node reaches the CMS log at `warn` level, cut at 1000 characters, with both preview secrets replaced by `***`.
- **Swap:** the preview origin never changes. A build writes to a new folder while the old node serves. When it passes, the old node stops and the new one starts on the same port (a cold start of about a quarter of a second, plus about a second for the first render). If the swap fails, the failed bundle stays out of `state.json`, the supervisor returns to the bundle it served before when it can, and `status.errors.swap` carries the error.
- **Upgrade check:** each bundle entry of `state.json` records a hash of the CMS code that built it: the version in the root `package.json`, the source of `preview-render-server`, `preview-protocol`, `preview-contract` and `cms-contract` (without tests), `package-lock.json`, and the path of the CMS's folder, which a bundle holds. Line endings and file times do not count. At start, a missing or different hash asks for one build with the reason `cms-upgrade` and logs why; the old bundle serves meanwhile, and stays if the build fails (a restart tries again). After a move of the folder the old bundle cannot start, so there is no preview until the build ends. The start does not wait for the build. Each entry also records the install of the site's own packages it was built on (`packagesHash`, the hash of the installed packages that [`site:install`](own-site.md#install-your-sites-own-packages) leaves, or of the lockfile when npm left no list of them). Another install at start, or one that appeared or is gone, asks for one build in the same way, with the reason `packages-changed`.
- **Protocol check:** after each build and at start, `bundle.json`'s `protocolVersion` is compared with the server's. A mismatch asks for one build per bundle id and pair of server versions (protocol and schema), so an upgrade rebuilds once again; the reason is `protocol-mismatch`, and if the new bundle still mismatches, `status.errors.protocolMismatch` shows it. When the upgrade check also fails at start, there is one build, with the reason `cms-upgrade`.
- **Old bundles:** each build collects the folders it no longer needs. It keeps the two newest complete bundles, the served one and `lastGood`, and removes older ones, builds that did not finish, and their `-regions` folders. The start-up sweep removes what a crash leaves: build worktrees (`worktrees/build-<id>`), bundle folders with no `bundle.json`, and temporary index files. A build worktree is deleted as a folder, and then git forgets it (`git worktree prune`): the site's code could write in it, so no git command runs there.

### Stopping

SIGINT and SIGTERM stop the server. The first signal starts the stop, and later ones change nothing: a terminal can send one signal twice. In this order:

1. Every request that could change something (any method but `GET` and `HEAD`, and the sign-in provider's `GET /auth/callback`) is answered `503 busy` with `Retry-After: 5`. Reads are still answered. No new sync starts, and no new build: the build that runs is ended.
2. The requests that run end and their answers are sent, a save or a publish with its push among them, and the sync that runs ends. An event stream of a previewed page has no end, so it is closed and not waited for.
3. The port is closed.
4. The last push of [the backup](#the-backup-of-the-saved-work-hosted-mode) gets up to 5 s.
5. The preview node is stopped.
6. In hosted mode the lock of the data folder is freed, and the process exits with code 0. When the backup push or a request that came during the stop still runs, the lock is not freed here: the system frees it when the process ends.

**The whole stop has 8 s** (`STOP_LIMIT_MS` in `stop.ts`), which is below the 10 s that `docker stop` waits by default. A host that waits less by default must be set to wait at least 10 s, or it kills the server before the limit. When the limit passes, the log says what the stop waited for (`waitingFor`) and which requests had not ended (`requests`: method, route and request id), the build and the preview node are ended, and the process exits with code 1. A client that reads or uploads very slowly can hold the stop for the whole limit; the later steps are then skipped.

A publish that still syncs or builds the site when the stop begins answers `503 busy` and publishes nothing: publish again. One whose build has ended goes on to its push. The next start serves the last bundle, and the first sync after someone opens the editor asks for a new build when one is needed.

### The bundle

What a preview build leaves in `.cms/<site>/bundles/<id>/` (the renderer writes it, `cms-server` reads it):

```text
bundles/<id>/
├─ client/                  static files: prerendered pages, /_astro assets
├─ server/entry.mjs         the Astro Node adapter in middleware mode (the front server calls it)
└─ manifest/
   ├─ bundle.json           { bundleId, siteCommit, protocolVersion, schemaVersion, astroVersion, builtAt, site?, base? }
   ├─ documents.json        every document: key, file, format, editable, buildTime, and its revision at build time
   ├─ schema.json           the collections with their JSON Schema, loader and read-only flag
   ├─ routes.json           the site's routes, for the render route
   ├─ images.json           the images imported from src/: path and a hash of its bytes (D12)
   ├─ client-data.json      the JSON data files that client scripts import
   ├─ build-time.json       the fields that build code reads, per file (read by the `auto` build check)
   ├─ settings.json         what the site's anangke.json says, and the build's warnings (only when the site has it)
   └─ code-languages.json   the code languages Shiki loads
```

`site` in `bundle.json` is the `site` of the Astro config, recorded when it is set so that layouts that read `Astro.site` render. `base` is the config's `base`, recorded when the site is not at the root: the preview's addresses carry it, and route patterns, permalinks and `reload` paths are written without it. `trailingSlash` is recorded when it is `always` ([the preview node](preview-render-server.md#the-front-server-srcserve) says why). A `cms-server` older than any of these fields refuses a bundle that has it: both ship from this repo, so there is no protocol bump.

A bundle is not self-running: it starts through `start.ts --out <bundle>`.

## Documents, revisions and saves

- **A document** is one content entry or data file, named by a key (`pages/home`, `blog/blog-1`, `data:src/config/theme.json`). `documents.json` lists them; their values are read from the working copy through the codecs, never from the bundle.
- **A revision** is a short SHA-256 of the document's canonical text: the file's bytes for a document that has a file to itself, or the raw entry (not the schema's parse, and without its `id`) in canonical JSON for a `file()` entry. Two different entries of one `file()` file do not conflict. `revisionOfEntry` in `preview-contract` runs in the build and in the server.
- **A save** is `PUT /api/changes` with `{ changes: [{ document, baseRevision, data | deleted }] }`. It runs under the repo lock, in this order, and the first stage that stops it answers:

```text
 parse the body        400 invalid-body, 413 body-too-large
 gate closed?          409 publish-in-progress, nothing written (before the lock, and again under it)
 checkRevisions        409 conflict { documents: [{ key, revision, value }] }
 checkDeleteGuard      409 referenced-by { document, referrers, needsDeveloper? }
 rewriteStagedImages   image URLs of unsaved changes become paths relative to the file (D5); files copied to media.folder
 copyPublicUploads     a new public path that names a staged upload gets its file copied into public/
 planChanges           400 duplicate-key | outside-site | pattern-mismatch, 409 exists | file-missing,
                       422 read-only | fixed-collection | unwritable | unreadable
 validateChanges       the node's /__preview/validate; 422 invalid { errors }, 503 preview-unavailable
 collectWarnings       warnings, never blocking (for example a /public image that does not exist)
 writeChanges          atomic file writes with the codecs, then one commit on cms/work
                       200 { revisions, warnings, rebuild }, 500 save-failed | save-committed
```

  `rebuild` is `true` when a build-time field changed or a document that has build-time fields was deleted; the save then asks for a build (reason `save-rebuild`). A create does not set it, except one that makes something again at the key of a removed document that the bundle no longer holds (a build came after the delete): with the published text nothing is left to publish, so no other build may come to list it. A validation error of kind `refinement-threw` does not block the save.
- **Something made again at the key of a removed document** (a create, where the document the build holds is gone, or a delete of it is not published yet) goes back to the file that document had, not to a new file with the collection's usual extension: a second file for one key would be a second document to the list, the preview and the next sync. The save answers `422 read-only` or `unwritable` when that file cannot be written (also when only one of its format and the collection's usual one is Markdown, so the value would not fit it), and `400 pattern-mismatch` when its path and the new frontmatter do not give the key (a file whose key came from a slug the new value does not have).
- **A locked git index**, such as an `index.lock` that a crashed git left, is checked for before the first file is written: the save answers `500 save-failed` with `Nothing was saved: …`, and no file changes.
- **The commit** has the subject `CMS save: N document(s)` and a line per document. Its author is the request's actor: `git.author`, or with `AUTH_MODE` [who is signed in](#roles-and-the-author-of-a-commit).
- **Deleting a referenced document** is blocked unless the same save changes or deletes every referrer. The reference index is built by walking each document along the `reference` markers of `schema.json`, with no site code; it is built on the first guarded delete, marked stale after a sync that re-applies saved changes on a moved origin and after a publish, and updated on each save; a stale index is rebuilt before the next guarded delete. A read-only referrer says `needsDeveloper`. Publish checks again after its sync.
- **An undo of saved changes** is `POST /api/changes/undo` with `{ documents: [{ document, revision }], all? }`: the named documents go back to the published version, which is the merge base of `cms/work` and `origin/<branch>`. `revision` is the current revision the client has, `null` for a deleted document; `GET /api/changes` gives each changed document its `revision`, and a `409 conflict` gives the current one of each document whose revision was wrong. It answers `200 { rebuild }`. The editor sends the revisions of the list it shows, unchanged.
  - The merge base's bytes are copied back, never a value written through a codec, so formatting and line endings come back, and so does a value the schema now refuses. A created document is removed and a deleted one comes back. In a `file()` file whose other entries keep their saved changes, the file starts from the merge base's bytes and those entries are applied to it with the codec; otherwise the whole file's bytes come back. A `file()` file that the merge base does not have stays while one of its entries does, and only the undone entries are removed from it. No other document changes.
  - `all: true` puts back every path of the site folder that differs from the merge base, broken files and files that are no document included. A hand edit in the clone that is not committed stays only when its path has no saved change; on a path that has one, the published bytes go over it. The list must still name every changed document with its current revision; it may be empty only when there is none, and nothing is committed when nothing differs.
  - An image added since the merge base goes when an undone document uses it and no file that stays names it. With `all`, every added file goes.
  - Under the repo lock, it is one new commit with the request's actor as author (`CMS undo: N document(s)` or `CMS undo: all saved changes`, with an `undone <key>` line per document); history is not rewritten. A failure restores every path and answers `500 save-failed`.
  - Refused, with nothing written: while a publish runs (`409 publish-in-progress`); when a revision is not current, a named document has no saved change, or `all` leaves a changed one out (`409 conflict`); when a document that stays points at one the undo removes, or a published value that comes back points at one that is removed or stays deleted (`409 referenced-by`, not checked with `all`); and when a shared file that must keep other saved changes cannot be read (`422 unreadable`).
  - `rebuild` follows the rule of a save, and is also `true` when a deleted document comes back that the bundle does not hold.
  - The `CMS-Overwrote` mark of an undone document is cancelled by the commit, and the fields its `CMS-Asked` line names with it, so neither shows again when the document is saved later.
- **An answer for an open field** is `POST /api/changes/settle` with `{ document, revision, baseRevision, keep, paths }`, about a field that [both sides changed](#a-document-both-sides-changed). `GET /api/changes` gives each such document `open: [{ path, saved?, other? }]`: the saved value and the upstream one; a side that does not have the field has no value. No `open` means the whole document stands over the other one; an empty list means nothing is left to ask. `revision` and `baseRevision` are the ones that answer gave beside them, `paths` are paths of `open`, and `keep` is `saved` or `other`. It answers as a save does.
  - `saved` changes no file: the fields leave the open list. `other` saves the document with the upstream values, through every stage of a save, so a value the schema refuses answers `422 invalid` and nothing changes.
  - Each answer is one commit on `cms/work` (`CMS settle: 1 document(s)`), under the lock of a save, with the request's actor as author. Its trailer is the `CMS-Asked` line of the fields still open or, with the last one, the line that cancels the `CMS-Overwrote` mark. So an answered field is not named as replaced, before or after the publish.
  - Refused with `409 conflict`, with nothing written, when a revision is not current or a path is not open: the document comes with its `revision`, `value`, `baseRevision` and `open` as they are now. So an answer to values that a sync has since replaced is never applied. While a publish runs it is `409 publish-in-progress`.
  - Publish does not wait for an answer: a field left open is published with the saved value.
- **New documents** use the collection's `newEntryFormat`, else the first extension of the loader's pattern; the path comes from the loader's `base` and the id.

### Codecs (D13)

One per format. A codec parses text into a value and writes a value back into the original text, keeping what it can.

| Format | What a save keeps |
| --- | --- |
| JSON | key order, the file's indentation (2 spaces for a new file), the final newline. Only the changed value or the added or removed member is touched, so a one-line list or object stays on one line |
| YAML | comments, key order and quoting, through the `yaml` Document API; dates as [below](#dates). Parsed as Astro parses it (`schema: 'core'`, the timestamp tag, `merge: true`) |
| Markdown, MDX | frontmatter through the YAML codec; the body exactly as given, byte for byte when only the frontmatter changed. A file gets frontmatter only if the data is not empty |
| `file()` entries | only the entry found by `entryKey` is rewritten; the rest of the file stays |

A save never converts a format. Read-only formats (`toml`, `other`) answer `422 read-only`.

**Known limit of the YAML codec.** The guarantee is "only the edited lines differ", not byte for byte; an unchanged value returns the original text. A `[…]` or `{…}` that did not change is copied from the file, and the written text must read back as the given value, else the save is refused. Not kept: a changed `[…]` or `{…}` is written on one line with the library's separators; an unchanged one that starts on the line after its key moves up to it; and, anywhere in the file, the library rewrites extra spaces after a colon or before a comment, several blank lines in a row, and the line breaks of long text written over several lines (plain or `>`). The codec cannot write a 4-space indent with unindented sequences: it writes the sequences indented. The sample site has no such file. Editing through a YAML alias is a `CodecError`, and so is removing a merged key.

### Dates

The editor's value is JSON, so its dates are ISO text, while an unquoted date in a YAML file or in frontmatter is a date. A site's plain `z.date()` refuses text, so `planWrite` sets the form of each date before the codec writes it (`documents/dates.ts`). Saves and the re-apply of a sync both go through it.

- A date that names the same time as the file's value keeps the file's form, quoted or not, whatever the schema says.
- The codec writes a date that did not change with the text the file has, zone and all. A changed time is written with its `Z`, and a day without a time.
- A new or changed value in a field that the schema marks `cms: 'date'`, or where the file holds an unquoted date, is written as a date, unquoted. The mark holds in a new document and inside lists and groups too.
- A field inside a schema intersection (`allOf`) is not seen as a date field: a new value there, where the file holds no date, is written as text.
- Any other text in a field without that mark stays text. So does a time without a zone, which names no one time, and a new text that another option of a union takes as it is.
- What the file holds is read by place. A new or edited item of a list, put where another one holds an unquoted date under the same key, has its date text written as a date, also when its own type says text.
- JSON has no dates: there a date stays text.

An undo needs none of this: it copies published files, or takes values read from the file itself, where a date is a date already.

### Media (D5, D12)

`POST /api/media` takes a raw image body (`image/png`, `jpeg`, `webp`, `avif` or `gif`), at most 10 MB, measures it with `sharp` (SVG, TIFF and decompression bombs are refused as `media-unreadable`), removes its hidden data without encoding it again (EXIF with place, camera and date, XMP, IPTC, comments, and in JPEG, PNG, WebP and GIF whatever follows the image; in AVIF the data and names of its items are cleared, but bytes that no item names are left as they are; the colour profile and the orientation stay; a missing end is completed, and a file that cannot be followed is refused as `media-unreadable`), stores the clean bytes as `.cms/<site>/staging/<sha256>.<ext>` and answers `201 { id, url, width, height, format }`. The width and height are those the site's build gives the file: a JPEG turned by a quarter has its sides swapped, an AVIF has its size before rotation, and the others their stored size. The `url` is on the CMS origin, `/media/staging/<name>`; the name is a hash that cannot be guessed, and the file is served without a cookie so that the preview iframe can load it. A save moves the image into `media.folder` (default `src/assets/uploads`) as `<id16>.<format>`, where `id16` is the `images.json` hash. `media.json` caches the metadata, keyed by the full id. A save writes the image's path relative to the file that holds the document, in the form of the value that file holds: a bare name when the image is not above the document's folder, a `/src/` path, or else `./x.png` or `../x.png`.

The preview finds a `src/` image through `images.json`, which lacks an SVG that no content names, a picture Astro could not read at build time, and every file added since. For those that a changed, saved or published document names in an `image()` field, cms-server adds an entry to the render request's media map, under the file's path from the site folder, with the address `<cms origin>/media/source/<sha256>?path=<file>`. The size of a raster image is measured by the same function as an upload's, so it is the one the build gives the file (a TIFF, which cannot be uploaded, has its stored size); that of an SVG from the `width` and `height` or the `viewBox` of its root tag, read from the first 64 KiB with no XML parser, so no reference in the file is followed. A file that cannot be measured has no entry.

A public-image field (a string with the `public-image` hint) holds a path into `public/`: the editor lists the choices with `GET /api/media/public`, and a save warns when such a path has no file.

### Uploads into `public/`

`POST /api/media?for=public&name=<file name>&current=<the field's value>` stages the image as any upload, and also answers `path`, the value the field takes at once. No value is rewritten later, so the site's own code sees the same path before and after the save.

- **Name.** `<slug>-<hash8>.<ext>`: the slug is the original name in lower-case ASCII letters and digits with `-` between (at most 60; `image` when nothing is left), `hash8` the first 8 hex characters of the sha256 of the stored bytes, `ext` the measured format.
- **Folder.** That of `current`, when it names an image file under `public/` whose folder exists and is reached through no link; else `media.publicFolder` (default `images`).
- **Base.** `path` carries the site's `base` when `current` does, else not. `GET /api/media/public?current=` writes its paths by the same rule. When `current` is no path (empty, a web address) and the site has a `base`, the documents of the current build decide: with public image paths that all carry it, `path` does too; with one that does not, or none at all, it does not. So on a site with a `base` whose documents hold no picture yet, the first path is written without it, and a developer adds the base to it by hand if the site's code needs it. Each such request reads every document.

Nothing is kept between the upload and the save: a path that ends in `-<hash8>.<ext>` stands for the one staged file of that format whose hash starts with those characters (none, or more than one, is no file). So a restart of the server loses nothing.

A save looks at the new and changed image paths (the strings the missing-image warning looks at: every document, data files too, `image()` fields aside). A document whose collection has no schema, or one that cannot be walked, gets no warning but has all its strings looked at here, so its upload is still copied. For a staged one, the file goes to exactly `public/<path without the base>` and is part of the save's commit, also when the folder already holds it with the same bytes. A file of that name with other bytes refuses the save with `media-collision`. A path with no staged file is left as it is, and warns when `public/` has no file for it either. Undo removes an added image that only undone documents name, and a re-apply after a sync keeps the saved images.

`GET /media/public/<public path>` answers one image of `public/` by the path a field holds, with or without the base: from the working copy, else from the staged bytes. Only png, jpg, jpeg, gif, webp, avif, svg and ico; no `..`, backslash, drive or `:`, and no link in any folder. It is answered with `nosniff`, a `Content-Security-Policy` that runs nothing (an SVG opened by itself is on the editor's origin) and `Cache-Control: no-store`, and is readable cross-origin: the preview node redirects the browser here for an image its build does not hold. `Access-Control-Allow-Origin` names `origins.preview` alone, with no credentials, so a `crossorigin` picture and a page's `fetch` of the preview read it after that redirect.

No save writes a copied image, of either kind, through a symlink or junction: the save is refused with `save-failed` before anything is written.

## The git model

Remote is the truth. When both sides changed one document, the two are joined field by field; on a field both changed, the CMS change wins and the developer fixes it (D18).

```text
 origin/main ──●────●────────●  (developer pushes)
                \             \
 cms/work        ○ save ○ save  ○' re-applied saves      ○ = local commit, on no branch of the remote
                                 \
 publish                          ◆ one commit on top of origin/main, pushed
```

- **Working copy:** `.cms/<site>/repo/`, a clone of `remote`; the local branch is `cms/work`. Git runs as the CLI through `execFile` with fixed arguments and no shell, with prompts off, credentials from the machine (SSH agent or credential helper) or, in hosted mode, from `GIT_SSH_KEY` or `GIT_TOKEN`, and no hooks.
- **Save:** one local commit on `cms/work`. Atomic, survives a crash, never pushed to the branch by itself (hosted mode backs it up to a ref of its own, below).
- **Undo:** one more local commit on `cms/work` that copies files back from the merge base (see above).
- **The changeset** is the set of documents that differ between the merge base and `cms/work`: each with its saved value (or deleted) and the base revision it was saved over. `GET /api/changes` answers it, and gives each document its current `revision` too (`null` when it is deleted).
- **What is kept between requests:** only the bytes of files at the merge base, for the current merge base alone, 16 MB at most. The commit is named by its full hash, so its files cannot change. The changeset itself is worked out on every request, because it reads the working copy, which a person can change by hand. The files that a request reads at the merge base are read first: `git ls-tree` lists them, in parts that fit one command line, and `git cat-file --batch` reads them, in groups of at most half the cap. A file bigger than a group is read alone. Other reads are made up to eight at a time, and the git reads that do not depend on each other run together.
- **The documents the bundle lacks** are those of the changeset, and those in the files that differ between the commit the bundle was built from and `cms/work`: a document published or pulled from the remote since that build. `recordsBundleLacks` (`documents/changeset.ts`) gives both, and the overlay, the lists, the open, the save, the delete guard and the undo read it. So a new document stays in the editor after its publish while the build runs, and after a build that failed. It is not a change waiting to be published: `GET /api/changes` does not have it. When the clone does not have the bundle's commit, only the documents of the changeset are known. A record of a read-only collection, or of a document the settings file hides, is read-only, as after a build. A new file of a collection whose loader has its own `generateId` shows only with the next build, and so does a document whose file extension the remote changed.
- **Sync** is a `git fetch` (no repo lock held; one fetch at a time) every `syncIntervalSeconds` (60 by default, at most 299) while an editor session is open, and always at the start of a publish. A session is five minutes long and every `/api` call extends it. If `origin/<branch>` moved, the server takes the lock and rebuilds `cms/work` as upstream plus the saved changeset **re-applied per document**, not with `git rebase`: each saved value is written into the upstream version of its file with its codec (for a `file()` entry only that entry changes), a deleted document is removed, and a document that upstream changed since its base revision is [joined](#a-document-both-sides-changed). The result is one commit, `cms: saved changes (re-applied on <sha>)`. Code that changed upstream asks for a build (reason `sync-code`).
- **Publish** squashes `cms/work` into one commit on top of the commit it sits on and pushes it without force. The message is `cms: publish N documents`, with the overwritten documents, their fields in words and the commit each replaced, such as `(overwrote title and body of pages/home from <sha>)`. No trailer of the local commit reaches it. Its author is the request's actor. Afterwards `cms/work` is reset to the pushed commit and the overlay drops back to empty.
- **A schema change by the developer** that the saved content no longer fits stops the publish at validation, with ordinary field errors to fix. So does a joined value that the schema refuses although each side was valid: publish validates every document after its sync, answers `422 invalid` and pushes nothing.

### A document both sides changed

The sync compares three values: the one at the merge base, the saved one and upstream's (`documents/join.ts`, with the join of `cms-contract` that the [editor](cms-editor.md#a-document-changed-elsewhere) uses).

- A field that only upstream changed takes upstream's value, a field that only the CMS changed takes the saved one, and a field both changed takes the saved one. A list both sides changed is joined item by item only while neither added, removed or moved an item; else it is one field, as a body is.
- The joined value is written into upstream's text, so only the lines of the CMS change differ from it. The new upstream commit is the base of the next join.
- Dates are compared by their time, so a date as text and an unquoted date are the same value. One that nobody changed stays as upstream has it.
- An entry of a `file()` file is joined by itself, and a JSON data file as one value.
- A join with no field both changed leaves no mark. Else the commit gets two trailers: `CMS-Overwrote: <key> <sha>`, and `CMS-Asked: {"key":…,"fields":[…]}` with the path of each such field. The next syncs keep a field while its value still differs from upstream's, and both lines go once none is left. A position in a list becomes the whole list once either side added, removed or moved an item in it. A `CMS-Asked` line that cannot be read is ignored: the document then counts as overwritten whole. A person can answer for each of these fields (`POST /api/changes/settle`, above); a document that one side deleted has none. In the answer of `GET /api/changes`, a path ends early where the two sides no longer hold the same list, group or type of block there.
- A document that one side deleted is not joined: the CMS side wins whole. So it does when the base cannot be read. An upstream file that cannot be read fails the sync, and the saves stay.
- An editor that was open on the document gets `409 conflict` with the joined value on its next save, and joins its unsaved changes with it.

### The backup of the saved work (hosted mode)

In hosted mode the server copies `cms/work` to `refs/cms/<site>/work` on the remote, so the saved, unpublished work does not depend on the data folder. It is not a branch. `<site>` keeps two sites, or two installs with different site names, in one repository apart. **Anyone who can read the repository can read that ref**, so it can hold content that is not published yet. Outside hosted mode nothing of this runs.

- **When:** after each call that held the repo lock (a save, an undo, a sync, a publish), if the tip of `cms/work` is not the one backed up. The push runs behind the call with no repo lock, so it neither delays nor fails it. One push runs at a time; a change during it gives one more push after it. A failed push is tried again after 30 s, doubling to 5 min, and at once after the next save. A stop waits up to 5 s for a running push.
- **Never over someone else's work:** the push names the commit the remote is expected to hold (`--force-with-lease`). When the remote holds another one that this server did not send, another writer uses the same site name: the server logs an error and backs up no more until it starts again. A ref that is gone from the remote holds nothing to overwrite, so the server logs a warning and makes it again.
- **Status:** `GET /api/status` carries `backup: { state, since }`: `ok`, `pending` (a push is owed or running) or `failed`, and when that state began. Outside hosted mode there is no field.
- **At start,** the fetch brings the backup too:

| The clone has | The backup on the remote | What the start does |
| --- | --- | --- |
| no `cms/work` | exists | `cms/work` starts from it, and the log says so |
| no `cms/work` | none | `cms/work` starts from the site's branch |
| `cms/work` | none, or a commit the clone already had | keeps the clone's, and backs it up |
| `cms/work`, all of it backed up, published, or in the backup | a commit the clone did not have | takes the backup: the data folder is older, for example restored from a snapshot |
| `cms/work` with saves that are in none of those | a commit the clone did not have | keeps both: the backup first under `refs/cms/<site>/kept-<short id>`, then the clone's as the backup; logged as an error |

Nothing reads or deletes a `kept-` ref: a developer looks at it and deletes it by hand. If a publish reaches the branch but the backup after it does not, and the data folder is lost before a retry, the restored work holds changes that are already published; the sync re-applies them, so they show as saved changes or as nothing.

## Publish

`POST /api/publish` takes an optional body `{ renderFailed }` (a JSON content type is required): the documents (`blog/first`) and collections (`blog`) read by the pages whose last render in the editor failed, an empty list when a page failed and what it reads is not known. A body the server cannot read counts as that empty list. It answers `200 { commit, overwritten, renamed, buildCheckSkipped? }`, where `commit` is `null` when nothing differs from upstream, or an error of the table below.

### The decision behind it

While a publish runs, saves are refused and the poll is skipped, so `cms/work` stays where it was. The editor writes again when the publish ends. Accepting saves during the build and re-applying them after the push is possible later, and is not built. One **publish gate** (`sync/publish-gate.ts`) is the only place that answers "may a save or a poll tick run now?", and the only place that would decide what happens to saves made meanwhile.

### The phases of a publish

`status.publish.state` is `idle | publishing | failed`. The phases below are internal. "Locked" means the repo lock is held.

| Phase | Locked | What happens |
| --- | --- | --- |
| `idle` | no | Gate open. `status.publish` is `idle`, or `failed` with the last error until someone acts. |
| `syncing` | yes | Gate closes. Sync with the remote. A changeset with nothing in it ends here with `200 { commit: null }`. |
| `waiting` | no | Waits (up to 120 s) for a running rebuild: the node must match the new code before it checks the values. |
| `validating` | yes | Delete-guard recheck, validation with the node, and the build decision (`always`, `never`, or `decideBuild` for `auto`, decided now). |
| `squashing` | yes | Builds the squash commit `C` with plumbing and notes `cms/work` HEAD as `S`. Releases the lock. |
| `building` | no | `C` builds in a worktree. Skipped when the decision is "no build". |
| `pushing` | yes | Takes the lock. Checks that `cms/work` is still at `S`. Pushes `C`, never forced. |
| `finishing` | yes | `cms/work` resets to `C`. The candidate bundle becomes current. The guard is invalidated. The rename list is cleared. Gate opens. |

`failed` is not a phase: it is `idle` plus a sticky error in the status, until the next publish or save.

### The state table

Columns: **idle**; **A** = `syncing`, `validating`, `squashing` (locked, before the build); **W** = `waiting`; **B** = `building`; **P** = `pushing`, `finishing` (locked, after the build).

| Event | idle | A | W | B | P |
| --- | --- | --- | --- | --- | --- |
| **Save** (`PUT /api/changes`) | Normal save. | `409 publish-in-progress`. Nothing written. | same | same | same |
| **Undo** (`POST /api/changes/undo`) | Normal undo. | `409 publish-in-progress`. Nothing written. | same | same | same |
| **Answer** (`POST /api/changes/settle`) | Normal answer. | `409 publish-in-progress`. Nothing written. | same | same | same |
| **Poll tick** | Sync. | Skipped. | Skipped | Skipped | Skipped |
| **Publish click** | Start: `status.publish` = `publishing`, phase `syncing`. | `409 publish-in-progress` | same | same | same |
| **Media upload** | Accepted (staging is outside `cms/work`). | Accepted | Accepted | Accepted | Accepted |
| **Reads** (GETs, status, overlay) | Answered | Answered | Answered | Answered | Answered |
| **Nothing to publish** (after sync) | n/a | `200 { commit: null }`. `cms/work` moves to the base. Phase `idle`. | n/a | n/a | n/a |
| **A running build outlasts the wait** | n/a | n/a | `503 build-in-progress`. Phase `idle`. Nothing changed. | n/a | n/a |
| **Node unreachable** (validate) | n/a | `503 preview-unavailable`. Phase `idle`. | n/a | n/a | n/a |
| **Validation fails** (`422`, `409 referenced-by`) | n/a | The answer goes out. Phase `idle`. | n/a | n/a | n/a |
| **Build passed** | n/a | n/a | n/a | Phase `pushing`: take the lock, check `S`. The bundle does not change yet. | n/a |
| **Build failed or timed out** | n/a | n/a | n/a | `424 build-failed` with `firstError`. Nothing pushed. `cms/work` untouched. Candidate dropped. Log in `.cms/<site>/logs/`. Status `failed`. | n/a |
| **Push accepted** | n/a | n/a | n/a | n/a | Phase `finishing`, then `200 { commit, overwritten, renamed }`. Gate opens. With no build, the rebuild of the published commit is asked for here (reason `publish`). A reset that fails after the accepted push is logged and the answer stays `200`. If `cms/work` moved during the push, `500 publish-failed`: the commit is on the remote, the reset is not done, and the save stays on `cms/work`. |
| **Push rejected: remote moved** | n/a | n/a | n/a | n/a | **A build ran for `C`:** `409 remote-moved`. Nothing pushed, `cms/work` untouched, candidate dropped, phase `idle`; the editor publishes again. **No build ran:** sync and push again, up to 3 retries. |
| **Remote moved with content** (seen by a retry's sync, no build ran) | n/a | n/a | n/a | n/a | The retry continues. The changeset is read again and `auto` is decided again. |
| **Remote moved with code** (seen by a retry's sync) | n/a | n/a | n/a | n/a | Nothing pushed. `503 build-in-progress` (builder on) or `503 upstream-changed` (`--bundle`). |
| **Retries run out** | n/a | n/a | n/a | n/a | `502 push-rejected`. Status `failed`. |
| **Push refused for another reason** (auth, hook) | n/a | n/a | n/a | n/a | `502 push-failed`. Status `failed`. |
| **Lock timeout** (30 s) | n/a | `503 busy`. Phase `idle`. | n/a | at the next lock: `503 busy`, candidate dropped, phase `idle` | `503 busy`. Phase `idle`. Nothing pushed. |
| **Server stops or crashes** | Nothing to lose. | Nothing remote. `C` is unreferenced and the next `git gc` takes it. | same | The candidate worktree stays on disk; the start-up sweep removes it. `cms/work` is at `S`, so no save is lost. | **After the push, before `finishing`:** the remote has `C`, `cms/work` is at `S`. The first sync after the restart finds the same content on both and a changeset with nothing in it. |

The status shows `failed` (with the message) after `424`, `502` and `500`, and `idle` after every other answer. The editor disables Save while `status.publish.state` is `publishing` and keeps the unsaved changes, so a user rarely sees the `409`; it exists for a second tab and for the race.

### Invariants

The event-order test (curated scenarios plus seeded random runs, with git, the build and the clock injected) checks these after every step:

1. A save that answered `200` is in `cms/work` or in a pushed commit, never in neither.
2. When a build ran, the commit pushed is the commit that was built.
3. The bundle that serves is never ahead of what was pushed. It may be behind: a save is served by the overlay until the rebuild.
4. At most one publish runs.
5. No document is published twice as a change.
6. From the squash until the push, `cms/work` HEAD is `S`: nothing moves it. A save or a poll tick checks the gate after it gets the repo lock, so one that waited for the lock cannot slip in after the squash. Accepting saves during a build would remove exactly this assertion.

## Builds and the build check

The preview build is a full `astro build` plus the renderer's extras, run on a git worktree of one commit, never on the working copy that saves keep writing. One build runs at a time. A trigger for the commit that is being built, with no build queued behind it, gets the result of that build, and so does one that comes while that bundle is being swapped in and no build runs or waits; a protocol rebuild never does. Any other trigger during a build queues one more, and further triggers merge into it. The log of each build is `.cms/<site>/logs/<bundleId>.log`.

What a build wrote is not trusted. The server reads only regular files that are inside the bundle or the worktree, up to a size limit, and follows no link there. In the container image the build and the preview node run as [a user of their own](docker.md#the-two-users) (`preview/site-user.ts`): the server makes the folders of the build before it starts, and stops every process the build left when it ends.

| Reason | When |
| --- | --- |
| `first-start` | The site has no bundle yet |
| `invalid-bundle` | The bundle named in `state.json` is missing or invalid |
| `cms-upgrade` | At start, the bundle was built by other CMS code or in another folder, or `state.json` does not record by which |
| `packages-changed` | At start, the site's own packages are of another install than the one the bundle was built on |
| `protocol-mismatch` | The bundle's protocol version differs from the server's (once per bundle id) |
| `sync-code` | A sync saw `origin` move outside content paths (code: markup, CSS, schemas, a new or renamed file, an image, the lockfile). Content-only means every changed path is a modification of the file of a current, non-build-time document |
| `save-rebuild` | A save or an undo changed a build-time field or removed a document that has one, or an undo brought back a document the bundle does not hold, or a save made a removed document again that the bundle no longer holds |
| `publish` | After a publish that did not build a candidate (it keeps the overlay small) |

When the build of a `sync-code` trigger fails, the server also finds out whether upstream itself builds: it builds origin's tip once. When the commit that failed to build is that tip and the build ended by itself with an error, that error is taken and nothing more is built; a build that was interrupted (the time limit, a signal or an exit code above 128, or a failure around the build such as a worktree that cannot be made) says nothing about the code, so the tip is built. A tip that fails is `status.errors.upstreamBuildFailed`.

**`publish.buildCheck`** decides whether a publish builds the candidate commit before it pushes:

- `always`: builds every time; pushes only if the build passes.
- `never`: pushes at once; the rebuild follows.
- `auto` (default): builds when the preview cannot vouch for the changeset. `decideBuild` (`sync/build-check.ts`) is the only place that decides, with the reasons `mdx-body` (the preview never compiles an MDX body, D11), `build-time-field`, `refinement-threw` (validation hit a schema refinement that threw), `upstream-code` (code changed upstream since the current bundle), `failed-render` (the editor says the last render of a page that reads a changed document failed), `created-or-deleted` (a document, or an entry of a shared file, is new or removed: no page that lists or links it was rendered with that change, so a publish that adds or removes a document takes one build longer) and `unknown`, which builds (a failed sync, a broken file, a document that cannot be read, a created document with no record in `build-time.json`).

When a candidate passes, its bundle becomes the preview bundle, so a checked publish costs one build, not two. When it fails, nothing is pushed, the saves stay, and the answer is `424 build-failed` with the first error. When the upstream code itself does not build (`status.errors.upstreamBuildFailed`), the check is skipped under `auto` and `always`, the publish validates against the last good bundle, and the answer says `buildCheckSkipped: 'upstream-broken'`: the breakage is the developer's, and the host keeps the last good deploy.

**Builds run site code.** The build's child process gets the node's scrubbed environment, plus `NODE_OPTIONS`, `PREVIEW_ALLOW_PRERELEASE_ASTRO` and `SAMPLE_SITE_FIXTURES` when they are set, and `ASTRO_TELEMETRY_DISABLED=1`: no SSH agent, no `GIT_*`, no tokens, no `cms-server` secrets. Sandboxed build workers are not built.

## The API

Every request must carry a `Host` that names this CMS (`localhost`, `127.0.0.1`, `[::1]`, or the host of `origins.cms`, with the CMS port); anything else answers `421 misdirected`. A page that a DNS-rebinding attack serves under its own name is same-origin in the browser's eyes, so this check covers the read routes too. A write (any method but GET and HEAD) whose `Origin` header is present and is not exactly `origins.cms` answers `403 cross-origin`; a request with no `Origin` (curl) passes. `PUT /api/changes`, `POST /api/changes/undo`, `POST /api/changes/settle` and `POST /api/publish` need `Content-Type: application/json`, `POST /api/media` needs `image/*`; another type answers a plain `404`, and a request the browser marks `Sec-Fetch-Site: cross-site` a plain `403`. Unless `AUTH_MODE` is set there is no login: the `127.0.0.1` bind and these checks are the only protection. With it, `http/session.ts` refuses every request without a session with `401 signed-out`, also one from the machine itself, except on the routes of its `OPEN_ROUTES`; the editor's page leads to `/sign-in` instead.

#### Roles and the author of a commit

With `AUTH_MODE` every user is an `owner` or an `editor`. An editor edits, saves, undoes, publishes and reads everything the editor shows. Only an owner lists, adds, changes and removes users. `http/roles.ts` holds one table with the roles of each route that needs a session, and answers `403 forbidden` to another role. A route that is not in the table is refused to everyone, and a test compares the table with the routes of the app.

The user and the role are read from `auth.db` at each request. So a new role counts from the next request of a session that is open, which does not end, and a removed user's sessions are deleted with them: their next request gets `401 signed-out`. A request with a body (a save, an undo, an answer, a publish, an upload, a change of the users) has both read again once the body has arrived. A preview that a removed user has open works until its own cookie ends. The site always keeps an owner: the last one can be neither removed nor made an editor (`409 last-owner`).

The author of the commit of a save, an undo, an answer for an open field and a publish is who is signed in: their name, and `<user id>@users.noreply.<host of origins.cms>` in place of their email, since a commit is as public as its repository. Line breaks, other control characters, `<` and `>` in a name become spaces, and a name with nothing to show gives way to the name of `git.author`. The first owner types their name in the form of the first account. Anyone who was added has none until the first account of the sign-in provider is linked: then the `name` claim of the ID token becomes their name, cut at 100 characters, unless it has an `@` in it. A name that is there is never replaced. The committer is always `git.author`, and so is the author of the commit that a sync makes, which joins the saves of everyone with what was pushed. Without `AUTH_MODE` there are no roles, no users routes, and `git.author` is the author of every commit.

In hosted mode the one port serves both public hosts. `http/host-router.ts` gives a request for the CMS origin to the app and one for the preview origin to `http/preview-proxy.ts`, and answers any other `Host`, none or two of them with `421`; loopback names included, except for `/healthz` and `/readyz`, which a container's own health check asks for on `localhost`, `127.0.0.1` or `[::1]`. It refuses upgrade requests and `CONNECT`. The proxy streams both bodies to the preview node, drops every `Authorization` header, and under `/__preview/` passes only `render` and `config`. A node that stays silent for 60 s before its answer starts is given up with a `504`; an answer that has started has no limit.

### Routes

| Route | Does | Answers |
| --- | --- | --- |
| `GET /`, `/editor/`, `/editor/<file>` | The built editor (`cms-editor/dist/`; the page is `no-cache`, the hashed files for a year), with a CSP that frames only `origins.preview` and lets nothing frame it | 200 |
| `GET /sign-in`, `/setup` | Only with `AUTH_MODE`, as the next three rows: the page that a link from the server opens. Its script sends the token, which stands after the `#`, with the `POST` of the same path. No page or form is cached | 200 |
| `POST /sign-in`, `/setup` | The token of a link in a form: the page that names the owner, or the form of the first account. The link stays good. The token of an invite link goes into a cookie of this browser and leads to `GET /sign-in` | 200, 303 for an invite link, 410 for a link that is wrong, used or too old, 413, 429 after 30 such links in a minute (a good one is never held back) |
| `POST /sign-in/link`, `/setup/owner` | Uses the link up, makes the first account (`/setup/owner`), sets the session cookie and leads to `/`, or with `AUTH_MODE=oidc` to `/sign-in` while the user has no account of the provider linked | 303, 400 (the form again), 410, 413, 429 |
| `GET /sign-in/link.js`, `/sign-in/page.css` | The script and the stylesheet of these pages | 200 |
| `GET /sign-in/start` | Only with `AUTH_MODE=oidc`, as the next two rows: leads to the sign-in provider. `state`, `nonce` and the PKCE verifier go into a cookie of this browser, good once and for 10 minutes | 302, 503 when the provider does not answer |
| `GET /auth/callback` | Where the provider sends the browser back: clears that cookie, checks the answer, sets the session cookie and leads to `/`. A refused sign-in gets a page that says what to do | 302, 400 for an answer that is not good, 403 for a person who may not sign in, 503 when the provider does not answer or 10 others are being checked |
| `GET /sign-in/google.png` | Google's "G" for the button, only when the provider is Google | 200 |
| `POST /sign-out` | Only with `AUTH_MODE`: ends the session, clears its cookie and leads to `/sign-in`. It needs a session | 303, 401 |
| `GET /healthz` | The process is up: `{ status: 'ok' }`. Outside `/api`, so it does not count as activity of the editor | 200 |
| `GET /readyz` | The preview node is ready: `{ status: 'ready' }` or `{ status: 'not-ready' }`. The server listens only after the clone is there; a swap to a new bundle answers `not-ready` for a moment | 200, 503 |
| `GET /api/schema` | The collections of the bundle, each with its loader, JSON Schema, `error`, `readOnly`, `fixed` and, when the site config names them, `newEntryFormat`, `permalink` and `label`, `singular` when the settings file gives the collection a name for one and `cms.config.ts` does not name the collection, `shared: true` when the settings file says the whole site uses it (`collections.<name>.shared`), and `dataCollections`: the folders of the `data:` documents (`data:src/config`), which have no entry in `schema.json`, and `fixedPages`: the route patterns of the site's static pages, without base (for example `/contact`), in plain string order (`/` first) and without the error pages (`404`, `500`), `pages`, the settings file's `pages` (each address to its document key), only when the settings file names some, `pageLabels` (each address to the page's own name), `documents` (the settings file's `documents`, in its order: `label` and `hidden`), `hiddenCollections` (the collections and data folders it hides) and `decimalSign`, each only when the file has it, `siteUrl`, the Astro config's `site`, when it is set (the editor takes a pasted address of that origin), and `base`, only for a site that is not at the root. The prefix `data:` is reserved: a bundle whose `schema.json` names a collection that starts with it is refused | 200, 503 `no-bundle`, 500 `bundle-invalid` |
| `GET /api/documents?collection=` | The list: key, file, revision, format, `editable`, `buildTime` and `title`, the display name (the settings file's `documents.<key>.label`, else the `title`, else the `name`, else the first string field, counting only texts a person writes (not a field of fixed values, a reference, an image or a date), that text without paired Markdown emphasis (a label is sent as written), else the id made readable: `-index` or `index` takes the name of its collection (its `label` when the site config gives one), any other id its last segment as words, so two nested index documents (`blog/2024/index` and `blog/2025/index`) both read as the collection name and the key shown under the name tells them apart; always set; the rule is `documentName` of cms-contract, the one the editor uses too; `writtenTitle` carries the document's own text as written, only when `title` differs from it (by a label or by the marks), so a search finds both). A `data:` collection (`data:src/config`, as `GET /api/schema` lists it) holds the `data:` documents of that folder, and their `title` is the file name made readable (`menu.json` is "Menu"), never read from their values. A document whose switch is off (the site's hidden field, read with `visibilityOf` of cms-contract, as the editor reads it) has `hidden: true`; a shown one and a collection where the convention is off have no `hidden` key, and a document with no value for the field follows the schema's default, else it counts as shown. The list also reads what changed since the build: a document that a save created, that was published or that came from the remote is listed, and one a save deleted is left out, without waiting for a build. A document of the bundle that was removed since its build is left out too, here and in every answer that reads this list (`?key=` answers `unknown-document`): its file is neither in the commit of `cms/work` nor on disk, or its shared file reads and has no such entry. A file that the commit holds and the disk lacks keeps its row, with `error` | 200, 400 `missing-query`, 404 `unknown-collection` (also for a `data:` folder with no documents), 500 `changes-unavailable`, plus the bundle errors |
| `GET /api/documents?key=` | One document with its value (`{ data, body }` for Markdown and MDX), and `placeholders` for the codes of its help texts that the settings file declares (each with its `from` and the text its saved value draws as) | 200 (a file that does not parse carries `error` and no value), 404 `unknown-document` or `document-missing`, 500 `changes-unavailable` |
| `GET /api/documents/usage?key=` | The places that name one document, asked before the editor offers a delete: `{ places: [{ document, title, path }] }`, one per field of another listed document that points at the key (the delete check's reference markers, read from the same documents). `title` is the document's name as the list shows it; `path` is the field's path as the editor opens it, under `data` for a Markdown or MDX document. The document's own fields are not places, and a document that cannot be read is left out, as the delete check leaves it out. Read from the same documents as the list, per request (no cache) | 200, 400 `missing-query`, 500 `changes-unavailable`, plus the bundle errors |
| `GET /api/documents/page?key=` | The page to open for one document, as `{ state }`: `page` with its `path` (without the site's `base`) and `own: true` when it is the document's own page, `none` (every route is in the book, every sampled page was looked at and none shows it), `pending` (still finding out; ask again later) or `unknown` (this build cannot tell). Only `none` means that no page was found. See [the page of a document](#the-page-of-a-document) | 200, 400 `missing-query`, 404 `unknown-document`, 500 `changes-unavailable`, plus the bundle errors |
| `GET /api/documents/page-kinds` | `{ collections }`: the collections with an entry that has a page of its own in the preview node's address book (not one the settings file's `pages` alone names), for the kinds **New page** offers beside those with a permalink; `pending: true` while the node is still building its book (or does not answer), when a later request may name more. |
| `POST /api/documents/page-address` | With `{ key, value }`, a document that is not saved: `{ path }` (without the site's `base`) where the site shows it, from the node's `POST /__preview/addresses` with the draft and the images it names; `{ errors }`, the field paths that keep the site from reading it; or `{}` when no page lists it. 503 `preview-unavailable` while the node cannot be asked. |
| `GET /api/changes` | The saved changeset: the documents that differ, each with its `revision` (`null` when deleted) and its `open` fields, the documents `cms/work` created, and the broken shared files | 200, 500 `changes-unavailable`, plus the bundle errors |
| `PUT /api/changes` | A save (see the pipeline above) | 200, 400, 409, 413, 422, 500, 503 |
| `POST /api/changes/undo` | Takes saved changes back to the published version (see above) | 200, 400, 409, 413, 422, 500, 503 |
| `POST /api/changes/settle` | Records a person's answer for open fields (see above) | 200, 400, 409, 413, 422, 500, 503 |
| `GET /api/overlay` | The working copy against the bundle in the render request's shape (`{ documents, media }`), with the documents the bundle lacks | 200, 500 `changes-unavailable`, plus the bundle errors |
| `POST /api/media` | An upload to staging; with `?for=public&name=&current=`, also the public `path` it will have ([uploads into `public/`](#uploads-into-public)) | 201; a refusal answers its code: `media-size` 413 (over 10 MB), `media-type` 415 (type), `media-unreadable` 415 (not a readable image, or an empty body) |
| `GET /api/media/public?folder=&current=` | The image files under the site's `public/` folder, for the public image chooser: `{ files: [{ path, size }], truncated }`. `path` is the percent-encoded URL the site serves the file at (with the site's `base` when `current`, the value the field holds, has it), `size` is in bytes, the list is in path order and holds at most 5,000 files (`truncated` is set when the cap cut it). A live walk of the working copy, never a bundle field. Symlinks and junctions are never followed: inside the tree they are skipped, and a file name with a backslash is not listed. A file that vanishes or changes type during the walk is skipped, files are looked at 16 at a time, and the walk stops at the first additional eligible image after the cap, which makes `truncated` exact; each folder it visits is still read and sorted in full. The optional `folder` query narrows the walk to a sub-folder of `public/`. It is refused as written, with `400 invalid-path`, when it has a backslash, a `..` segment anywhere, a leading `/` or a drive letter. It is also refused with `400 invalid-path` when `public/` itself, or any part of the folder, is a symlink or junction (so a link that the default walk skips cannot be listed under its alias), or when the real path leaves the site's `public/`. A folder that does not exist is an empty listing. Registered with the working copy; no bundle needed | 200, 400 |
| `GET /api/media/source?document=&current=` | The image files under the site's `src/` folder that an `image()` field can name (png, jpg, jpeg, gif, webp, avif, svg, tiff), for its chooser: `{ files: [{ file, path, media? }], truncated }`. `file` is the path from the site folder, `path` what a field of `document` writes for it, in the form of `current`. A document with no file yet gets the file that a save would write. `media` (`{ url, width, height, format }`) is given for a file `images.json` lacks, which the editor registers with the preview when it is chosen; such a file that cannot be read as a picture is left out, and so is a name with `?` or `#`. The same live walk as the public listing: in path order, at most 5,000 files, no links followed. With the bundle and the working copy | 200, 400 `missing-query`, 404 `not_found`, 500, 503, plain-text 403 (cross-site) |
| `GET /media/source/<sha256>?path=` | The bytes of an image under `src/`, for the preview's iframe, when they have that hash; the real file, after symlinks and junctions, must be inside `src/`. Readable cross-origin, immutable, with `nosniff` and a `Content-Security-Policy` that runs nothing | 200, plain-text 404 |
| `GET /api/media/file?from=&path=` | The picture an `image()` field names, for its thumbnail: `path` is the field's value, `from` the file of the document, both from the site folder's point of view. The path is read as the image usage index reads it (relative, no leading `/`, drive, scheme or `\`, nothing that climbs out), a `:` is refused, and the real file, after symlinks and junctions, must be inside the site folder. Only png, jpg, jpeg, gif, webp, avif, svg, ico and tiff, by the real file's extension. Answered with `nosniff`, a `Content-Security-Policy` that runs nothing, `Cross-Origin-Resource-Policy: same-origin`, and an `ETag` of the bytes that is asked about on each use. Registered with the working copy; no bundle needed | 200, 304, 400 `missing-query`, 404 `not_found`, plain-text 403 (cross-site) |
| `GET /api/media/usage` | Which documents name each image. No parameters. `{ images: [{ file, usedBy: [{ document, path }] }], unread: [{ document, reason }], complete }`; see [Image usage](#image-usage). With the bundle and the working copy | 200, 500, 503 |
| `GET /media/public/<public path>` | One image of `public/`, saved or still staged ([uploads into `public/`](#uploads-into-public)) | 200, plain-text 404 |
| `GET /media/staging/<file>` | A staged image, immutable and cacheable, readable cross-origin | 200, plain-text 404 |
| `GET /api/preview-url?path=` | `{ url, origin }`: the iframe URL with a fresh token (60 s). The current build's `base` is put before a path that lacks it; the editor adds it itself to the site's own pages, so this serves a typed address. The first call of a session warms the node, and a call that comes again within the node's idle time less a minute (`renderIsolation.idleMinutes`) does not, unless the status has seen a change of the node (leaving ready, coming back, another bundle) since the last warm-up. Only for a page served on the host of `origins.cms` | 200, 400 `invalid-path`, 403 `cross-origin` (with `cmsOrigin`, the address to open) |
| `GET /api/status` | `{ bundle, builder, build, node, lastSync, syncError, renamed, changesetSize, overwrittenSize, publish, backup?, renderMode, renderSpares, errors }`. `backup` is only in hosted mode ([the backup](#the-backup-of-the-saved-work-hosted-mode)). `build.page` and `errors.upstreamBuildFailed.page` hold the address of the page that a failed build's log names (a URL path, `null` when the log names none or the address is not a plain one). `renderMode` is `fresh`, `shared` or `auto (checking)`: the mode the preview node last answered in (the `x-avc-render-mode` header of its warm and validate answers), or the configured one until it has answered (`auto (checking)` under `auto`). While the node has not decided under `auto`, the CMS warms the node every 2 s to read its mode, for at most 70 s; then it stops and logs a warning, and the status stays `auto (checking)`. Under `auto`, a node that is not ready, or runs another bundle than the one that gave the last answer, shows `auto (checking)` until it answers again. When the status sees the node leave ready, come back, or change bundle, the node is warmed again and the mode poll restarts, with no preview request needed: the status reads of an open editor drive it. Those reads only start the mode poll: an open editor's status reads warm the preview node every 2 s until it decides, for at most 70 s, after the node changes (a new bundle or a restart), which starts a render session. It happens only while the editor is open, and never under a configured `shared` or `fresh` mode. An answer of the node with no mode header (a save checked while the node was still deciding can come back that way) keeps a decided mode from the same node and bundle; from another bundle, or after the node left ready, it shows `auto (checking)`. A `fresh` from a failed check is for its node session: the status keeps it until the next preview request after that session's idle time, when the warm-up is due again and the status clears. After an idle session the status may therefore show the last session's mode until the next preview opens: that request makes the due warm, which clears it. Read every 5 s while idle and every second while a publish, build or node change runs | 200 |
| `GET /api/users` | Only with `AUTH_MODE` and for an owner, as the next three rows: everyone who may sign in, by email (`{ users: [{ id, email, name, role, linked }] }`). `linked` says whether an account of the sign-in provider is linked, and is always `false` without one. The three writes answer the same list as it is afterwards, and the log has their user ids, with no email | 200, 401, 403 |
| `POST /api/users` | Adds a user (`{ email, role }`, as JSON), with an empty name until [their first sign-in](#roles-and-the-author-of-a-commit). Emails are compared in lower case | 201, 400 `invalid-body`, 401, 403, 404 for another content type, 409 `user-exists`, 413 |
| `PATCH /api/users/:id` | Sets the role (`{ role }`, as JSON) | 200, 400 `invalid-body`, 401, 403, 404 `unknown-user`, 409 `last-owner`, 413 |
| `DELETE /api/users/:id` | Removes the user with their sessions and linked accounts. It has no body | 200, 401, 403, 404 `unknown-user`, 409 `last-owner` |
| `POST /api/users/:id/invite` | Only with `AUTH_MODE=oidc` and for an owner: a new [invite link](#invite-links) for a user with no account of the provider (`{ link }`). JSON content type, no body. The link is shown this once | 201, 401, 403, 404 `unknown-user`, 404 for another content type, 409 `account-linked` |
| `GET /api/site` | The site's name, the preview origin, `renderIsolation` (`{ mode, spares, idleMinutes }`, as the site config sets it, default `auto`, 2 spares, 15 idle minutes), the versions (`avc`, `protocol`, `astro`, `node`) and `reloadPaths` (the pages the site config marks to reload, read once at start, and those the current bundle's settings file adds). With `AUTH_MODE` it also holds `signedIn` (`{ name }`), the name of who is signed in, or their own email while they have no name. Needs no bundle; no `ui` hints | 200 |
| `GET /api/diagnostics` | The problem report: the site, the versions, the OS, the remote without its user, password or query (a remote whose form does not make that certain is hidden, and so are the error lines that can quote git), the bundle's identity, the builder, build, sync and publish state, the render isolation (`renderIsolation`, the configured one, and `renderMode` and `renderSpares`, as the preview last answered), and the status errors (the build's error as its first line, and beside it the address of the page that broke, when the build's log names one). No content, no secrets; every path is relative to the site | 200 |
| `POST /api/publish` | A publish (see above); its squash commit's author is the request's actor | 200, 409, 422, 424, 500, 502, 503 |

With `AUTH_MODE` and no owner yet, each start writes a link to the log, `<origins.cms>/setup#<token>`, whose page makes the first account. It works once, for 24 hours or until the next start. So when it is used up, too old or lost and there is still no owner, restart the server: its log has a new one.

With `AUTH_MODE`, when an owner cannot sign in the usual way, whoever runs the server prints a link that works once, within 15 minutes: `npm run sign-in-link -w cms-server` in a checkout, `docker exec -u node <container> node /cms/cms-server/src/sign-in-link.ts cms.config.ts` in the image. It reads the same environment as the server. `--email` names the owner when there are several, `--set-email` corrects that owner's email and `--end-sessions` ends their sessions (after `--` with npm). `--set-email` also ends their sessions and drops the accounts of a sign-in provider that are linked to them: the earlier email may have been somebody else's.

`AUTH_MODE` is `link` (only links from the server) or `oidc` (also an OpenID Connect provider; the links keep working). It counts only in hosted mode. `config/oidc.ts` reads the variables of `oidc`:

| Variable | Default | Rule |
| --- | --- | --- |
| `OIDC_ISSUER` | `https://accounts.google.com` | The address of the provider. `https`, except for `localhost` names |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | | Required. The client at the provider, whose redirect address is `<CMS_PUBLIC_URL>/auth/callback`. The secret goes to the provider only: no build and no preview node gets it |
| `OIDC_ALLOWED_DOMAINS` | any | Domains with a comma between them. An email of another domain is refused. With Google the account must also belong to an organization whose domain (the `hd` claim) is one of them, not always the one of the email |

The provider says who someone is, and the accounts in `auth.db` say who may come in: a person with no account is refused, whatever the domain. The first sign-in links the provider's account (issuer and subject) to the user with the same email, which the ID token must carry with `email_verified: true`. From then on the account counts and not its email. With Google, the first sign-in links the account by its email when the address ends in `@gmail.com`, when the account belongs to the organization of the address's domain (`hd`), or when `OIDC_ALLOWED_DOMAINS` is set and lists both domains. List only domains of your own organization there. Everyone else needs an [invite link](#invite-links) or a link from the server for the first sign-in: a Google account made with another address, which may have changed hands, and, without the variable, an address of an organization's second domain. Their account is linked only in a browser where they are already signed in, which a link from the server does, or where their invite link was opened: after it, the next press of the button links the account. If Google is down then, the session is there all the same, and opening `/` works. One user can have an account of several providers, but a second account of the same provider is refused and logged, since an address can be given to another person. The server asks the provider nothing at start: it reads the provider's description at the first sign-in, waits at most 10 s, and tries again at the next one after a failure. The provider's tokens are dropped once the ID token is read.

#### Invite links

An owner makes an invite link for a user with `POST /api/users/:id/invite` and sends it themselves: the server sends nothing. It is `<origins.cms>/sign-in#<token>`, and the token is 256 random bits, of which `auth.db` keeps only the SHA-256. The link signs nobody in. It opens the sign-in page and lets the user's first account of the provider be linked, when the provider's verified email is the one that was added, also for an address that Google does not answer for. Whoever else gets the link needs an account with that email. The token waits in a cookie of the browser for an hour; after that the link can be opened again.

A link is good for 7 days and for one user. It is used up in the transaction that links the account, and not by being opened or by a try with another account. A new link for the same user ends the one before, and it goes with the user and with a change of their email. A wrong, used or old link gets the same page.

Any route can also answer `421`, `403 cross-origin` (writes), `404 not_found`, `503 busy` (the repo lock stayed busy for 30 s) and `500 internal_error`. While the server [stops](#stopping), every method but `GET` and `HEAD`, and `GET /auth/callback`, answers `503 busy` with `Retry-After`. Keys travel as query parameters (D10), and every key-indexed table uses `Map` or `Object.hasOwn` (D15).

### The page of a document

`GET /api/documents/page` answers from the node's [address book](preview-render-server.md#the-address-book-srcbook), which `preview/address-book.ts` reads through the preview client. The rules are in `preview/document-page.ts`; the first that finds a page wins:

1. **Its own page:** the address that `pages` of the settings file gives it, then its permalink, then the address whose `own` it is in the book, then the name rule for a page at a fixed address (`cms-contract/src/page-owner.ts`, which the editor and the site report use too). An address that the settings file or the permalink gives must be in the book, unless a route that could not be listed, or one rendered on demand, may answer it.
2. **A page that shows it** (`shows` in the book's samples): the home page first, then the other fixed addresses, then the rest. A page that only read the document does not count.
3. **The own page of a document that names it,** from the saved working copy, once the node has searched its pages at least once.

The answer carries `own: true` for the first rule alone. While the document has no book yet, the address that the settings file or the permalink gives it is answered without a check, as its own. With no page, the state says how sure that is:

| `state` | When |
| --- | --- |
| `none` | The search of this bundle is over, every route was listed, no dynamic page route is rendered on demand (the book never lists its pages), every sample rendered, and each sample that read the document was looked at in full |
| `pending` | The node has not answered, is still building the book, or is still searching |
| `unknown` | The search is over but left a gap, a dynamic page route is rendered on demand, the bundle or the node has no book, or the document is not in the bundle (created since its build) |

The server keeps the last complete book, and the last searched one, until the next is complete, so a publish does not take the pages away. Pages of the kept book are answered; it never gives a `none`. Once the book of a node is final the server does not ask that node again. A book is kept in memory only, and a failed read is not logged.

### Image usage

`GET /api/media/usage` answers, for every image file under the site's `src/` and `public/` folders, which documents and fields name it (`cms-server/src/references/image-usage.ts`). It changes nothing.

```json
{
  "images": [
    { "file": "public/images/a.png", "usedBy": [] },
    { "file": "src/assets/b.png", "usedBy": [{ "document": "blog/first", "path": ["cover"] }] }
  ],
  "unread": [{ "document": "blog/broken", "reason": "parse-error" }],
  "complete": true
}
```

- `file` is the path from the site folder, not percent-encoded. Images are png, jpg, gif, webp, avif, svg and ico, and TIFF under `src/`. Links are not followed. The list is sorted and has no cap, so a missing entry never means "not counted".
- `path` is the field's path in the document's data, as an array of keys and indexes. For Markdown and MDX it is the path in the frontmatter. `usedBy` is sorted by document key, then in the order of the fields.
- A field names a file only when that is certain. Any string that is a root path (`/images/a.png`, percent-decoded, without `?query` or `#hash`) names a file under `public/`; one that starts with `/src/` also names that file under `src/`. In an `image()` field any other local path is read from the folder of the file that holds the document, bare names included, without `?query` or `#hash`. A remote address, a `data:` URL and a path that leaves the site folder name none.
- `unread` lists the documents that may name images the answer does not show: `parse-error` (the file does not parse), `unreadable` (no file, a format the CMS does not read, a link that leaves the site folder, or a failed read), `no-schema` (no usable schema, so its `image()` fields are unknown; its root paths are still counted) and `unresolved-image`. A `data:` document never has a schema and is not listed for `no-schema`.
- `unresolved-image` means a value may name an image that is not reported: a local path in an `image()` field that matches no image file (a tsconfig or Vite alias such as `~/assets/a.png`, a broken path), or a relative path to an image file in any other field, which includes `image()` fields that the schema declares under `allOf`. Aliases are not resolved, so on a site that writes them the documents that do stay listed here. An alias in a field that is not an `image()` field is not detected.
- Not counted: the body text of Markdown and MDX (including `![](…)` and imports), pages, components and styles, and root paths written with the site's `base` prefix. **So an empty `usedBy` does not prove that an image is unused.**
- The documents are the bundle's, then those that differ from the commit the bundle was built from: saves, published saves and pulled commits count before the next bundle.
- `complete` is `false` when a file that differs from that commit is neither an image nor the file of a counted document (a new document that does not parse, a new entry of a loader with its own `generateId`, a code change), and when git cannot compare with that commit. It becomes `true` again with a new bundle. **Trust an empty `usedBy` only when `complete` is `true` and `unread` is empty**, and then only within what the index reads (see "Not counted").
- The answer is built from the working copy for each request, so saves, deletes and syncs show at once and nothing has to be invalidated. On a generated site of 3,000 Markdown documents and 2,000 images it took 2.1 to 2.5 s (Windows laptop, 2026-12-24), and 7.3 to 7.6 s with 50 saved, unpublished changes, the extra being the read of the changed files that a collection list also does.

### Error codes

An error answer is `{ error: '<code>', ...fields }`. The table is generated from `errorTable` in `cms-contract/src/errors.ts` (2026-12-04): the code, the status and the fields come from the package, and the last column is written by hand. A route builds every error answer with `apiError`, which takes only a code of the table, so a code outside it does not compile.

```sh
node -e "import('./cms-contract/src/errors.ts').then(m => { for (const [code, e] of Object.entries(m.errorTable)) console.log(code, e.status, Object.keys(e.fields.shape)) })"
```

| Code | Status | Fields beside `error` | When |
| --- | --- | --- | --- |
| `misdirected` | 421 | `message` | The `Host` is not an address of this CMS |
| `cross-origin` | 403 | `message`, `cmsOrigin?` | A write whose `Origin` is not `origins.cms`; `GET /api/preview-url` from another host, which sets `cmsOrigin` to the address to open |
| `signed-out` | 401 | `message` | The server asks for a session (`AUTH_MODE`), and the request has none or one that has ended |
| `forbidden` | 403 | `message` | The role of the signed-in user does not allow the route |
| `unknown-user` | 404 | `message` | `PATCH` or `DELETE /api/users/:id` of a user who is not there |
| `user-exists` | 409 | `message` | `POST /api/users` with an email that a user has |
| `last-owner` | 409 | `message` | Removing the only owner, or making them an editor |
| `account-linked` | 409 | `message` | `POST /api/users/:id/invite` for a user who has an account of the sign-in provider |
| `not_found` | 404 | | No such route |
| `missing-query` | 400 | `message` | `GET /api/documents` with neither `collection` nor `key`; `GET /api/documents/usage` or `GET /api/documents/page` without `key` |
| `unknown-collection` | 404 | `message` | The bundle has no such collection, or no documents under that `data:` folder |
| `unknown-document` | 404 | `message` | Neither the bundle nor the documents it lacks have such a key |
| `document-missing` | 404 | `message` | The document is in the bundle but its file or entry is gone from the working copy |
| `invalid-path` | 400 | `message` | `GET /api/preview-url` with a path that is not a single-slash site path |
| `body-too-large` | 413 | `message` | A save or undo body over 4 MiB |
| `invalid-body` | 400 | `message` | A save, undo or page-address body that fails the request schema (the message names what is wrong) |
| `no-bundle` | 503 | | The site has no bundle yet |
| `bundle-invalid` | 500 | `message` | A bundle file does not parse (the message names the file and field) |
| `changes-unavailable` | 500 | `message` | Git failed while the changes were read |
| `busy` | 503 | `message` | The repo lock stayed busy for 30 s, or the server is [stopping](#stopping); nothing started |
| `preview-unavailable` | 503 | `message` | The preview node did not answer a validate (nothing was written), or the address of a draft |
| `reference-index-failed` | 500 | `message` | The delete guard could not build its index |
| `save-failed` | 500 | `message` | The write or the commit of a save or an undo failed; the working copy is restored, and the message says if that failed too. When git cannot write its index, nothing is written at all |
| `save-committed` | 500 | `message` | A save committed, but its revisions could not be read back |
| `conflict` | 409 | `documents` | A base revision, or an undo's list of revisions, no longer matches; each document comes with its current revision and value |
| `referenced-by` | 409 | `document`, `referrers`, `needsDeveloper?` | A delete or an undo that leaves referrers |
| `invalid` | 422 | `errors` | The node's validation failed (field paths) |
| `duplicate-key`, `outside-site`, `pattern-mismatch` | 400 | `message`, `key`, `file`, `line`, `column` | A write plan the request made wrong |
| `exists`, `file-missing` | 409 | same | The state of the tree does not fit the plan |
| `read-only`, `fixed-collection`, `unwritable`, `unreadable` | 422 | same | The document cannot be written |
| `build-in-progress` | 503 | `message` | A publish waited 120 s for a rebuild; or a retry's sync found new code with a builder running |
| `upstream-changed` | 503 | `message` | A retry's sync found new code and no builder runs (`--bundle`) |
| `sync-failed` | 502 | `message` | The fetch failed |
| `push-failed` | 502 | `message` | The push was refused (auth, hook) |
| `push-rejected` | 502 | `message` | The push was rejected after 3 retries |
| `publish-failed` | 500 | `message` | An unexpected error inside a publish, or `cms/work` moved during the push (the commit is then on the remote and the save stays on `cms/work`) |
| `publish-in-progress` | 409 | `message` | A publish is running: a save or a second publish is refused, nothing written |
| `remote-moved` | 409 | `message` | The remote moved while a candidate built; publish again |
| `build-failed` | 424 | `message`, `firstError` | The candidate did not build; nothing was pushed. `message` is the sentence; `firstError` is the error: a thrown error with the lines up to its stack line, else the lines under it; at most 10 lines and 1,000 characters, redacted |
| `media-type` | 415 | `message` | An upload whose type is not PNG, JPEG, WebP, AVIF or GIF |
| `media-size` | 413 | `message` | An upload over 10 MB (`MAX_UPLOAD_BYTES` in cms-contract). The editor refuses such a file before it sends it, so this answer is for other clients |
| `media-unreadable` | 415 | `message` | Bytes that are not an image the CMS can read: also an empty body, SVG, TIFF and a decompression bomb |
| `internal_error` | 500 | | An error that no route gave a meaning. The answer holds nothing of it; [the log](#unexpected-errors) does |

### Unexpected errors

An error that a route throws and gives no meaning answers `500 internal_error` (`http/unexpected-errors.ts`), also when what was thrown is not an `Error`. An error that carries its own answer, as Hono's `HTTPException`, keeps it. The log gets one `error` line `Unexpected error`, with the `requestId` of the request's [line](configuration.md#4-logs-and-state), the `route`, and `error`: the stack and the stacks of its causes, and no other property of the error. A thrown value or a cause that is not an `Error` is written as it is when it is a text, a number or the like; of an object only its kind is written, and its `message` and `code` when they are text. For a failed git command (a `GitError` or `RepoError`, also as a cause) the line adds the last 1,000 characters of what git printed. The text is cleaned as the report of [`GET /api/diagnostics`](#routes) is, before it is cut: the server's own secrets (the preview secrets, the credential of the remote and the values inside its address, the secret of the sign-in provider) and the user info, query and fragment of every URL are removed. When the form of the remote's address is not clear, what git printed is hidden. Anything else that a message quotes stays, so treat the log as private. When an answer fails after its status was sent, the line is written and the connection is cut.

A request body that cannot be read to its end, as a cancelled upload, is no unexpected error: it answers `400`, and only the request line says so.

## Configuration and secrets

The site's own settings file (`anangke.json`, see [own-site](own-site.md#settings-the-site-keeps-itself-anangkejson)) reaches the server only through the bundle's `settings.json`. `site/settings.ts` adds its labels, permalinks and new-document formats under the config's `collections`, field by field, for the schema and document lists and for saves. A `hidden` collection or document is read-only in the bundle, and the planner also refuses a create at a hidden document's key. `GET /api/site` adds its `reload` paths to the configured ones; the editor reads that list once, when it starts. A save never writes the file.

The fields of `cms.config.ts` (`site`, `remote`, `branch`, `siteDir`, `previewSiteConfig`, `origins`, `publish.buildCheck`, `media.folder`, `media.publicFolder`, `syncIntervalSeconds`, `collections`, `git.author`) are in [configuration](configuration.md), checked against `config/schema.ts`. The preview token secret and the internal secret come from the environment (64 hex digits each) or are created once in `.cms/<site>/secrets.json`. Outside hosted mode, git credentials stay with the machine. In hosted mode the server reads `GIT_TOKEN` or `GIT_SSH_KEY` from its environment, and an SSH key is written to a temporary file, readable by this user only, that is removed when the server stops. The [deployment variables](configuration.md#deployment-variables-hosted-mode) are read and checked in `config/deployment.ts`; either public URL turns on hosted mode.

## What is not here

- **One site per process.** Without `AUTH_MODE` there is no login, and the server is single-user and local. With it, a request needs a session, and [the role](#roles-and-the-author-of-a-commit) says what it may do. Every request has an `actor`: one middleware (`http/actor.ts`) sets it from who is signed in, or from `git.author`, and save, undo and publish commit with it as the author.
- **Saves during a publish** are not built.
- **Windows is the platform it was built and run on** (Node 26). CI runs the main jobs on Linux, a weekly Windows job, and a weekly macOS smoke job.
