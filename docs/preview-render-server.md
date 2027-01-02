# How the preview render server works (system view)

Covers `preview-render-server/` and `preview-protocol/`: the page-render model,
the front server with its gate, the bundle files and `GET /__preview/config`.
It describes the page-render model: the whole page is rendered
in memory with a content overlay, and the bridge patches the result into the
live page. The reasons behind it are in [how it works](how-it-works.md) and
[decisions](decisions.md). The process that builds,
starts and supervises this server is described in [cms-server.md](cms-server.md).
An earlier version rendered one component per
island and is gone; findings measured on it are marked below.

Numbers come from the development machine (Windows 11, Node 26, Astro 7,
16 GB RAM), on `sample-site` (the bigspring template plus additions) unless a
row says otherwise.

## In one sentence

Build the site once, keeping its pages and components as compiled code, then
run a plain Node process that re-renders a whole page in memory with unsaved
changes laid over the saved content. A small script inside the previewed page
sends the editor's unsaved changes to it and patches the new HTML into the page: no
Vite, no compiler, no file watcher and no reload.

## Why not `astro dev`

`astro dev` already renders unsaved changes, because it re-renders on every file change.
But it carries the whole toolchain for every editor: Vite, the Astro compiler,
Tailwind, the file watcher, HMR and the dependency optimizer. Most of that only
matters when **code** changes. For content edits, the compiled pages are enough.

So we split the two jobs:

- **Build** (rarely: when code changes): full toolchain, ~10 s warm on
  `sample-site`.
- **Render** (on every edit): compiled code only, a few milliseconds for a
  typical page (table in "Performance").

The pattern is Tina's live preview (a server-rendered route that calls Astro's
Container API, plus a bridge script that swaps the result into the page),
without Tina Cloud: the editor sends the unsaved changes, nothing is fetched. AstroAdmin,
the other local editor we studied, saves the file, waits for `astro dev` to
notice, polls until the page's HTML changes (up to 2.5 s) and reloads the
iframe. We skip all of that.

## Vocabulary

- **Document:** one content entry (`pages/home`, `blog/blog-1`) or a JSON data
  file that components import (`data:src/config/menu.json`). The unit of
  editing and validation (D1).
- **Overlay:** the unsaved changes of some documents, sent with each render request. The
  page reads them instead of the saved ones.
- **Region:** an optional `data-preview-region` wrapper around a component. A
  patch hint only: it says where HTML can be swapped, and carries no data (D1).
- **Bundle:** one preview build: `client/`, `server/entry.mjs` and `manifest/`.
  Built by hand it is in `.build/<site>/`; `cms-server` builds each one into
  `.cms/<site>/bundles/<bundleId>/`.
- **Manifests:** the files in the bundle's `manifest/` folder, written at build
  time: `bundle.json`, `documents.json`, `schema.json`, `routes.json`,
  `images.json`, `build-time.json`, `client-data.json`, `code-languages.json` and
  `settings.json` (the last only when the site has `anangke.json`) (see "The bundle").

## The two phases

```text
 BUILD (npm run build:sample): once per code change, ~10 s warm
 ─────────────────────────────────────────────────────────────────────────
  sample-site/                          preview-render-server/
  ├─ astro.config.mjs ─────┐            ├─ sites/sample-site.config.ts
  ├─ src/content.config.ts │            │    (where the site is, regions,
  ├─ src/pages, layouts,   │            │     buildTimeFields, port)
  │  components            │            │
  ├─ src/content/**        │            └─ src/build.ts
  └─ src/**/*.png          │                      │
                           ▼                      │
              ┌────────────────────────────────────────────────────┐
              │ astro build()                                      │
              │   site's own config                                │
              │ + @astrojs/node adapter (standalone)               │
              │ + preview integration (src/integration.ts):        │
              │     · routes /__preview/render, /__preview/validate│
              │       /__preview/warm, /__preview/config           │
              │       /__preview/anchor                            │
              │     · rewrites `astro:content` imports to the      │
              │       overlay shim (site source untouched)         │
              │     · wraps region components in                   │
              │       <div data-preview-region>                    │
              │     · adds the bridge script to every page         │
              │     · virtual module: pages, the images under      │
              │       src/, the CMS schemas, the site's config     │
              │     · scans the site for data files that build     │
              │       code reads (D1)                              │
              │     · writes the manifests                         │
              └────────────────────────────────────────────────────┘
                                   │ writes (site's dist/ untouched)
                                   ▼
              preview-render-server/.build/
              ├─ sample-site/            client/ + server/entry.mjs
              │    └─ manifest/          bundle.json, documents.json, schema.json, routes.json,
              │                         images.json, build-time.json, client-data.json,
              │                         code-languages.json
              ├─ sample-site-regions/    generated wrappers
              └─ e2e-*, browser-*/       temporary, during the test suites


 RUN (npm run start:sample): long-lived
 ─────────────────────────────────────────────────────────────────────────
              ┌─────────────────────────────────────────────────────┐
  browser ──▶ │ node src/start.ts --out <bundle>            :4401   │
              │  front server (src/serve/):                         │
              │    CSP frame-ancestors on every response            │
              │    gate: cookie, token exchange, or bearer secret   │
              │    static files from client/                        │
              │  then the adapter's handler (server/entry.mjs):     │
              │   GET  /                    prerendered pages       │
              │   GET  /_image?…            resize on demand        │
              │   GET  /__preview/config         editor origins,    │
              │                                  bundle id, protocol│
              │   POST /__preview/render?path=   render with overlay│
              │   POST /__preview/validate       check the overlay  │
              │   POST /__preview/warm           load Markdown + Shiki
              └─────────────────────────────────────────────────────┘
              no Vite · no compiler · no watcher
```

A bundle does not run by itself: `src/start.ts` (flags `--out`, `--port`, see
`src/cli-options.ts`) wraps its `entry.mjs` in the front server. `cms-server`
starts it as a child process and keeps a pipe open to its stdin; the node exits
when that pipe closes, so it leaves with `cms-server` even when the parent is
killed (`src/stdin-exit.ts`; Windows never delivers `SIGTERM` to a killed
process). `cms-server` starts it in the site folder; a start by hand keeps the
folder it is run from, so a site that reads files by a relative path then needs
its own folder.

The preview node never writes to the site and keeps no unsaved changes (D4). The media
upload route, the only run-time writer, was removed; the CMS server
stages media.

## The live preview loop

```text
 EDITOR (any editor)                 PAGE IN IFRAME             PREVIEW NODE
 parent window                       site HTML + bridge
 ────────────────────────────        ───────────────────        ──────────────────
 sets iframe.src = path ───────────▶ page loads, bridge starts
                                     (only inside an iframe)
            ◀── preview:ready { path, protocol }
 sends preview:draft ──────────────▶ POST /__preview/render?path= ──▶ match route,
 { documents, media }                 body = { documents, media }      run the page
 (even an empty one: primes the       ◀───────── { html, head,         with the overlay
  page, which may be older than        documents, limits, renderMs }
  the saved content)                  patch regions, head, body
            ◀── preview:rendered { path, documents, limits, renderMs }
 the editor learns which documents
 this page reads, and shows their forms

 (on error: preview:error { path, status, message, errors? })
```

- **Message checks in both directions.** The bridge accepts messages only from
  `window.parent` and only from the page's own origin or the editor origins it
  read from `GET /__preview/config` (never `'*'`). The editor accepts them only
  from the iframe.
  Both send with an explicit target origin. Each side ignores any message that
  fails its runtime check.
- **The bridge does the fetch, not the editor.** It runs on the preview's
  origin, so no CORS is needed. Any editor can drive it with `postMessage`
  alone.
- **Newest edit wins.** Each batch of unsaved changes gets a request id. A slow answer to an older
  batch is dropped, so the page never steps back.
- **A reload or navigation announces itself.** After the iframe reloads, or a
  `ClientRouter` navigation, the bridge sends `preview:ready` with the new path
  and the editor answers with the unsaved changes it holds.
- **Protocol version.** `preview:ready` and `preview:draft` carry
  `PROTOCOL_VERSION` (5). On a mismatch the bridge reports an error instead of
  guessing (D14).
- **Editor origins are runtime config.** They are no longer a field of the site
  config or an argument of the inline script. The node reads them from
  `PREVIEW_EDITOR_ORIGINS` (a list of bare http(s) origins, separated by spaces
  or commas) on each request to `GET /__preview/config`, which answers
  `{ editorOrigins, bundleId, protocolVersion, reloadPaths }` with `Cache-Control: no-store`.
  The bridge fetches it before its first `ready`, attaches its listeners first,
  and fails closed: if the fetch fails or the JSON is invalid it logs once and
  answers nobody. The same list builds the CSP `frame-ancestors`, so the header
  and the bridge agree. `cms-server` also reads `bundleId` from this route to
  confirm which bundle answers before it counts a node as ready.

### The patch step (`src/client/patch.ts`)

```text
 response html ──▶ parse (DOMParser)
   for each [data-preview-region] in the new page:
     same innerHTML as the live one?   yes → leave it
                                       no  → morph it into the live region
   head: set document.title, update changed <meta>
   outside regions: the markup of <body> with regions blanked out;
     changed → morph the whole <body>
   finish entrance animations
   something changed → dispatch `cms:updated` on document
     in Edit, with a field marked → dispatch `cms:reveal` again
```

- **Morph, not `innerHTML`.** idiomorph keeps unchanged nodes, which gives
  block-level stability without block regions: focus, scroll and hydrated
  widgets survive where the markup is unchanged.
- **`noscript`.** The render route cuts each one from the HTML it answers
  (`stripNoscripts`), since `DOMParser` has scripting off and would make
  elements of what it holds: styles that apply, images and frames that load, a
  refresh that leaves the page. A morph leaves the live page's own where they
  are, as loaded.
- **Hydrated components and inline scripts** follow the rules in D6. Component
  scripts do not run again on swapped HTML (see "Known limits").

### Message protocol

Defined once in the `preview-protocol/` workspace package (D14), as TypeScript
types plus runtime checks (`isDraftMessage`, `isPageMessage`). The bridge, the
editor and the render route's answers all use it.

