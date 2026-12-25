# Design decisions

The choices that shape AnangkeCMS, each with the reason. [How it works](how-it-works.md) shows the result. A decision is changed by a new entry here, not by editing an old one without saying so.

## Model

1. **The document is the unit of editing, drafting, validation and saving.** A document is one content entry, usually one file. This replaced "one component with props" as the unit, which could not express a page whose data comes from several entries.
2. **The page is the unit of rendering.** The preview renders the whole page with the unsaved documents laid over the built content, so components that load their own data show the unsaved changes without wiring.
3. **Regions are optional DOM patch hints.** They say where the bridge may swap HTML. They hold no data and own no content, and a page without regions still previews. The region code is kept as it is, and the sample site declares none.
4. **The changeset is the unit of publishing.** Save writes every dirty document in one step with conflict checks. Publish turns the saved changes into one git commit.
5. **The preview node is read-only and stateless.** It never writes to the site, holds no credentials and stores no unsaved changes. Saving and publishing live in the CMS server.

## Preview and rendering

6. **A shim over `astro:content`, rewritten in preview builds only.** Astro resolves `astro:content` before a plugin's `resolveId`, so the rewrite is a `transform` hook (`enforce: 'post'`) over every module under the site's `src/` that Vite compiles, except `content.config.*`. Helpers such as a content parser call `getCollection` too. Modules outside `src/` (npm packages, integration components) are not rewritten, so their reads are not overlaid.
7. **The shim supports every public call shape:** `getEntry(collection, id)`, `getEntry({ collection, id })`, `getEntries(refs)` over a mix of overlaid and built entries in order, `getCollection` with a filter, and `render(entry)`. A missing entry returns `undefined`, like Astro; `null` in the overlay means "deleted in the unsaved changes".
8. **Markdown and MDX documents travel as `{ data, body }`; JSON and YAML documents as the raw object.** A data-only overlay cannot carry the body, which summaries and `render(entry)` need.
9. **One stubbed CMS schema, two uses.** Collection schemas are often functions and contain `image()` and `reference()`, which JSON Schema cannot express. The preview build makes a copy with those two stubbed. The editor uses its JSON Schema export for forms and quick checks. The CMS asks the preview node to run the full schema before a save, refinements included, so the CMS itself never runs site code.
10. **`image()` paths are relative to the file that holds the document.** For an entry of a `file()` collection that is the shared file's folder. The CMS records each document's file, resolves unsaved image paths against it and writes new paths relative to it.
11. **Image metadata travels in the render request.** Uploads and images saved since the bundle was built are not in the bundle, and the preview node cannot read the CMS's files, so the editor sends their width, height, format and URL.
12. **Ids that contain slashes are normal.** A document key splits at the first `/`: the collection before it, the id after it, slashes included. Data files use `data:<path>`. Any string can be a key, prototype names included, so code that holds keys must not use plain-object lookups.
13. **Listing routes run `getStaticPaths` over whole collections on every render.** Measured at 0.1 to 2 ms against a 2 to 5 ms render, so no caching is needed.
14. **Data that build code reads needs a rebuild.** A static import scan of the Astro config, Tailwind plugins and stylesheet directives flags such data files, and a site config can list build-time fields by hand. The preview still overlays the whole document; the editor says once that those fields show in the preview after an update that starts when you save one, and saving one triggers a rebuild. A listed path inside a list is read at its list, so a change to any row counts.
15. **Hydrated components and inline scripts after a patch.** Astro's bootstrap scripts guard themselves, so running them again is safe. A page that needs its scripts re-run after an edit can use **Reload preview**.
16. **MDX bodies are not rendered live.** MDX frontmatter previews live; an unsaved body renders the saved body and the render reports `limits: ["mdx-body"]`. The editor says "body preview after save". Compiling and running editor-written code in every preview node was judged not worth it.
17. **Render isolation has three modes per site:** `fresh` (a child process per render), `shared` (one long-lived child, so a render timeout can stop it) and `auto`, which starts a site in `shared` when a check of the home page finds that it keeps no state, and switches it to `fresh` when a later render of a path reads fewer documents than it did before and a fresh render of the same request reads more: an edit can lower the count too, so fewer is checked before it is believed. A check that does not finish (a failure, a home page with no document list, a step over its 30 s limit) also leaves the session in `fresh`, and the next session checks again. A site that keeps content in module state can be edited. A child that fails on import backs off and reports an error instead of respawning in a loop. The pool renders the newest request per page and answers `superseded` to the one it replaces.
18. **The bridge ships in each preview bundle, and the protocol is its own package.** The bridge is the preview node's browser half, because the editor cannot patch a cross-origin iframe. Editor and bridge speak the `preview-protocol` messages, which carry a version.
19. **A size cap on render and validate bodies.** Both routes reject an oversized body with `413` before parsing it, because the overlay grows with the content saved since the bundle and a hostile client can send any size.

## Content and formats