| Direction | Message |
|---|---|
| page → editor | `{ type: 'preview:ready', path, protocol }` |
| page → editor | `{ type: 'preview:missing', path }` sent by the node's own 404 page: the address has no page, so no bridge announces itself. A browser's `GET` that no file and no route answers gets this page (in the editor's frame, only when [its render finds no page either](#pages-the-build-has-not-seen)), which is empty inside a frame and shows `Not Found` outside one; any other request gets the text `Not Found` |
| page → editor | `{ type: 'preview:failed', path, message? }` sent by the node's own 500 page: the page threw while it was loaded, so no bridge announces itself. A browser's `GET` whose answer is a 500 with no body (what Astro answers when a page rendered on demand throws and the site has no 500 page) gets this page, which is empty inside a frame and shows `Internal Server Error` outside one. A streamed answer that breaks off with an error (a component of such a page that throws while the page streams) is ended with this page while its socket is open and it sets no Content-Length or Content-Encoding, after the text it had already written, which stays in front of it. Any other error, or one that is not an Error, is passed on to the socket as it is. A 500 with a body, such as the site's own error page, and any other request go out as they are. `message` is the first line of the error, passed through `safeErrorLine`; a middleware that the integration adds to the preview build (`render-error-middleware.ts`) notes the error for the front server, and there is no `message` when the error did not pass through it. Added within protocol 4: an editor that does not know it ignores it |
| editor → page | `{ type: 'preview:draft', protocol, documents, media, draftId?, added? }`. `added` lists the items added since the last save |
| page → editor | `{ type: 'preview:rendered', path, documents, limits, renderMs, placeholders?, collections?, draftId?, own?, named? }`. `own` is the page's own document, `{ document, rule }`, when a rule finds exactly one; `named` lists the entries read by name during the render (what `getStaticPaths` read is not in it). `own` and `named` are absent from a bundle built before them |
| page → editor | `{ type: 'preview:error', path, status, message, errors?, draftId? }` |
| editor → page | `{ type: 'preview:edit-clicks', on }` turns click to field on and off (off at each page load) |
| page → editor | `{ type: 'preview:click', document?, path?, text, tag, x, y, target, offset?, href?, mark?, whole?, near?, others? }` a click on an element, with the field or the part it maps to when known. `href` is the address of the link the click is on, as the page wrote it, when there is one. `mark` is the [`data-cms`](own-site.md#marks-for-what-a-click-cannot-find-data-cms) of the clicked element or of the nearest one around it, read at the click, when there is one. `x` and `y` are the point in the frame's viewport, `target` is `text`, `image` or `other` (also for a click on the empty space of a part), and `offset` is the character position in `text`. `text` is the clicked element's text, cut at 200 characters, or for a click on a block of a body the whole text of that block. `whole` is `true` when `text` is the whole text of the link or button the click is on, and it is left out for any other click and from a bundle built before it existed: the editor then reads the words as a site's own only with it. A `mark` that has nothing to add to the answer is left out: the answer stands inside the marked element, or the mark names the page's own document as a whole. A click that resolved a field also carries `near`, what stands around the clicked element in other documents, closest first and one entry for each (of the documents first met at one element: a `data-cms` mark, then a card, then the page's own document, then the rest; the editor relies on this order), each entry being `{ document, path }`, the start that the located fields there have in common, or `{ mark }`, a `data-cms` mark of a field or section. A document that the page draws as a card (one of several of its collection side by side, with a place of its own) is named only from an element that holds it and none of its siblings: a click outside every card is about none of them. `others` holds the same for the other elements that show the clicked document. The editor uses them to tell which of several places that hold that document was clicked |
| editor → page | `{ type: 'preview:scroll-to', requestId, document, path, ifAway? }` scrolls what the page map answers for a field, list item or group into view. With `ifAway` the page stays while any part of what the outline goes round is in view |
| page → editor | `{ type: 'preview:scroll-result', requestId, found, size? }` where `found` is `yes`, `hidden` (the page has the field and nobody can see it now) or `no`. `size` comes with `hidden` when another width of the page may show the field |
| page → editor | `{ type: 'preview:shown', path, documents, complete, options?, draftId? }` the fields a probe render located on the page. Each document lists `body`, `head` and `allocated`, and may list `skipped` and `landmarks`. The document named by the last `preview:fields` also lists `own`, `parts` and `unsure`: the page map's answers for all its fields |
| editor → page | `{ type: 'preview:fields', document }` asks what the page map answers for the fields of the document open in the form. The page answers with a `preview:shown`, now and after each later probe |
| editor → page | `{ type: 'preview:highlight', kind, document?, path?, from?, draftId?, tag?, hidden?, chosen? }` marks a field (`editing`, with the text of its `tag`, the word `hidden` for a field that nobody sees now, and, for a field that names a document, its key in `chosen`) or a moved list item (`moved`), or clears the field's mark (`none`) |
| page → editor | `{ type: 'preview:hover', document, path, text?, target?, mark?, whole? }` a mouse pointer rests on a field or a part whose position is known. It carries the payload of `preview:click`: the editor reads these fields and ignores the others |
| editor → page | `{ type: 'preview:hover-name', document, path, name }` the name of that field, to draw with its box |
| editor → page | `{ type: 'preview:probe-options', options }` what an earlier probe of this page ended with. It never starts a probe |
| page → editor | `{ type: 'preview:key', key, mod, shift, alt }` a shortcut typed inside the frame: Ctrl or Command (`mod`) with S or a backslash, without Alt or Shift |

A `preview:scroll-to` lands its element in the band from 15 % to 75 % of the page's visible height, the band the editor's form uses. Nothing moves when the element is in the band already. An element shorter than the band is centered in it, and a taller one has its top at 15 %. When its section heading (the nearest earlier h1 to h6 in the same section, article, main, header, footer or li) is less than a band above it, and the element still fits in the band below the heading, the heading's top goes to 15 % instead. Each scroll container around the element is moved the same way, innermost first, and then the page. An element in a fixed box, or in view in a sticky one (a site header, for example), does not move the page, and a box with hidden overflow does not move for an element in view in it. A visitor who prefers reduced motion gets an instant scroll. The rule is a copy in `src/client/landing.ts`: the bridge does not import the editor. A click in the preview never scrolls the page. An element found by an image's alt text comes after one that shows the same field as text, so a title lands on its heading, not on the picture above it.

With `ifAway`, which the editor sends for a press in the field being edited and for the first change of a burst, nothing moves while any part of what the outline goes round is inside the window and inside each scroll box of the page around it. The path of a list item or group, sent as it is opened in the form, means the element of that part. No heading lands with it, and nothing moves down or up while its top is between 15 % and 75 %; one taller than that band gets its top at 15 %.

A `preview:highlight` of kind `editing` outlines the element of the field being edited, and `none` removes the outline. The editor sends it when a form field takes or loses focus, and when the form leaves its document or goes away. The buttons of a list row are not a field's, also where a row of one value has them in its field's frame: moving a row takes the outline away, and it comes back with the next focus on a field. What it goes round is the one answer of the [page map](#the-page-map), which the scroll and the form's icon follow too:

- **An element shows the field** (`own`): a solid line round that element, with no tag.
- **The part around it stands for it** (`near`), because the page does not show the field at all: a solid line round the card, group or section, with the message's `tag`. For a field in a list item that is that item, or a part in it, and never the list or the section around the item.
- **The page has the field and nobody can see it now** (`later`, or a `near` whose part is hidden), as in a closed accordion, another tab or at another width: a broken line round the nearest element that is seen, with the `tag` and the word in `hidden` after it ("Text: Hello · hidden"). When that element would be `body`, there is no box.
- **No place, or a place that is not sure** (`page`), such as every field of a list item that the page renders nothing for: no box. The `tag` stands alone on the top left corner of the view, fixed so that it stays there while the page scrolls (`corner` in `outline.ts`).

A tag is a line of text on the top left corner of the box, above it, or inside its corner when no room is left above, where it stays in view while the top of the box is scrolled away. The editor sends one for every field and the page decides whether to draw it; it is hidden from assistive technology. The tag on the corner is shown only when the page reads the field's document, and a new field shows it once a probe has answered for the last render with none due, so it never shows in the corner first and then moves to an element. A tag that is shown keeps its place through a change of its value, such as a switch turned on or off, and takes the new text. It has no box, line, icon or scroll. A tag that would run out of the right side of the view moves left. It follows the value as it is typed, and a highlight of the same field keeps the box's state, so the flash still comes once. The answer is read again a moment (0.2 s) after the page's width changes, a script of the page changes it or a transition ends, once for a run of changes, so an accordion that opens turns the broken line into a solid one. A field that was found keeps its outline through a render that leaves it without evidence, until the next probe answers. The outline is a single `<avc-outline>` box after `body`, fixed and transparent to clicks: nothing in the site's markup changes and nothing moves. Its line is 3 px orange with a 1 px dark edge outside it; a broken line is orange dashes with see-through gaps and the same edge. It follows the element through scrolls, resizes and patches, is cut to the scroll containers and clipping ancestors around the element, and flashes when a render changes the element's content and the last change was at least 1.5 s before, so typing flashes once, at its start. A probe's new positions never flash it, and a visitor who prefers reduced motion gets no flash. It is drawn by `src/client/outline.ts`, which the bridge loads on the first highlight that draws one (its size budget is in [quality tooling](development/quality-tooling.md)); a load that fails is asked for again at the next. 
**`cms:reveal`.** In Edit the probe chunk tells the page's own scripts which field is being edited (`src/client/reveal.ts`; what a site gets is in [own site](own-site.md#scripts-that-open-what-holds-a-field-cmsreveal)). It sends the event when the marked field changes, and for each `preview:scroll-to` without `ifAway`; a mark and the request of the same focus send one. No field is said a moment after the mark goes (100 ms, or 1 s after a click in the page, whose field the editor may still be opening), and at once when Browse comes on. A listener's `waitUntil` holds the scroll and its answer, and the outline is put again after it. One wait runs at a time: a newer request, another mark or none, a click in the page, Browse and a navigation drop it, and a dropped request gets no answer, since `no` would read as a field that the page lacks. After a patch the event is sent again in the same task, after `cms:updated`. The patch has read the styles of the closed state by then, so the probe finishes the finite animations that started during the event on the element of the field and on its ancestors.

**A Markdown body** is one box, from its first block to its last, with the tag on its corner. The blocks are the ones a click opens the body from, by the same rule, and the box goes round their own boxes, not their container's, which can hold the title. In a body of more than one block, only a block that shows something new flashes, by itself: one that was added does not make the ones it pushes down flash, one that only moved does not flash, and nothing flashes when a block is removed. A `preview:scroll-to` with `ifAway` moves nothing while any part of the body is in view, and else goes to its first block. The box under a resting pointer stays on the block under the pointer, also inside the body being edited.

A field that names another document, such as a `reference()` field, holds a code the page never shows. The page map puts it where the page shows that document, in the part of the page the field is in, or on that part itself, with the tag, when the document is not shown there: the preview does not go to another part to find it. The editor also sends the document's key as `chosen`. After a change of the choice the outline stays until the positions of the new render are known, then goes to the new place, and the page moves only when that place is out of view; a `preview:scroll-to` with `ifAway` that arrives before them is answered `yes` and moves nothing.

A `preview:highlight` of kind `moved` follows a list item the editor moved from `from` to `path`, and names in `draftId` the draft that applies the move. Once a render with that draft, or a newer one, is applied, the bridge scrolls the item into view as `preview:scroll-to` does and shows a tint with an arrow on it for 1.5 s: the arrow points up when the item went to a lower index, and down when it went to a higher one. It is an `<avc-moved>` element after `body`, drawn by the same chunk as the outline, and it leaves the field's outline as it is. The positions of the last probe say which items of the list the page shows and where, and those items take these places in their new order, so the tint does not wait for the next probe; the next probe moves it if the item stands elsewhere. An item that the page does not show, such as one that its own switch hides, has no place: moving it gives no tint, no arrow and no scroll, and an item moved past it is the only one tinted. An item that shows but has no text or picture of its own, such as a divider or a block that only lists other documents, is treated the same: it gets no tint, and an item moved past it is tinted at its old place until the next probe moves the tint. An item with no field of its own on the page, such as a reference, has the place that the [page map](#the-page-map) gives it. Each of several moves before the next probe starts from where the one before left the list; the editor sends one message for each, also when one draft has them all. When the positions were lost before the move, as right after another change of the list, its tint waits for the next probe rather than land on another item. The mark of an added item takes such a place from the page map too. A render that fails, or a page that reloads instead of being patched, drops the move. An item with no element of its own gets no tint, and a navigation removes a tint that still runs. For a visitor who prefers reduced motion the tint does not fade: it stays as it is, then goes.

**The box under a resting pointer.** While edit clicks are on, a mouse pointer that rests for 100 ms on the page sends `preview:hover` for the field a click there would open, at each rest, also on the same element (a link that covers a card is one target for all its fields), and the editor answers `preview:hover-name`. The bridge then draws a teal box round the element, with the name on its top left corner, so both show together. The answer draws only while the pointer has not moved since the question. A box that shows stays through a rest on the same element. Only a known position counts: where a click would search for its text, nothing is sent, or the editor gives no answer. On the empty space of a part the box goes round the part, with its name ("Section: Our boats"). On a text of a part that no field is known to show, the name of the part shows unless a field of the part holds that text. A text that is a field of another place is not looked for there, so such a click can open more than the name says. The editor looks the name up and does nothing else: it opens nothing and moves nothing. It reads the one document the message names, only when the page reads it, and keeps it as a click does; a read that fails gets no answer, and no other document is searched. There is no answer in Browse, or for the field being edited. The box goes at once when the pointer leaves its element or the page, on a press, a key or a scroll, at a new render or page, and when edit clicks turn off; it is not drawn over the flash of a change or while the tint of a moved block shows. Touch and pen get no box: the module that draws loads at the first movement of a mouse.

`added` of a `preview:draft` lists `{ document, path, tag?, mark?, go? }`: an item added since the last save, the text of its tag, and `mark` `open` (a light tint over the item until the next draft without it, with its tag while something is to fill in) or `line` (the preview's copy leaves it out, and `path` is the one it would take). Once the render with that draft is applied and its positions are known, the bridge marks each item that the page shows: the smallest element that holds its located fields, or a line after the item before it, else before the item after it. The marks are `<avc-new>` elements after `body`, with an `<avc-tag>`. An item is also tinted as `go` brings it into view, and when it was a `line` before: the `<avc-moved>` of a moved list item without its arrow, with the same colour, fade and behaviour under reduced motion, and the corners of the item; it fades into the light tint of an `open` item. It is not drawn again by a later draft, and not while edit clicks are off. The marks stay until a later draft, and go while positions are being read again. They show only while edit clicks are on; `go` scrolls either way. `go` is a number that is new for each item to bring into view; the bridge scrolls to it once. An item with no located field gets no mark. When the nearest box round its fields also holds the item beside it, the children of that box that show this item and not that one are its own: the first takes the mark, the tint and the scroll, and a line goes after the last of the item before it, or before the first of the item after it. With no such child the item gets no mark: a box round the whole list would mark nothing. A line with no such place shows its tag on the corner of the view. A field of an item that has a line is not on the page, so it gets no box and no tag, and a `preview:scroll-to` for it is answered `no`: the line is its only mark. When an item of the page stands at that place in the list, the path is that item's, and it is marked and scrolled to as any other.

An element with no box of its own, such as the `display: contents` element around an island, is stood in for by the one element inside it that has a box. With none or several, the outline and a scroll go to the nearest ancestor with a box, never to `body`, and a moved item gets no tint.

The editor sends an optional `draftId` with its unsaved changes and the bridge echoes it in its answers, so a late answer is matched to the batch it belongs to. Protocol 4 adds `preview:highlight`, `preview:probe-options`, `preview:key` and the newer fields of the messages above. Protocol 5 adds `preview:fields` with its answers in `preview:shown`, and a scroll request no longer says whether a part of the page may stand for the field. The bridge sends `preview:key` only for a real key press (`isTrusted`) that is one of the editor's shortcuts, and only then cancels the browser's own action; every other key is left to the page. A site script runs in the same window as the bridge, so it can post any page message to the editor itself; the rule above is about what the bridge sends.

The options of `preview:probe-options` are `{ json?: false, exclude? }`: `json: false` asks for no tokens in the values of JSON documents, and `exclude` lists, per document, fields that get none. The editor keeps what `preview:shown` reported, in memory, per bundle and page, and sends it back once per `ready`, just before the first draft after that `ready`. It sends the list of excluded fields back only while the unsaved and saved changes of that draft are the ones the probe ran with; `json: false` it always sends. The bridge passes it to the render route as `probe` (`true` or the options). The route applies both: an excluded field keeps its value and is named in `skipped`. Options with an unknown key, or with more than 5,000 excluded fields, are refused.

Protocol 5 is fixed at the first release that ships it (`v0.1.0`): after that tag, any change to a message's shape or to what a path means needs a version bump. A preview bundle built before a protocol change must be rebuilt; the editor refuses a mismatch instead of guessing.

A **probe render** is a second render in which the overlay replaces each field it hands to the page by a short token, so the bridge can find the element that shows each field. That is how Show in preview and click to field locate a field without the site's markup knowing about the CMS. The fields of collections are capped at 5,000 tokens (`complete: false` when the cap is reached); JSON data files have a limit of their own. Entries get tokens in the order they are read, so two kinds of entry have up to 500 more past the cap: the one whose id the address shows, and the ones the page reads by name. The other entries past the cap have no positions, which is a known limit.

The strings of JSON data files (a menu, the site settings) get a token too, with the paths of the inferred field tree and a limit of 2,000 tokens of their own, which does not set `complete: false` when it is passed. The probe leaves alone, and names in `skipped`, the values that are not texts of the page: image paths, numbers and sizes, hex colors, the fields of `buildTimeFields`, and the fields past the limit. The image paths it also names with their values in `probe.pictures` (`{ base?, fields: [{ document, path, value }] }`), and the page finds each by address ([pictures by their address](#pictures-by-their-address)). It also names every field of a file whose values can reach the page without the probe: a file that a client script imports (`client-data.json`), or that a site module read while it loaded. The texts at the root of a file are named as well, because a named import (`import { title } from './site.json'`) reads them as plain values that the overlay does not see. Whether the page shows a skipped field is unknown unless it was located, so the editor never says that the page does not show it.

Site code may compute with a value and fail on its token: a currency code, or a date. When the error of a probe quotes the token, the route leaves a field without a token, names it in `skipped`, and renders the probe again. It first leaves out only the field the error names, so that one bad value costs no other field its position. A place is a field's path with the items of a list taken as one, in the same collection or data file, such as the `icon` of every item of a list. Every field of a place is left out, and loses its position, when a second field of that place fails, and from the third new attempt on already at the first failure there, so that several bad places still fit. Fields that would not have failed by themselves then lose their positions too. The route renders again at most 5 times for one request, and starts no new attempt once 2 s have passed since the first one began. Each attempt numbers its tokens after those of the attempt before: a site that keeps a value from an earlier attempt then shows that attempt's token, which the answer lists for the same field, so the value keeps its position. An error that quotes such a token is not tried again. The log calls such a render a marker render, and says which field each new attempt leaves out, or whose place. An error that quotes no token is not tried again this way. A component that looks a value up in a table and reads from the result (`table[value].field`) gives such an error for a token, `Cannot read properties of undefined`: its page gets no positions from the render, apart from what the request with `json: false` below recovers when the value is in a data file, and so no field icons, notes or outline for the rest. The page still shows and edits. Write `table[value]?.field`, and only that field loses its position. All attempts share the probe's time limit in the bridge.

A page's address may be made from a content value, as a tag page is, or a post addressed by a slug field. With its token the value gives another address, so `getStaticPaths` lists no path for the page asked for. The route then looks for the tokens in the `params` of those paths, leaves every field of their places without a token and renders again, once, within the same 5 attempts and 2 s. A field of such a place has no position on that page only: on a page whose address holds no token it keeps its own. The search ignores case, and reads a value with no token again with its letters and digits alone, since a slug may split a token at its digits. A token that the site cut short, hashed or replaced is not found, and neither is one in a list of paths that the site keeps from an earlier render: the answer is then `404`, as for any address the site does not have.

When the route answers a probe with 404 or 500, the bridge asks once more with `json: false`, and the page keeps the positions of its collections; a timeout or another failure is not asked again this way. The visible page is never touched by a probe.

A token can change what a page does without an error: the sample site prints "Icon not found" for an icon name with a token in it. The bridge compares the tag names of all elements under `body`, in document order and without what a `<noscript>` holds, between the probe's HTML and the HTML of the render. When they differ, it asks once more with every field whose token is in neither the body nor the head added to `exclude` (only in a document with another field in the body, so that a document the page reads and does not show is still reported as not shown), and sends one `preview:shown`, for the second answer. When the second probe fails, the first answer is sent, without the list. A page change takes two probes at most: after a probe that was asked again with `json: false` there is no other, and neither is there when the list would pass 5,000 fields. The editor sends the list back after the next page load, so that page probes once. A change that drops the positions of the page (a list item added or moved, or a switch turned on, for example) drops the whole list, but not `json: false`: it can turn on what a listed field shows, in its own document or in another. After such a change the page may be probed twice again, and a held click waits for one probe's time limit only: when two slow renders take longer, it is answered without a position.

A probe starts when the browser is idle, or 100 ms after the render. The limit is short because the browser reports no idle time in the editor's frame after a page change. A click on the page that has no position while a probe is due or running is held and answered with the probe: by position when it has one, by the text otherwise. "Due" includes the pause of one second after a structural change (a list item added or moved, for example), and a held click or scroll does not wait it out: its probe starts at once. After the page's last probe failed, a click or a scroll request that finds no position, with none due, starts one more probe and is held for it, at most once in 30 s. The editor's requests for the field being edited (`ifAway`) and for a list item or group being opened are scroll requests of this kind and share that limit; in practice the editor sends neither once it has heard of the failure, because the page then lists no field. On an element with several fields (a button has a label and a link) the visible text wins.

A `preview:scroll-to` is held in the same way when its answer would be `no`, or when the paths of the document may name other items now. For the same reason, while a probe is due, the field of such a document is not looked for by the text it had: that text can be at another item by now. One click and one scroll are held at most, each for at most the probe's time limit (5 s). Apart from a request whose `cms:reveal` wait was dropped, every scroll request gets exactly one answer: one that a newer request replaces, that a click in the page overtakes, or that belongs to a page that is gone is answered `no`. A held click that is replaced, or whose page is gone, is dropped, and so is one held while edit-clicks is turned off.

A position is a chain of child indexes from `body`. At each level the scripts, styles, links and `noscript`s are counted after all the other elements: a patch leaves them where they are on the live page, while a render has them where the site writes them, such as right after the element of the component with the script.

A position is used only when the probe's page and the last render have the same elements on the way to it; otherwise the click is answered by its text. A string or a link also needs its element to show the field's value: the one in the unsaved changes, or, when that value is the same as when the probe ran, what the probe's page had there (so a value the site formats keeps its position until it is edited). A string value is a link only when all of it is a URL, a path or one Markdown link.

`own`, `parts` and `unsure` in `preview:shown` hold paths of the asked document: the fields and parts that an element shows (also one that nobody sees now), the parts that stand for a field in them that has no place, and the ones whose place is not sure. `stepOf` in `preview-protocol` reads the answer for one field from them, the same that the page's own resolver gives, so the form's icon shows exactly when the outline has something to go round. The page does not answer for every document at once: on a large page that takes half a second. A field located only in the page's `<head>` is in `head`; a scroll to it is answered `no`, and nothing is said of the fields beside it in the same group. The `data` of a Markdown document holds its frontmatter, so it is no group; a group named `data` in a data file or a JSON entry is one.

`landmarks` lists the body's located fields by the `header`, `nav`, `main`, `aside` or `footer` element around them. The outermost one counts, so a menu inside the site's header is in `header`.

A click is looked up once, for the element it is aimed at. That is the element the browser names, except under a link's cover, in two cases: a pseudo-element or an empty child covers other elements and the point is outside the link's own boxes; or the element hit is no picture, the point is on none of the text it holds itself, and the first element beneath that is not in the link does not hold the link and lies wholly inside the box of the element hit (a link laid over a card). Then it is the element under the cover, and `text`, `tag`, `target` and `mark` are that element's. What the element is for comes from [the page map](#the-page-map). The `placeholder` of an input or a textarea has a position. A click held for a probe is looked up again only when the probe brought new positions.

While edit-clicks is on, `iframe`, `object` and `embed` take no pointer events (a second adopted sheet, beside the crosshair's), since an embedded page keeps its clicks to itself. For a click or a resting pointer inside the box of one, the bridge turns that sheet off, asks what is on top there and turns it on again, in one task. A frame on top is what the click is aimed at, with `target: 'image'` and an empty `text`; what the site lays over a frame, and a frame the site lets clicks through, keep the answer they had. A movement of the mouse asks nothing until it rests, and a page with no frame under the point asks nothing more. A frame inside a shadow root keeps its pointer.

A preview build sets `import.meta.env.CMS_PREVIEW` (to `true`), so a site can write its marks there only. The live build does not set it.

A click on any block of a Markdown body (a paragraph, a list, a quote) resolves to that body, although only its first block and the line that ends it have a token: the block belongs to the nearest body that starts at it or before it in the same container. A body that starts with a quote starts at the whole quote. The message carries the block's whole text and the position of the click in it. A click in the space between the blocks opens the body without a position, but not in the card of another document, where the space is for the card.

**The end of a body** has a mark: a second token at the end of its last plain line, which is no position of the body (no place that shows it, and no part of a comparison of its words). Every element from the first block to the block with the mark is the body's. When the body shows nothing after that block, nothing after it is: the site's author card or share links that follow in the same container are not part of the body. When it does (a code block, HTML, a table, a component, footnotes, or a picture or link alone come last), the elements after the mark follow the rule of a body without a mark. The mark is never put where it would change what a line is, also not inside a quote or a list: a rule, a link or footnote definition, the underline of a heading, a line of a fence, of HTML or of a table, or an MDX import, export or component line, blank lines inside such a block included. Nor on a line that holds only links, pictures or addresses: a plugin can make a figure or a player of such a paragraph, and would not with the mark behind it. A body with no line for it has no mark.

Known limits of the positions:

- A body has its positions from its first plain block on. When it starts with a code block or HTML, a click on those is answered by its text.
- Where a body has no mark, or shows something after the block of its mark, the site's own elements after it in the same container resolve to the body too, and are inside its outline. Links, buttons, forms, headers, footers, menus and `<main>` do not when they are in the container themselves; inside a wrapper element there they do.
- What a plugin adds after a body that ends with its mark, as a sibling of its last block, is outside the body.
- Where a plugin wraps the parts of a body in elements of its own (a `<section>` for each heading), the first and the last block are not siblings, so the mark says nothing: only the blocks beside the first one resolve to the body and are inside its outline.
- After a structural change (a list item added or moved), or the first unsaved change of a document, no part stands for a field until the next probe; a scroll that needs one waits for it.
- On a page that the markers put in another order (a sorted list), a text typed so far that is a part of a neighbour's ("Mi" beside "Mike") can outline the neighbour until the text differs.
- A value that the site cuts short (an excerpt) has no position, and a number gets no token: a click on one names the part it stands in, and the editor looks for the text in that part first.
- A value that the site formats or changes, once edited, has no position until the next probe.
- A JSON data file whose root is a list gets none.
- A token can change what a template does without an error: with `config.layout === 'grid'`, or a text of a data file used as the id in `getEntry`, the probe takes another branch than the visible page. When the elements differ, the second probe leaves those fields alone, and they are named `skipped`. A change that keeps the elements (another text in the same place) is not seen, and a block that only the visible page has is then missing from the probe.
- After a probe that was asked again without JSON tokens, the fields of data files have none on that page until the next build of the bundle, also when the value that failed is corrected before.
- A browser without `requestIdleCallback` (Safari) starts no probe: no field has a position, and a click is answered at once by its text.

`documents` maps a document key to its raw value (`null` means deleted in the
unsaved changes). `media` holds the metadata of images that aren't in the bundle (D12).
`limits` lists what a render could not show: `mdx-body`, `schema-refinement`,
`image-placeholder`, `markdown-plugins`, `code-language:<name>`. `image-placeholder`
means an empty or unresolved image in the unsaved changes shows the bundle's smallest image. `markdown-plugins` means a Markdown
document in the unsaved changes rendered as plain Markdown, without the site's plugins and highlighting:
a plugin threw, or the site's astro.config (which holds its `markdown` config)
failed to load. The worker logs that load error once, with its first line, and
the editor's status bar shows a note while the last render has the limit. The
warm call loads the markdown config only for a glob collection whose pattern can
match Markdown or MDX; Markdown bodies from a custom (non-glob) loader are not
preloaded, and the first render of such a body loads the config.

A page that cannot be rendered answers `500`, `503` or `504` with the first line of
the error, which the editor shows. The line passes `safeErrorLine` (`error-line.ts`)
where it leaves the node: values of environment variables that look like secrets,
secret query values and what follows `Bearer` are replaced, the sign-in part of an
address is replaced by `***`, folders of the server are cut from paths, and the line is capped
at 300 characters. Known limit: an unquoted path with a space,
outside the site, temporary and home folders, keeps what follows the space. The log
keeps the whole error.

### Pictures by their address

A picture path of a data file gets no token, so no site can break on one. The page finds its field by address instead (`src/client/page-pictures.ts`): an `<img>` or a `<source>` with that address in `src` or `srcset`, or a `<video>` with it as `poster`. The address is the value itself, or the value under the site's `base`, also as the `href` of Astro's `_image` endpoint, with URL escapes read on both sides. Every element of the page with the address counts, such as a logo in the header and in the footer. Of fields with the same value, the one whose part (the list item, group or file that holds it) shows something in the nearest element around the picture that shows any of their parts, no further out than the outermost `header`, `nav`, `main`, `aside` or `footer`, takes the picture; otherwise none does, and a click stays as it is for a place with no field. A picture that already has a field by its position keeps only that one. The field stays listed in `skipped`, and the page map answers for it like for any other.

Known limits:

- A path the site builds, hashes or rewrites (`/_astro/logo.x1y2.png`, another host, an added query, an image service other than `_image`) is not matched.
- A CSS background picture, an SVG drawn into the page as code, a picture a script loads later from a `data-*` attribute and a link to the file have no place.
- A path inside a value the form edits as JSON is not named, nor is a value longer than 2,000 characters (an inline image).
- Another picture of the page with the same address counts for the field too, also when the site did not take it from the field.

### The page map

The page map is one model of which element of the page stands for each document, group, list item and field (`src/client/page-map.ts`, over the tree of `page-nodes.ts` and the evidence of `page-evidence.ts`). It is read in both directions: from a field to its element, and from an element to what a click there is for. The outline, its tag, the scroll and the form's icons and marks follow the first direction, clicks and hovers the second (`page-hits.ts`).

It is a pure function of the page and of one probe render. It is built again after a change of the page, but not after one of a `style` or a `class` alone, which a page can animate without end: whether an element is hidden is read each time the map is asked. It is built from all the evidence at once by five rules:

1. **Evidence.** A position of the probe render that still shows its field, a text that moved, a `data-cms` mark, and a [picture found by its address](#pictures-by-their-address). Only a text that an element showed, or the text of a link, is looked for elsewhere, never the text around an attribute. A position of a text that no longer holds is looked for on its own when another position of the same marker holds as a text (not only as a label or another attribute): the one element with the same tag name and the same landmark that shows what the field says now (the probe's text, or for a field edited since the probe its new value, since a text edit starts no new probe) that is not yet evidence of the field and where no text of a marker holds (none when there are two or more; an element whose child shows the same text does not count). This covers a template that compares a value, such as `status !== "open"`: in the marker render the value carries a marker, the comparison fails, and the block around one position has one element more or less than on the page. A field of which no position holds is looked for by its text alone, which must stand on the page once; an edited field is not looked for so, as another element can show its old text. Each says how the value is present: as a `text` (also the `value` of a button or text input), as a `picture` (an image, or the address of a link), as a `label` (`alt`, `title`, `aria-label`, `placeholder`), or only as a `carrier` (a `data-*` attribute, a script, an address that contains it). A carrier proves that the page reads the value and gives its field no place; a click on an element that only carries values of one document, and holds nothing else of it, is for that document. A `<source>` stands for its picture or player.
2. **Trust.** A mark is the site's own word and comes first: before the document that a marked field names, before a text or a picture, also outside the part the field is in, and an element marked for a node is always sure. A text or a picture comes before a label. A place in the card of another document comes after every place outside one, unless that document names this one: such a text speaks of the card first. Of equals, a position that holds comes before a text found by searching for it, but not for the page's own document. For the page's own document, a place in the main part comes before one in a header, menu, aside or footer. A label beside a text of the same value does not stand for that text while nobody sees it: a hidden title answers with its own place, not with the picture that repeats it. A label on an element around the text does, such as the name of a button whose words are hidden.
3. **Boundary.** An item with siblings on the page, in a list or among the documents of one collection, takes the largest element around what shows it that holds nothing of a sibling and nothing else of its own document. Documents of one collection are siblings when the page shows mostly the same fields of them, as cards do: at least half of the fields it shows of a document it shows of another one too. Settings files share a collection and are no siblings. Any other part takes the smallest element that holds its fields. A document of which the page shows only values of lists, such as a tag in an index, has no part. A list that shows one of its items stands where that item is, and for no other field. A place lies in the place of the part around it.
4. **References.** `probe.references` lists the fields that name another document, `{ document, path, target }`. Such a field stands where that document stands, in the part of the page the field is in. The document counts wherever it stands on the page only for a field in no part of its own document (not for a card, which shows the one it names or none), and for a field whose part shows nothing of its own, when the document shows once. The list is absent when there is none, and from a bundle built before it. `probe.items` lists the list items whose data has an `id`, `{ document, path, id }`: a `data-cms` mark can name one as `[id=…]`, and the page finds its place in the list by that. Only lists that the schema describes are listed, not those inside a value edited as JSON.
5. **One answer.** A field has exactly one answer, the first of these that holds: `own` (an element shows it), `later` (an element shows it, and nobody sees that element now), `near` (the nearest part around it stands for it; for a field in a list item, no part further out than the innermost item it is in, so a field of an item that the page does not show has no place, while the item itself and a value of a list of single values still have the part around their list, up to the item that list is in), `page` (the page reads its document, or is about it, and has no place for it: the corner tag), `none` (the page has nothing of its document). A field found only in the head answers `page`.

An answer that is not sure is `page`, never a box. An item's element is not sure when it also holds a position that was a sibling's and now shows something else. It is sure again when a known field stands at that same position, or when that sibling stands beside the item.

A click is for the innermost place that holds the clicked element. From the element outwards, the first of these that an element has is the answer:

1. a mark, but after a text of what it names, then a text, a picture, a label. A label of an element around the clicked one counts only when the click is on a picture or an icon inside the nearest link or button, and the label is on that link or button or inside it;
2. the innermost part whose place it is;
3. the document whose values it only carries;
4. for the clicked element alone, the one field whose text stands inside it. In the card of another document it counts only when it is all the text of the element.

The walk stops with no answer at `data-cms="none"`, and at an element whose field, or whose part, is known only from texts that were looked for: such a text can stand somewhere else by now, so it takes no click and no hover, and the editor looks for the clicked text. The page's own document as a whole has no place in either direction where that place is all of the main part, with or without a wrapper element: a field with no place of its own answers `page`, and a click there is for nothing. A section, group or item keeps its box, also when it is all that the page shows. **The one exception to the map** is a click in a Markdown body: the body has one position, at its first block, and the click rule for the blocks after it stays beside the map (`src/client/click.ts`).

Limits:

- A value that is only in a `data-*` attribute has no place of its own.
- A value in a `style`, attribute or element, has no place.
- A picture and a Markdown text are known by their place alone, and a text that several cards share says nothing of which card it is. When a script of the page puts such cards in another order with no new render, the card at a place is still taken for the one that was there before.
- A mark that names no real document is a place all the same, since the page cannot know it: a click inside it reaches nothing around it. Where the marked element itself shows a field, the click carries that field too, and the editor opens it when the mark names nothing; elsewhere the editor looks for the clicked text.
- An item made of several elements side by side (a term and its definition, a column of a table, a block that draws one section per entry) stands at the first of them.
- A list printed as one line of text gives each of its items the whole line.
- A field whose value the page's address is made from, such as the tags on a tag page, has no position on that page. Where the address cannot be traced to its field (the site cuts or hashes the value, or keeps its posts or tags in a variable of a module), the page has no probe render, and so no map.
- A field that a script of the page shows at some widths only, by adding it to the page there, has no place at the other widths: only what is on the page and hidden is offered at another size.
- On a page that a probe render puts in another order (related posts, chosen by their tags), a text being typed is not found until the next probe render, and until then the answer for an item beside it can be the corner tag, or a box that is too small or too large when no other sibling is known.

A new behavior of the map is a change to one of the five rules, a new page in the tests, or a line in this list. It is never a branch for one case.

The tests have one small page per shape of content, with the answer of each field beside it (`test/page-map/shapes.ts`). On these pages and on all pages of the sample site, `test/browser/page-map.browser.test.ts` checks in a real browser that the place of a field answers a click with that field, that every field has one answer with an element to match and that the form's icon says the same, that the items of a list stand in elements of one kind, that a place lies in the place of the part around it, and that a carrier gives no place. What a page shows is read from the evidence, not from the map. The parts of a document, of the page's own and of a card are checked for the places in them; the texts of a shared document stand anywhere. That typing in one field changes the answer of no other is checked for each text of the small pages, and for one title of one page of the sample site. A page that breaks a check on purpose has the exception written beside it. `test/browser/judged-pages.browser.test.ts` holds a few pages of public templates, frozen with the answer the map gave for every field, the ones known to be wrong marked ([the fixtures](../preview-render-server/test/fixtures/judged-pages/README.md)).

## Where the unsaved changes live

```text
  EDITOR TAB (browser memory)     PREVIEW NODE (stateless for content)   SITE FILES
  ───────────────────────────     ────────────────────────────────────   ──────────
  the overlay (all edits)  ─────▶ renders the page with it, keeps nothing  (never
  lost on tab close/reload        nothing is written at run time            written)
```

- **Unsaved changes exist only in the editor tab.** The node renders what it is sent and
  forgets it, so another tab shows the saved site.
- **Saved content comes from elsewhere.** The node has no route that returns
  saved content. The CMS server serves and saves documents. The test
  editor's read route (`GET /__dev/documents`) was removed.
- **Content saved since the last build** travels in the overlay too, so the
  editor sends every document that differs from the bundle.

A stateless node is simpler, scales by running more copies, and has nothing to
lose or clean up. Saving, publishing and unsaved changes across reloads belong to the
CMS server and the editor ([how it works](how-it-works.md)).

## One preview render (inside the server)

```text
 POST /__preview/render?path=/blog/blog-1
 content-type: json         1. request guard
 { documents, media }          · application/json only          else 404
                               · Sec-Fetch-Site ≠ cross-site    else 403
                               · body under the size cap        else 413 (D16)
                            2. parse the envelope               else 400
                            3. match `path` against routes.json
                               (static, dynamic, rest routes)   else 404
                            4. open the overlay (AsyncLocalStorage, per request)
                               · parse each unsaved document with the CMS schema
                                 (defaults, coercion, references)   else 422
                               · resolve images (bundle or media map)
                            5. dynamic route: run getStaticPaths with the
                               overlay, pick the entry whose params match
                               (listing routes: paginate over whole collections)
                            6. container.renderToString(page, { params, props })
                               the shim records every document the page reads
                            7. strip dev-only <script> references, collect
                               head data
 { html, head, documents,   ◀───
   limits, renderMs }          headers: Server-Timing: render;dur=…
                                        Cache-Control: no-store
```

**Known limit: the page's language and route.** The render goes through the Container API, which makes a route of its own from the address and does not get the site's `i18n` settings. So a render of unsaved changes gives `Astro.routePattern` as the address (`/fr/posts/a`, not `/fr/posts/[slug]`), on every site, and `Astro.currentLocale` as `undefined` on a site with `i18n`. The first load of the same page has both right. A page that picks its texts by `Astro.currentLocale` can show the wrong language while its document has unsaved changes.

### The content overlay

In the preview build only, a Vite plugin rewrites the site's
`import … from "astro:content"` (in every module under `src/` that Vite
compiles, except `content.config.*`) to a shim. The shim re-exports everything
and wraps the read functions `getCollection`, `getEntry`, `getEntries` and
`render`:

- `getEntry` and `getEntries`: the unsaved copy for a key if the overlay has one, the
  built entry otherwise;
- `getCollection`: built entries with overlay entries replaced, added or
  removed, then the caller's filter;
- `render(entry)`: renders a Markdown body at run time with the site's remark
  and rehype plugins and Shiki limited to the languages the site uses (D2).

A module that imports from `astro:content` by name, and none of these four (a
helper with shared schemas that takes `reference`, `z` or `defineCollection`),
is not rewritten. Where such a module also calls `import('astro:content')`, only
the call is rewritten. The content config may import such a helper: Astro loads
the config before the preview bundle that the shim needs exists. A module that
imports a read function, the whole module (`import * as …`) or re-exports
everything (`export * from`), and is reached from the content config, stops the
build with `ContentConfigError`, which names the file. To use one of these only
as a type there, write `import type`: Astro's base `tsconfig` keeps other
imports. A top-level `await import('astro:content')` in a file the config loads
is not supported.

Data files that components import directly (`src/config/*.json`) are overlaid
the same way, under `data:<path>` keys (D10). Because the overlay lives in
`AsyncLocalStorage`, concurrent renders never see each other's unsaved changes. The read
log is how the editor learns which documents a page uses.

The overlay runs on the server only. A client script (a `<script>` that Vite
bundles for the browser) imports the built JSON, never the unsaved changes, as with the
component-script limit under "Known limits". The build keeps overlay code out
of client bundles and fails if it finds any.

Unsaved changes are the file's raw JSON, so the shim does what Astro's loader would have
done: it parses the unsaved changes with the **CMS schema** (a copy of the collection's
Zod schema with stubbed `image()` and `reference()`, built once at build time,
D3), then turns images into `ImageMetadata` and references into
`{ collection, id }`. `POST /__preview/validate` runs only that parse and is
what the CMS app will call before saving.

#### Plugins and integrations outside `src/`

A module outside `src/` that imports `astro:content`, such as an npm plugin or
integration (for example `@astrojs/vite-plugin-astro/dist/...`), is not
rewritten. The preview build warns once per file:

> `<absolute path>` imports astro:content but is outside src/: its reads won't be overlaid in previews

The build still succeeds, but that code's reads show the saved content, not the
unsaved changes. **Workaround:** import `astro:content` from a module under `src/` (for
example `src/lib/content.ts`), or wrap the plugin's data access in such a module.

### Request contract

- **`POST /__preview/render?path=<url path>`**, body `{ documents, media }`.
  - `200`: `{ html, head, documents, collections, own?, named?, limits, placeholders, renderMs }` ([the page's own document](#the-pages-own-document));
  - `400`: the body isn't the envelope (the message names the part);
  - `403`: a cross-site request;
  - `404`: not a JSON request, or no route matches `path`;
  - `413`: the body is over the cap (4 MiB, D16), checked before parsing;
  - `422`: the overlay doesn't fit a schema (field paths in `errors`);
  - `500`: a render error, with the message for the editor.
- **`POST /__preview/validate`**: the same body, no render. `200` or `422`, with the refusals of render for the body (`400`, `403`, `404`, `413`) and `500` when the check throws.
- **`POST /__preview/warm`**: loads the Markdown pipeline and the code
  languages ahead of the first render (about 700 ms, +100 MB), on a site
  whose collections may hold Markdown or MDX bodies. Only that pipeline loads the
  site's `markdown` config, and with it the whole astro.config (a dynamic import
  of `virtual:preview-markdown`); on any other site the warm call loads nothing.
- **Any other method** gets `405`. There are no routes that write the site or
  return saved content.
- **Why cross-site requests can't get in:** another origin can't send a JSON or
  image body without a CORS preflight, and these routes never answer one. The
  `Sec-Fetch-Site` check refuses the rest.
- **`GET /__preview/config`**: `{ editorOrigins, bundleId, protocolVersion, reloadPaths }`
  (see "The live preview loop"); `500` with the reason when
  `PREVIEW_EDITOR_ORIGINS` or `bundle.json` is invalid. It loads only the build
  facts (`virtual:preview-static`: the manifest folder and the URL rules), none of
  the site's modules, so the node answers it as soon as it listens.
- **Preview builds only:** the site's normal `npm run build` is plain static,
  with no routes, no wrappers, no shim and no bridge.

### The page's own document

The render answer says which document the page is about, and which entries the
page asked for by name. It keeps apart what was read inside `getStaticPaths`
and what was read while the page rendered.

- **`named`**: keys of the entries that exist and were read with `getEntry` or
  `getEntries` during the render. Reads inside `getStaticPaths`, reads that
  module code runs while it loads, and data files are not in it.
- **`own`**: `{ document, rule }`, from the first rule that finds exactly one
  document. Absent when none does.

| `rule` | The document |
| --- | --- |
| `pages` | the one that `pages` of the [settings file](own-site.md#settings-the-site-keeps-itself-anangkejson) names for the address, when it exists. Also on a paginated page |
| `props` | the collection entry that `getStaticPaths` passes, as the props or a direct value of them. With several, the one whose id matches the address |
| `read` | an entry in `named` whose id matches a route parameter |
| `param` | an entry of a collection that `getStaticPaths` read with `getCollection`, whose id matches a route parameter. When the page's `getStaticPaths` reads none, one that the address book's listing read (see below) |

An id matches in three ways, tried in this order: the whole id, the id without
its language folder (`en/`, `pt-BR/`), or its last part. A tie finds nothing.
A paginated page (its props hold the `page` of `paginate()`) has no `own`.
Fixed pages that pass and name no entry have none either; nor does a page whose
props are only the entry's data, unless a parameter matches.

A site that keeps the result of `getCollection` in a variable of a module is
seen reading it once only. For a page whose `getStaticPaths` lists addresses and
reads nothing, `param` uses a collection that was read while the address book
listed the routes, whose names the book sends with its renders, only when the
route lists two addresses or more, every one of them matches an entry of that
collection, and no other such collection does. The `documents` list of a render answer still misses the
collection.

When no rule finds one, a render takes the document that
[the address book](#the-address-book-srcbook) holds for the address, with the
rule the book found it by: the node's front puts it in the body it gives the
render worker, and takes out any `booked` a request sends. Only a `complete` book says anything, only for the route that
listed the address, and only while the drafts have not deleted the document. A
paginated page takes none.

Both fields are optional: a bundle built before them sends neither. The bridge
sends both to the editor in `preview:rendered`, with the rest of the render
answer.

### The address book (`src/book/`)

The node lists every address of the site with its own document, and samples what
the pages read. It is built once, when the node has nothing else to do.

- `GET /__preview/addresses` answers the book: `state` (`building`, `complete`,
  or `unavailable` for a bundle built before it and for a node with no memory
  for it), `addresses` (`{ path, route, own? }`), `routes`
  (`{ route, pages, samples }`, where a sample is
  `{ path, named, read?, shows?, partial? }`: the documents the page read, those
  of them it shows, and `partial: true` when that look was not complete), `failed` (the routes
  that could not be listed, whose addresses are missing) and `searched`
  ([which page shows a document](#which-page-shows-a-document)).
- `POST /__preview/addresses` takes a render's body and answers
  `{ addresses }`: where the documents of its drafts are shown. A new or renamed
  entry gets its address from the site's own `getStaticPaths`.

The addresses come from `getStaticPaths`, with the `props` rule. A page is
rendered only when its props do not decide and a route parameter shows a
document id, and for the samples: up to three pages of each route (the first,
the middle and the last). A dynamic route with no `getStaticPaths` (its pages
are rendered on demand), `/404`, `/500` and fallback routes are not listed; a
fixed address with `prerender = false`, such as `/contact`, is listed. A document that the `param` rule finds at one address
and `props` or `read` find at another is dropped from the first: the page of a
tag is not every page with its id in the URL.

#### Which page shows a document

The sampled pages are rendered plain first, the pages of a fixed address before
the others and `/` before them. Then, one page at a time in the same order, a
page is rendered again with markers when it read a document that no address is
about and no page is yet known to show; this stops when none is left. A page
shows a document when one of its markers is in the `body`: in its text, in a
placeholder, in the value of an input a person reads, or in the address of an
image (`render/page-shows.ts`). `head`, `script`, `style`, `template`,
`noscript`, comments, `href`, `alt`, `title` and `aria-label` do not count; a
closed drawer and text for a screen reader do. An island with `client:only` has
no HTML in the render, so a marker in its `props` counts. When the marker render
of a page fails or runs out of markers, or gave no marker to a field of a
document no page is yet known to show (a field build code reads, an image path
in a JSON data file, a field left out so that the page renders), the page is
rendered once more without markers and searched for the values of the documents
it read. After a marker render that worked and did not run out, only the fields
that got no marker are searched for (`only` in the body lists them by document):
the markers already answered for the others. After one that failed or ran out,
every value is. This render has no cap and leaves no text out. A value under 4
characters is ignored, as it turns up by chance, and a value must stand on its
own: with a letter or a digit right before or after it, it is a part of another
word. The edge of an element counts as a break, and so does a letter of a script
written with no spaces between words (Han, Hiragana, Katakana, Thai, Lao, Khmer,
Myanmar). A known limit: many words of these scripts have under 4 characters, so
such a value is not compared. Such a document that no page shows costs a second
render of every sampled page that reads it.

`shows` is absent on a sample that was not looked at. `partial` is there when the
markers left values out and the render without markers then failed: what `shows`
lists is shown, but a document it does not list may be shown too. `searched` is `true` once
the search is over; until then, and in an `unavailable` book, a document with no
page is one that is not known yet.

For this the worker's render takes `shows: true` in its body (with `probe`, the
markers; without it, the values, all of them or those that `only` lists), and each of these renders runs in a worker of
its own unless the site keeps no state.

The book never delays a render or a start. Its jobs run in a worker of their
own, at the lowest process priority, during an editing session, once no render
or warm call has run for 5 seconds. A call ends that worker if it is still
loading; a job that already renders finishes. A book is built only when the
memory cap holds that worker besides the node, one live worker and the spares.
After 3 jobs in a row with no answer, no more run until the next editing
session.

### The front server (`src/serve/`)

`@astrojs/node` cannot add a runtime `frame-ancestors`, so the preview build
runs the adapter in `mode: 'middleware'` and a small Node server fronts it
(D14). For each request, in this order:

1. **CSP:** every response carries `Content-Security-Policy: frame-ancestors
   'self' <PREVIEW_EDITOR_ORIGINS>`.
2. **Gate** (`gate.ts`): a request with the internal bearer secret is allowed on
   every path. A `GET` or `HEAD` with a `preview_token` parameter exchanges it:
   each token must verify (HMAC-SHA256, the right `site`, not expired; a bad one
   is refused even when a valid cookie is present), then the answer is a
   relative `303` to the same URL without the token, with `Set-Cookie:
   __Host-preview=<token>; HttpOnly; Secure; SameSite=None; Partitioned;
   Path=/; Max-Age=43200` (12 h). Any other request needs a valid
   `__Host-preview` cookie, or it gets `401`.
3. **Static files** from the bundle's `client/` (`static.ts`). A `GET` for a path with an image extension
   (png, jpg, jpeg, gif, webp, avif, svg, ico) that has no file there is answered `302` (`no-store`) to
   `<first editor origin>/media/public/<the path>`, where cms-server has the file when it was uploaded or added
   since the build ([cms-server](cms-server.md#uploads-into-public)). See [images the build does not hold](#images-the-build-does-not-hold).
4. **The render pool** (`src/pool/`): `POST /__preview/render` runs in a child process, `POST /__preview/warm` is answered here, and `/__preview/addresses` as [the address book](#the-address-book-srcbook) says. A path with a `__preview` segment (read after percent-decoding, split at `/` or `\`, in any letter case) is taken only when it is exactly `/__preview/render`, `/validate`, `/warm`, `/addresses`, `/config` or `/anchor` under it, with no base and no slash at the end; any other writing gets `404` here and never reaches the adapter. Modes `fresh` (a use-once child per render, two warm spares loaded and warmed one at a time), `shared` (one long-lived child) and `auto` (shared, once a check of one page twice finds that it keeps no state; the check's page is the home address under the site's `base` when a page route matches it (a catch-all page included; one that does not list the home answers 404, so the session stays in fresh workers), else its first page with a fixed address (a redirect, an endpoint or a page with a parameter is no page), else the home address under the base; `fresh` when the check or a later render finds state, or when the check does not finish: that last `fresh` lasts for the editing session, and the next session checks again), from the site config's `renderIsolation` (`'auto'`, or `{ mode, spares, idleMinutes }` with 0, 1 or 2 spares; the pool lowers the spares when the memory cap, cgroup or total RAM, cannot hold them). One render of the editor runs at a time in the node (a job of the address book may run beside it), and each page keeps one waiting render (newest wins: the older answers `409 superseded`); a render over 10 s kills its child (`504 render-timeout`), except a fresh render that takes a worker whose warm-up has not completed (loading, loaded, warming or cold), which has the 30 s step limit, as do the check's renders and loads. A load or a warm-up over 30 s ends its step and kills the child, unless a render took the child: then the warm-up is abandoned and the render's own limit applies. When the warm-ups of 3 spares in a row time out, the pool starts no spare for 5 minutes and logs it once, and renders start a child of their own; any other warm-up outcome starts the count again. A child that fails to load backs off 1, 2, 4 s up to 30 s (`503 render-worker-failed`, `Retry-After`). Worst case, a fresh render that takes a spare still loading waits up to 30 s for the load and then up to 30 s for the render (a lifecycle step already running comes first, and the load's own limit starts only when the load does). Under `auto`, a shared render that reads fewer documents than its path's count (the most a shared render of it read, or what a confirmed drop left) is only a suspicion, since an edit does that too (hiding a post, removing a reference). The same request is rendered once in a fresh child, and the answer is that render's (`x-avc-render-mode: fresh`), so no page with lost documents is shown. More documents there: the site keeps state, and the pool stays in `fresh`. The same or fewer: the edit is the cause, the pool stays in `shared` with its child, and the fresh count is the path's count from then on, so the next render is not checked again. A fresh render that fails, times out or has no document list also switches the session to `fresh`, for the editing session only: the next session checks again (during the check: a check that did not finish). The second child takes its memory for that one render; with fewer than 2 spares (the memory cap or the config) there is no room for it, so the shared child ends first and the next render starts a new one. The error body is `{ error, code, message }`. Every `/__preview/` answer carries `x-avc-render-mode: fresh|shared` and `x-avc-render-spares` once the mode is known; under `auto` before the check decides, the answers carry no mode header. The workers run only while an editing session is active: a warm or render call starts it (and the spares). Under `auto` a warm call answers once the shared child is warm, and the check runs on: renders wait for its verdict, validate does not. The session lasts while the check runs, and `idleMinutes` (default 15) with no call ends it and every worker exits, so a dormant node keeps no child. The children die with the node (it kills them on exit and on signals; each child ends when its IPC channel closes).
5. **The adapter's handler:** pages, `/_image`, `/__preview/validate`, `/config` and `/anchor`, the other methods of the pool's routes, and in a preview build made with `PREVIEW_DEV=1` `/__dev/memory` and `/__dev/astro`.

A site with `trailingSlash: 'always'` builds routes that match only with a slash at the end, the node's own included. The preview build keeps the setting, since the site's links and `Astro.url` follow it, and `bundle.json` records it. For such a bundle the node and each render worker add the slash to one of the node's own routes just before the adapter (`src/own-routes.ts`). Outside the node those addresses are still written without it.

The gate is on whenever `PREVIEW_TOKEN_SECRET` and `PREVIEW_INTERNAL_SECRET` are
set (each at least 32 characters, different from each other, with
`PREVIEW_SITE`). With no secret the node refuses to start unless
`PREVIEW_INSECURE=1`, so an unprotected preview is always a choice
(`start:sample` uses it for local runs). `cms-server` mints the tokens
(`GET /api/preview-url`, valid 60 s) and calls `/__preview/validate`, `/warm` and
`/addresses` with the bearer secret.

### The bundle

What a preview build writes, and what `cms-server` and the node read:

```text
<bundle>/
├─ client/                  prerendered pages and /_astro assets
├─ server/entry.mjs         the adapter (middleware mode) and its chunks
└─ manifest/
   ├─ bundle.json           { bundleId, siteCommit, protocolVersion, schemaVersion,
   │                          astroVersion, builtAt, site?, base?, trailingSlash? }
   │                          A site with a `base` is asked for its files under it, and the node serves
   │                          them from client/, which holds them without it.
   │                          `trailingSlash` is there only for `'always'` (see "The front server").
   ├─ documents.json        every document: key, file, format, editable, buildTime,
   │                          and its revision at build time
   ├─ schema.json           the collections: loader, JSON Schema, read-only and fixed flags, body hint, visibility
   ├─ routes.json           the site's routes (the render route matches against it)
   │                          Pages injected by site integrations (`injectRoute`) render unsaved changes too: the build imports each one.
   ├─ images.json           the images imported from src/: path and a hash of its bytes (D12)
   ├─ client-data.json      the JSON data files that client scripts import;
   ├─ build-time.json       the fields that build code reads, per file (D1);
   │                          `cms-server`'s `auto` build check reads it
   ├─ settings.json         the site's anangke.json as checked, and the warnings about it (only when the site has it)
   └─ code-languages.json   the code languages Shiki loads
```

- `bundleId` is a fresh UUID per build (or `--bundle-id`), `siteCommit` is
  `git rev-parse HEAD` of the site folder (null outside a git checkout), and
  `astroVersion` is the Astro the build ran with.
- `site` is the `site` of the Astro config, written only when it is set. `src/render/site.ts` gives it to `AstroContainer.create` through
  `astroConfig`, so layouts that read `Astro.site` render. Without it, behaviour
  is as before. A `cms-server` older than this field refuses a bundle that has
  it; both ship from this repo, so the protocol version did not change.
- A build that cannot write `documents.json` (or `build-time.json`, `client-data.json` or
  `code-languages.json`, which are written in the same step) fails with
  `documents.json not written: <cause>`, for example a `buildTimeFields` file the
  site does not have. A failure to write `bundle.json`, `images.json`
  or `schema.json` is only logged as a warning; `cms-server` then finds the
  bundle invalid when it reads it.
- `cms-server` compares `protocolVersion` with its own `PROTOCOL_VERSION` and
  rebuilds on a mismatch.

## The pieces

Each source file has its unit test next to it (`*.test.ts`, not shown).

```text
preview-render-server/
├─ sites/                  one config per site: folder, regions, buildTimeFields,
│                          readOnlyCollections, fixedCollections, uiHints, body, visibility,
│                          port (the editor origins are not here:
│                          they come from PREVIEW_EDITOR_ORIGINS at run time)
├─ src/
│  ├─ build.ts             astro build() + Node adapter + integration     (npm run build)
│  ├─ start.ts             the front server around the built entry.mjs    (npm start)
│  ├─ cli-options.ts       the flags of build.ts and start.ts (--root, --out, --port, --bundle-id)
│  ├─ bundle.ts, bundle-folder.ts   bundle identity (id, commit); finds the manifest folder
│  ├─ site-astro.ts        the site's Astro: resolved from the site folder, checked against the range, linked into the bundle
│  ├─ build-packages.ts    which copy of a package a build takes for the CMS's own code
│  ├─ stdin-exit.ts        exits the node when its stdin closes (it leaves with cms-server)
│  ├─ preview-config.ts, preview-config-route.ts   GET /__preview/config
│  ├─ serve/               the front server: front-server.ts, gate.ts (token, cookie, bearer),
│  │                       settings.ts (env, CSP), static.ts (the one allowed fs reader)
│  ├─ site-config.ts       loads a site config, resolves .build/ paths
│  ├─ integration.ts       routes, shim, wrappers, bridge, virtual module, manifests
│  ├─ types.ts, virtual.d.ts
│  ├─ render-route.ts      POST /__preview/render
│  ├─ validate-route.ts    POST /__preview/validate
│  ├─ warmup-route.ts      POST /__preview/warm
│  ├─ request-guard.ts     content-type, cross-site and method checks
│  ├─ languages.ts         the code languages Shiki loads
│  ├─ render/              route matching, getStaticPaths and paginate,
│  │                       document discovery, handlers, envelope parsing, head data,
│  │                       site.ts (the Astro config's `site` for the container)
│  ├─ overlay/             the astro:content shim: context (AsyncLocalStorage),
│  │                       content API, data proxy, Markdown, media, image service,
│  │                       the Vite plugins that rewrite imports
│  ├─ manifest/            pure parts of the manifests: import scan, routes.json,
│  │                       documents.json, languages
│  ├─ schema/              the CMS schema pass: the site's content config compiled
│  │                       with stubs (flavor 1 → schema.json, flavor 2 → bundle)
│  ├─ dev/                 --dev builds only: /__dev/memory, /__dev/astro
│  └─ client/              bridge.ts and patch.ts, which run in the previewed page
├─ test/                   fixtures, helpers, e2e/ (HTTP, budgets) and browser/
│                          (Vitest browser mode, the real iframe and protocol)
└─ .build/                 gitignored: bundle, manifests, test builds
preview-protocol/          message types, runtime checks, PROTOCOL_VERSION
scripts/                   check.ts (all quality gates), graph.ts, measure-*.mjs
```

`build.ts` and `start.ts` are thin glue with top-level side effects, so they
are tested end to end rather than unit-tested. The module graph is drawn by `npm run graph`.

### TypeScript without a build step

- **Node 26 runs** `build.ts`, `start.ts`, `site-config.ts` and
  `integration.ts` **directly**, by stripping the types.
- **Vite compiles** the routes, the shim, the bridge and the editor as part of
  `astro build`.
- `tsconfig.json` is only for checking (`npm run typecheck`, `noEmit`). It sets
  `erasableSyntaxOnly`, so no `enum`s or `namespace`s, and imports use `.ts`
  extensions.

### How regions are added without touching the site

Regions are optional; a page with none still previews (the bridge falls back
to morphing the body). When a site config lists one, the integration writes a
wrapper per region to `.build/<site>-regions/<name>.astro`:

```astro
---
import Region from "<site>/src/components/BlockList.astro";
---
<div style="display: contents" data-preview-region="blocks"><Region {...Astro.props} /></div>
```

A Vite plugin redirects the pages' imports of the component to the wrapper
(the wrapper's own import stays bare). `display: contents` keeps the wrapper
out of the layout, so the page renders as before. `sample-site` currently
lists no regions: the morph handles everything it needs.

A region name may hold only ASCII letters, digits, `-` and `_`, with `/` only
between two such parts; the build refuses any other and names the region. Two
names that differ only in case (`Hero` and `hero`) share one wrapper file on a
file system that ignores case. That affects the preview only, never what is saved.

## Images

- **Images in the bundle.** The integration imports the images under `src/` of
  each type that `image()` accepts: every JPEG, PNG, APNG, TIFF, WebP, GIF and
  AVIF, and the SVGs whose file name a content entry or a data file holds. A
  path to an SVG that no published content names shows as missing until the next
  build, and a save refuses it. A file that Astro cannot measure (an SVG sprite
  with no `viewBox`, a size in per cent, a broken file) is left out of the bundle
  and of `images.json`, and the build log names it; an entry that names such a
  file is refused on save, as the site's own build refuses it. The check uses
  two functions of the site's Astro; where one is missing or does not work, every
  file the build would import goes in, unchecked or only measured, and the build
  log says so.
  An image path in the unsaved changes, `"../assets/x.png"`, is resolved against the folder of the file that
  holds the document (D5), looked up in that list and turned into
  `ImageMetadata`; `<Image>` then outputs `/_image?href=…` and the server
  resizes with `sharp`.
- **SVG drawn as code.** A click on an SVG that the page draws by `<img src>` or
  `<Image>` opens its field. One drawn into the page as a component
  (`<Logo />`) has no address, so a click on it finds the block and not the
  field. An SVG cannot be uploaded.
- **Images that aren't in the bundle** (images saved since the build; the
  upload route is gone): the editor sends their `{ url, width, height, format }` in
  `media` (D12), and the render uses the URL as is, not resized.
- **Unknown paths:** a path in neither place fails the render with
  "image not found" (500), and the editor shows it.

## Scripts and hydration after a swap

The Container API doesn't know about the build's bundled scripts, so for
components with a `<script>` it writes a dev-server reference
(`…/Hero.astro?astro&type=script…`) that would 404 and leak a local path. The
render strips these tags. The page already ran the real bundled scripts once.

**Limit:** component scripts don't run again on swapped HTML, and a component
that hydrates (Swiper, the FAQ accordion) keeps what it did on load. Morph keeps
unchanged nodes, so this only shows where the markup changed. D6 lists the
rules and the cases covered by browser tests.

## Reload mode (pages that build their DOM with scripts)

A page whose scripts build its DOM (the carousels of `landing/home-v2`) cannot be patched: a morph leaves the widget
as the server rendered it. The site marks such pages in its config, `reload: ['/landing/home-v2']` (a list of URL
paths, written without the site's `base`, which the node and the editor take off a page's address before they
compare, ignoring one trailing slash on both sides; the sample site marks `/landing/home-v2`). cms-server reads the list from the same file and passes it
to the node as `PREVIEW_RELOAD_PATHS`; `GET /__preview/config` answers it as `reloadPaths`. A standalone start (`start:sample`)
takes the config's list when `PREVIEW_RELOAD_PATHS` is absent; a variable that is set, even empty, wins. The node
adds the `reload` paths of the bundle's `settings.json` to that list either way.

The build reads the site's [`anangke.json`](own-site.md#settings-the-site-keeps-itself-anangkejson), if it has one, before
Astro runs. A problem that stops the build prints `SettingsError: anangke.json: <key> <reason>`. Its settings are merged
under the preview site config's (`src/site-settings.ts`).

A marked page that has nothing to compose with (no built page of its route, or a render with no body) is not reloaded:
its render goes to the frame without a `mode`, and the frame patches it, as for an unmarked page. The reload guarantee
is lost there, so a widget may not start until the next build.

For a marked page the render route answers with `mode`: `reload` when the frame must load the page again, `same`
when it already shows this overlay. The node keeps the newest render per preview session, frame and path for 30 seconds
(`src/reload/marks.ts`). The frame's GET of the page gets that render composed with the built page: the built
`<head>`, the render's `<body>` and the built page's own body scripts (`src/reload/compose.ts`), with
`Cache-Control: no-store`. A path with no built page uses a built page of its route (`src/reload/built.ts`);
the same serves [pages the build has not seen](#pages-the-build-has-not-seen).

The bridge does not patch a marked page. On `reload` it waits 600 ms, so a run of edits ends in one reload, then
calls `location.reload()`. The browser keeps the scroll position on a reload. The frame's URL stays the page's URL.

The editor reads the same list from `GET /api/site` (as `reloadPaths`) and, on a marked page, waits longer after the
last change before it sends unsaved changes: 1000 ms, against the usual 120 ms. A run of typing then ends in one reload
instead of one per short pause, and the typing-latency measurement (which excludes reload pages) keeps the 120 ms
pause in its 250 ms budget.

## Pages the build has not seen

The page of an entry created since the build has no file, though a render makes it. The front server fills it in, in the
editor's frame only (a navigation with `Sec-Fetch-Dest: iframe` that no file and no route on demand answers):

1. The frame gets an empty start: the `<head>` of a built page of the same route and a body with nothing but the bridge
   (`startPage` in `src/reload/compose.ts`). The bridge announces itself, and the editor answers with its unsaved changes,
   an empty set too.
2. The frame's first render is answered with `mode: 'reload'`, as for a marked page, and the reload gets that render
   composed with the built page. The page's scripts run once, with its own content. After that the page is patched like
   any other, unless the site marks it. Each new load of the address starts again at 1.
3. A render that finds no page (404) is answered with an empty page and `mode: 'reload'`. That load gets the 404 page, so
   the editor says that there is no page at the address. Once the page has been shown, a 404 goes to the editor as it is.

A browser tab gets the 404 page as before. Once the site is built again, the built file answers.

Limits:

- A route with no built page at all, such as that of a collection whose first entry is new, has no page to start from. Its
  pages stay missing until the next build.
- The `<head>`, the attributes of `<html>` and `<body>`, and the built scripts are those of the other page of the route. The
  title and the meta tags that the new page writes replace its own; a tag that the new page leaves empty or does not write,
  such as a canonical link, stays. A component that only the new page uses has no script or style there.
- The other page is the first built one whose address the same route pattern matches first. Where two patterns match an
  address, it may be of another route than the one that renders the page.
- A second frame of the same session that opens the address makes the first one load the page once more on its next edit.
- A browser that does not send `Sec-Fetch-Dest` gets the 404 page.

## Images the build does not hold

The redirect of step 3 (`serve/missing-image.ts`) keeps no list and no state. A navigation (`Accept: text/html`) and a
path that one of the site's own files makes go to the handler first: an endpoint (`og/[slug].png`), a redirect, or a
page whose pattern ends in an image extension (`badge.svg.astro`). Any other page does not count, so a catch-all page
does not answer the path of a picture. When no route takes a path, it is redirected in
place of the 404. Without `PREVIEW_EDITOR_ORIGINS` there is no redirect. Limits:

- `/_image?href=` of such a file answers `404` until the next build: Astro's Node endpoint reads the file from the
  build's folder, not through the front server.
- An image the site's own code reads from disk or through `fetch` on the server does not follow it either.
- A `crossorigin="use-credentials"` picture, or a `fetch` with `credentials: 'include'`, is refused: the CMS allows
  the preview's origin with no credentials.
- An endpoint with a catch-all pattern takes every image path, so none is redirected on that site.

## What needs a rebuild

| Change | Rebuild? |
|---|---|
| Text, order, adding or removing entries of existing collections | no (overlay) |
| Pointing to another image that's in `src/` | no |
| A new upload or an image saved since the build | no (media map) |
| Content saved since the build | no (overlay) |
| Data read by build code (`theme.json`, the `site` fields of `config.json`) | **yes** (D1, `buildTimeFields`) |
| Markup, CSS and Tailwind classes, new components or pages, schema changes | **yes** (~10 s warm) |

Tailwind classes only exist in the CSS if they appear in source files at build
time. A class built at runtime from content won't be styled. Tina has the same
limit.

## The site's Astro

The preview builds and renders a site with the Astro its folder resolves (Node walks up from the
site folder, as the start-up check of `cms-server` does): the one of the site's own packages when
[`site:install`](own-site.md#install-your-sites-own-packages) put them above the clone, else the workspace's. Nothing falls back
silently to another copy. `src/site-astro.ts` is the one resolver.

- **Supported range:** `>=7.3.1 <8.0.0`, declared as the `peerDependencies` of
  `preview-render-server`. 7.3.1 is the oldest version a real site uses. The e2e
  fixture `test/fixtures/own-astro-site` pins it and runs the build, the render
  and the overlay on it, outside the workspace.
- **Refused at build start:** a site with no Astro in reach, or one outside the
  range. The message names the site's folder, or the site's version and the
  range (`SiteAstroError`).
- **Canary only:** `PREVIEW_ALLOW_PRERELEASE_ASTRO=1` accepts a pre-release of a supported version; the weekly `astro-canary` workflow sets it, it is unsupported for real sites, and it is not part of the configuration surface.
- **Build:** `build.ts` takes `build` from that Astro's entry, not from this
  workspace's import. The Node adapter's build-time code imports `astro/errors`
  and `astro/config` from its own folder, so `resolveAstroFromSite`
  (`site-astro.ts`) routes those imports to the site's Astro before the adapter
  loads.
- **Render:** `integration.ts` links the Astro package into the bundle as
  `node_modules/astro` (a junction on Windows) when the build starts. The server
  entry and the adapter import `astro/...` from the bundle, so the render
  workers load the copy the build ran. No copy is made, and deleting a bundle
  removes only the link. The front process loads no Astro package: its request
  check uses the `zod` package that the front process declares itself (the same range as `preview-contract`, so one copy is installed).
- **Record:** `bundle.json`'s `astroVersion` is the site's Astro.
- **The CMS's own packages come from the CMS** (`build-packages.ts`). In a build, a plain import stays outside the bundle when it resolves from the site's folder, whichever module has it, so a site with Zod 3 would give it to the CMS's code. An import by the CMS's source, or by a package that was answered with the CMS's copy, gets the CMS's copy, by its file address. An import that the site resolves to the same file is left alone. Two exceptions:
  - `astro` and `astro/...` are always the site's, and so is `astro/zod`. `@astrojs/node` is always the CMS's, also when the site has an adapter.
  - `@astrojs/markdown-remark`, which renders Markdown drafts, is the one the site resolves, then the one the site's Astro resolves, else the CMS's. Only the renderer's own import gets the CMS's copy. An import by Astro or by the site finds what the site's real build finds, so the preview does not draw what the live site cannot.
- **Shared packages:** the site's code and its Astro load `vite`, `shiki`, `zod` and `unstorage` from the site's own packages, as the site's build does, when the bundle is below them. When a bundle does not reach the site's Astro, `package-versions.ts` compares the versions with the workspace's, and the build log prints one `Warning:` line that names the differences (`npm run doctor`: a `WARN package versions` line). It only warns; the build runs either way.
- **One check differs between 7.3 and 7.4:** Astro 7.3 refuses a POST that has
  no content type and no `Origin` as a cross-site form submission, and 7.4 does
  not. The render workers' warm-up call is a JSON POST, which both accept.

## Astro internals the renderer touches

Every import of `astro` or `astro/...` under `preview-render-server/`, with the files that have it. Paths are relative to that folder. The list is the result of `grep` for `['"]astro(/[^'"]*)?['"]` over the folder (tests and fixtures included), checked on 2026-12-16. Add a row when an import is added. The weekly `astro-canary` workflow runs the e2e suites on `astro@latest` and on the newest pre-release, so a break in one of these shows there first.

| Specifier | Names | Files |
| --- | --- | --- |
| `astro` | types only: `APIRoute`, `AstroIntegration`, `ImageMetadata`. `build` is taken from the site's Astro entry, not imported (`src/build.ts`) | `APIRoute`: `src/dev/memory-route.ts`, `src/dev/astro-route.ts`, `src/preview-config-route.ts`, `src/render-route.ts`, `src/validate-route.ts`, `src/warmup-route.ts`. `AstroIntegration`: `src/integration.ts`. `ImageMetadata`: `src/overlay/content-api.ts`, `src/overlay/media.ts`, `src/virtual.d.ts`, `test/fixtures/virtual-preview-site.ts`. A string only: `src/integration.test.ts` |
| `astro/zod` | `z` | `src/schema/json-schema.ts`, `src/schema/stubs-flavor1.ts`, `src/schema/stubs-flavor2.ts`. Tests and fixtures: `src/overlay/content-api.test.ts`, `src/overlay/dates.test.ts`, `src/schema/json-schema.test.ts`, `src/schema/stubs-flavor2.test.ts`, `src/schema/config-bundle.test.ts`, `test/fixtures/loaderless-site/src/content.config.ts`, `test/fixtures/schema-site/src/content.config.ts`, `test/fixtures/schema-site/src/lib/shared.ts`. `src/schema/config-bundle.ts` resolves it to the stub (line 80) |
| `astro/runtime/server/index.js` | `createComponent`, `renderTemplate`, `unescapeHTML`; type `AstroComponentFactory` | `src/overlay/content-shim.ts`, `src/overlay/markdown.ts`, `test/astro-modules.d.ts` (type only) |
| `astro/container` | `experimental_AstroContainer` | `src/render/runtime.ts` |
| `astro/loaders` | `glob`, `file` | `test/fixtures/flags-site/src/content.config.ts`, `test/fixtures/schema-site/src/content.config.ts`. `test/fixtures/config-helper-site/src/lib/schemas.ts`. `src/schema/config-bundle.ts` rewrites imports of it to the stub (line 74). `src/schema/config-bundle.test.ts` (strings) |
| `astro/config` | `getViteConfig`, `defineConfig` | `vitest.config.ts` (`getViteConfig`), `test/fixtures/scan-site/astro.config.mjs` (`defineConfig`). `src/manifest/import-scan.test.ts` (a string) |
| `astro/package.json`, `astro` (entry) | resolved from the site folder (`createRequire`) for the version and the entry | `src/site-astro.ts`, `src/site-astro.test.ts`. `src/build.ts` (the entry it imports). `src/dev/astro-route.ts` (`import.meta.resolve`), `src/dev/astro-route.test.ts`, `test/e2e/own-astro.e2e.test.ts` (strings) |
| `astro/errors` | a string only, in the import that the resolver test runs in a child process | `src/site-astro.test.ts`. The Node adapter (`@astrojs/node`, not in this folder) imports `astro/errors` and `astro/config` at build time; see "The site's Astro", Build |

`preview-render-server/package.json` lists `astro` as a dev dependency (`^7.4.14`) and as its peer dependency (`>=7.3.1 <8.0.0`); those are package.json hits of the grep, not imports.

Not covered by that grep, but also Astro internals the renderer touches: the virtual module `astro:content` (`src/overlay/content-shim.ts`, `src/overlay/plugins.ts`, `src/schema/config-bundle.ts`), the integration hook names (`src/integration.ts`), and the `astro:page-load` event (`src/client/bridge.ts`).

## Bundling (tested on the old sample, not yet a build option)

By default the server build keeps npm packages **external**: `entry.mjs`
imports `astro/...` and others from `node_modules` at runtime. We also tested a
fully bundled variant on the first version of the server:

```js
// in build.ts, passed to build():
vite: { ssr: { noExternal: true, external: ['sharp'] } }
```

| | Server code | Needs at runtime |
|---|---|---|
| Default (external) | 568 KB | `node_modules` (155 MB in the workspace) |
| Bundled | 1.07 MB (255 KB gzipped) | Node built-ins + `sharp` (20 MB, image resizing only) |

The bundled server, copied to a folder with no `node_modules`, passed every
check except image resizing. **Not re-measured on `sample-site`**; `--bundle` is
an option, not built. Today's external server on
`sample-site` is 1.37 MiB in 70 files.

**Gotchas we hit:**

- **Prerendering runs from the output folder.** Astro prerenders pages from a
  temporary bundle in `<outDir>/server/.prerender`, which still uses
  `node_modules`. Build inside the workspace, then copy `client/` and `server/`
  (without `.prerender`) to wherever the server will run.
- **A relative `outDir` resolves against the site root,** not the render
  server. Use absolute paths (`site-config.ts` already does).

## Performance

How we measure:

- **Memory** is process **private memory** (`PrivateMemorySize` on Windows,
  RSS on Linux; working set is unreliable on Windows). `GET /__dev/memory` in
  a `--dev` build reports RSS after a forced GC, and `npm run measure:memory`
  drives a session.
- **Render time** is the route's `Server-Timing` header; the round trip is
  measured by the client.
- **Budgets** are tests, not prose: the end-to-end suite fails when the
  render time, bundle size or memory pass a bound (quality-tooling.md).
  `npm run measure:listing` is the tripwire for D7 (listing routes), with
  `--posts=N` to change the post count.

### Against `astro dev` (first version, old sample, same machine)

Measured on Windows in October 2026, on the preview node as a single process, before renders ran in worker processes. For current figures by isolation mode, see [How it works](how-it-works.md#footprint).

| | `astro dev` | Preview render server |
|---|---|---|
| Private memory | **640–690 MB** | **78–94 MB** idle (~8× less) |
| Showing a content change | write the file → watcher → re-render; the editor reloads the iframe (AstroAdmin polls up to 2.5 s) | render in place, HTML patched, scroll kept |
| Needs at runtime | full `node_modules` (155 MB) | bundled: ~1 MB + `sharp` 20 MB |
| When code changes | instant (HMR) | rebuild |

### On `sample-site` (page render with overlay)

Measured on Windows in October 2026, on the preview node as a single process, before renders ran in worker processes. For current figures by isolation mode, see [How it works](how-it-works.md#footprint).

| | Value |
|---|---|
| Idle private memory | 89 MB (98 MB RSS in a `--dev` build) |
| First render of a Markdown body, cold | ~300 ms server, +113 MB (Shiki and the Markdown pipeline) |
| After `POST /__preview/warm` | ~200 MB RSS in ~0.7 to 1.7 s; first render then 10 to 21 ms |
| Memory after 150 renders (default sample) | 235 MB; 277 MB after 300 renders on the 200-post sample |
| Render median: home / blog post / 44-block `landing/long` | 3.4 ms / 2.8 ms / 11.4 ms (200 posts: 2.1 / 3.4 / 16.8 ms) |
| 40-block page, 100 edits | median 7 to 9 ms, p95 13 to 20 ms; the 5 ms goal is not met, the budget test bounds (60 / 100 ms) are |
| Listing routes (`/tags/design`, 200 posts) | `getStaticPaths` 3.6 ms, render 7.0 ms; D7 chose not to build a cache |
| Whole overlay, 200-post sample (226 documents) | 1.06 MiB, under the 4 MiB cap (D16) |
| Preview build | ~10 s warm (14 s default, 26 s with 200 posts) |


### Other runtimes we tried (first version)

| Runtime | Result | Verdict |
|---|---|---|
| **Bun 1.4.4** (same build) | all checks pass, render 0.7 ms; private memory **342 MB** (its allocator reserves up front on Windows) | No gain; dropped. Linux numbers are untested |
| **workerd** (Tina's Worker via `wrangler dev`) | ~24 MB per site on top of the runtime (98 MB empty) | Only pays off with many sites in one process (~10 sites: ~350 MB vs ~750 MB on Node). Revisit if many sites ever share one process |

## Testing

| Suite | Command | What it covers |
|---|---|---|
| Unit (Vitest) | `npm test` | 1039 tests, one `*.test.ts` next to each source file |
| Coverage | `npm run coverage` | V8 coverage with floors |
| Typecheck | `npm run typecheck` | `tsc` over source and tests |
| End-to-end | `npm run test:e2e` | 87 tests: builds `sample-site` into `.build/e2e-*`, starts the real server on a free port, checks every route, the decisions D1 to D16, and the budgets |
| Browser | `npm run test:browser` | 25 tests in Vitest browser mode (Chromium): the test pages play the editor and drive the real bridge in an iframe |
| Everything | `npm run check` from the repo root | every gate, with `-- --e2e` and `-- --all` for the longer ones |

Two fixtures bring their own packages: `test/fixtures/own-astro-site` (Astro 7.3.1, older than the workspace's) and `test/fixtures/field-notes-site` (Astro 7.5.2, newer, with Markdown documents and a CommonJS `package.json`). Each is built and served by its own e2e file (`own-astro.e2e.test.ts`, `field-notes.e2e.test.ts`), in its `beforeAll`: the site and its packages are copied to a temporary folder outside the workspace, laid out as the CMS has them. The packages come from the fixture's committed `package-lock.json`: `npm run fixture:deps` installs them (`npm ci` in the fixture folder; CI runs it before the e2e suite). Without them those files fail with that command in their message. The module-state fixture (`test/fixtures/module-state-site`, tested by `test/e2e/module-state.e2e.test.ts`) also has its own Astro and is installed by the same command. Its helper reads the posts once and keeps the list in module state, so the test shows that under `fresh` a render cannot leave its posts, edited or saved, to the next one. The other e2e files need no install.

The gates, thresholds and how to read them are in
[quality tooling](development/quality-tooling.md). How the unit tests are set up:

- **Real Astro rendering.** `vitest.config.ts` uses Astro's own Vite config, so
  tests compile real `.astro` fixtures and render them through the actual
  Container API. There is no mocked renderer.
- **Dependencies are passed in, not mocked.** `startBridge(win, fetch)` and
  `startEditor(win, fetch)` take the window and `fetch` as parameters.
- **Browser code runs in happy-dom** in unit tests (`// @vitest-environment
  happy-dom`), and in real Chromium in the browser suite, which sees what
  happy-dom can't: hydration, scroll, focus and animations.
- **Left to end-to-end tests:** `build.ts` and `start.ts`.

## Known limits and next steps


- **Unsaved changes are not kept here.** The editor keeps them in the browser's `localStorage` and sends them with each render.
- **Component scripts** don't run on swapped HTML (D6).
- **A `noscript` inside a region** makes the region differ from every render, so
  it is morphed at each one, also when the edit is elsewhere: what a site's script
  added to that region is undone each time.
- **MDX bodies** show the saved body in unsaved changes; the `mdx-body` limit says so
  (D11). A restricted renderer is not planned.
- **Code fences in other languages** render as plain text until publish
  (`code-language:<name>`, D2).
- **Listing routes** run `getStaticPaths` over whole collections on every
  render (D7). Fine at 200 posts; `npm run measure:listing` trips at 15 ms.
- **`experimental_AstroContainer`** and Astro's internal content modules can
  change in any release. Pin Astro per bundle and keep the shim small.
- **Plugin code outside `src/`** that reads `astro:content` shows saved content in previews; see [Plugins and integrations outside `src/`](#plugins-and-integrations-outside-src).
- **Data a page's script fetches.** A script that reads data the site builds from
  content, such as a `.json` route, gets it as it was at the last preview build.
  The page shows an edit at once; the script's data follows the next build, for
  example after a publish.
- **Untested:** the 60 px scroll shift cause, 413 handling in the editor,
  Linux memory and the bundled variant.
- **The CMS server.** The `cms-server` package that saves and publishes is described in
  [cms-server.md](cms-server.md).

## Running it

```sh
cd AnangkeCMS && npm install      # once: workspace install
cd preview-render-server
npm run build:sample                # preview build of sample-site (--dev: adds /__dev/memory)
npm run start:sample                # http://localhost:4401 (PREVIEW_INSECURE=1: no gate, local only)
npm test                            # unit tests
npm run test:e2e                    # build + real server + HTTP checks
npm run test:browser                # Chromium browser tests
```

`npm run build` and `npm start` build and serve `sample-site` without
`/__dev/memory` (`--dev` adds it, as `build:sample` does). `npm start` needs the
gate's variables or `PREVIEW_INSECURE=1` (section "The front server"). In the
product, `cms-server` runs the build and the node. From an AI agent, unset Astro's
agent-detection variables for the build (see the environment notes in
[development](development.md#environment-notes)).

`PREVIEW_DEV=1` (or `start.ts --dev`; for cms-server, set it in its environment) also writes `[timing] <step> <ms>` lines to stderr: each render worker's spawn, load (with its import time), warm and render, the node's bundle read, and cms-server's spawn and config phases, with the worker's RSS and the free memory in MB. cms-server's `spawn` times only the synchronous spawn call (about 0 ms); the useful node figures are `bundle` and `config` (the time until `GET /__preview/config` answers). They show whether a fresh render waits on a worker that is loaded but not warm (`state=loaded`). Each render line also carries its `limit=` in ms: 10000 for a fresh render on a ready worker and for a shared render of a page, 30000 for the isolation check's renders and for a fresh render on a worker that was not ready.