20. **An opinionated format set.** JSON, YAML (`.yaml`, `.yml`), Markdown and MDX with YAML frontmatter. Not supported: TOML, Markdoc, TOML or JSON frontmatter, and YAML or TOML files that components import. Such documents are listed with `editable: false`, previewed as built, and the build logs a warning.
21. **A save never converts a format.** One codec per format keeps what the file had: key order, indentation and final newline for JSON; comments, order and quoting for YAML; frontmatter fences and the exact body for Markdown and MDX. For a `file()` collection only the edited entry is rewritten. New entries use the collection's `newEntryFormat`, or the first extension in the loader's pattern.
22. **YAML dates are revived.** YAML turns an unquoted date into a `Date`, JSON cannot carry one, so it arrives as an ISO string. When parsing reports "expected date" at a path holding an ISO string, the shim converts it and parses again.
23. **A site can mark collections read-only.** Their documents are `editable: false`, whatever their format.
24. **Collections without a loader stay as they are.** They get a schema entry and contribute no documents.
25. **Plain-string image fields are text fields.** Uploads go only into `image()` fields. A string that holds a `public/` path can be edited as text, and a save warns, without blocking, when the file is missing.
26. **Deleting a referenced document is blocked, and the block is resolvable.** The server keeps a reference index built from the schema. A delete answers `409 referenced-by` unless the same save changes or deletes every referrer. A read-only referrer needs a developer.

## Server, git and builds

27. **The CMS server is Hono plus plain modules.** Hono does routing only. Every route parses its input with Zod, calls a module and maps the result; the modules do not import Hono. No database and no sign-in: the server is single-user and local.
28. **Git: the remote is the truth, and the CMS change wins a same-document conflict.** A save is a local commit on `cms/work`. Sync and publish re-apply the saved documents onto the latest remote per document, not with `git rebase`. Publish is one squashed commit pushed without force. On a conflict the CMS version reaches the site and the commit message names what it overwrote. A developer's code that does not build does not hold the CMS change back.
29. **Builds and the optional build check.** The preview build runs on first start, on code changes, on build-time fields, on a protocol mismatch and after a publish. Before a push, `publish.buildCheck` is `always`, `never` or `auto` (builds only when the preview cannot vouch for the changeset). The candidate commit that is built is the commit that is pushed. Builds run in a git worktree with a scrubbed environment.
30. **A site gets its packages from the workspace.** The build resolves every package from the workspace's `node_modules`, except Astro, which is the one the site's folder resolves (its own install, else the workspace's), within `>=7.3.1 <8.0.0`; the CMS installs nothing by itself. `npm run site:deps -- <site folder>` installs, in one command, the packages the workspace lacks: the site's `dependencies`, and its `devDependencies` with `--dev`. A site that imports a package the workspace lacks fails its first build, and the log names the import.
31. **Two origins, always.** The editor and the preview run on two origins on one site (for example `cms.localhost` and `preview.localhost`), because cookies ignore ports and the previewed page runs the site's own scripts.

## Editor

32. **The editor is Preact with signals, in its own package.** `cms-editor` imports only `cms-contract`, `preview-contract` (types only), `preview-protocol`, Preact and its signals, and is bundled by the step `cms-server` already has: no second toolchain and no dev server. `cms-server` serves the bundle and never imports its code.
33. **Every editor text is a key of one typed dictionary.** Texts with numbers or names are functions, and dates, numbers and plurals go through `Intl`. The editor ships in English and Spanish, with a language select in the status bar; a language is a data change (one file and a registry entry, see [the editor](cms-editor.md#how-to-add-a-language)). Technical text from below the editor (build errors, git messages, schema validation messages) stays in English.
34. **Page-first.** The editor lists the documents the previewed page read, and the form beside the preview edits the open one. From v0.1.0 the panel shows either a list (the tab **By page**, with a button that carries the previewed page's name, such as **Home**, and the tab **All site content**) or the open document's form, and a back button returns to the list.
35. **Chromium-based browsers only for now.** The editor cannot read the frame's `401` across origins, so it checks that the frame loaded, the node is ready, and no `preview:ready` message came within five seconds; it then says the browser probably blocks the preview cookie.

## Licensing

36. **Apache License 2.0**, in `LICENSE`. `sample-site` keeps its own MIT license.

## Previews and capacity

37. **Fields are located with a probe render.** **Show in preview** and a click in Edit need to know where each field appears on the page, and the site's markup should not have to know about the CMS. The preview node therefore renders the page a second time, with a short token in place of each field value, and the bridge finds the element that holds each token. The probe render is never shown, patched or cached. The texts of JSON data files get tokens as well; a page that fails on one is probed again without them, so it keeps the positions of its collections. A click that comes before the answer waits for it. The fields of collections are capped at 5,000 tokens; past the cap the map is incomplete, and no field is marked as not shown. JSON data files have 2,000 tokens of their own; past them the map stays complete, and only the fields left without a token are unknown.
38. **Render isolation costs memory.** A site whose modules keep state between renders renders in child processes with warm spares: about 0.5 GB at rest and up to 0.8 GB at peak. A site that keeps no state costs about 0.3 GB. Hosting is sized per mode.
