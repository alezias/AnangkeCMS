# The editor

This page describes `cms-editor/`, the browser editor: what it is made of, how a change travels from a form field to the preview and to git, and how to add a language. How the whole system fits together is in [how it works](how-it-works.md); the server it talks to is in [CMS server](cms-server.md); the renderer behind the preview frame is in [preview render server](preview-render-server.md).

## What it is

A single-page app written in Preact with signals. It is its own package, `cms-editor`, and imports only `cms-contract` (the shapes of the CMS server's answers), `preview-contract` (types only), `preview-protocol` (the messages of the preview frame), Preact and its signals. `cms-server` builds it with Rolldown into `cms-editor/dist/` and serves it from `/editor/` with long-lived cache headers on the hashed file names. A manifest lists every output file, so a new chunk needs no server change. The editor never touches a file: every read and write goes through the CMS server's HTTP API.

The page has a **panel** on the left, a **preview** on the right and a **status bar** at the bottom. The panel shows a list with two tabs, **All content** (the content tree) and **On this page** (the documents the previewed page read), or the form of the open document with a back button above it. The save bar is pinned to the bottom of the panel. The preview has a toolbar of icon buttons: the button that hides the panel, the width (Desktop, Tablet or Mobile), Fit, Reload preview and Click to edit. The separator between the panel and the preview can be dragged or moved with the arrow keys. The panel's width, and the preview's width and Fit, are kept per browser.

## How a change travels

1. **Open.** The editor asks `GET /api/site` and `GET /api/status` and waits until the preview node is `ready` before it loads the frame, then asks `GET /api/preview-url` for the frame's address. The user browses the site inside the frame; on each page the bridge (a script the preview adds to every page) announces `preview:ready`, and the render answers with the documents the page read.
2. **Edit.** The form edits a **draft**: the unsaved value of a document, held by the editor and mirrored to `localStorage`. A draft survives a reload, and a draft whose document changed underneath is flagged.
3. **Preview.** 120 ms after the last change, the editor sends the whole overlay of drafts to the bridge (`preview:draft`). The bridge fetches a render from the preview node and patches the page. A page the site marks for **reload** is reloaded instead, with a longer wait (1000 ms), because a patch cannot bring back a widget that a script built.
4. **Save.** Save checks the dirty documents against the schema (a required field left empty is refused at once: the form marks the empty field and a message next to the document says to fill it in) and sends them to the CMS server, which writes them to its clone. Nothing leaves the machine yet.
5. **Publish.** Publish sends the saved changes; the server turns them into one commit on the site's remote. The status bar shows what the server says, including the first line of a failed build.

Save and Publish show their state in words (saving, saved, publishing, published), so it is clear when a save has started a rebuild and Publish is waiting for it. The buttons, their reason lines, the action line and the one-line messages of a save or a publish sit in the **save bar**, pinned to the bottom of the panel under the scroll area, so they are in view in both of the panel's views. The saved changes show there as a chip, "2 saved, not published" (a count of documents saved and not yet published, not the header's count of unsaved drafts); it shows only when something is saved, and it opens the list above the buttons. Escape closes the list and returns the focus to the chip. A draft that conflicts with a change made elsewhere shows at the top of the scroll area, with Keep mine and Discard mine, because it needs the room.

## Filling in a form

- **Long text.** A string field is an auto-growing text area (one to eight rows, then it scrolls) when its schema or `ui` hints say textarea or multiline, or when its *saved* value is over 60 characters or has a line break. The choice is made when the field first appears in an open document and is never made again while the user types, so typing past 60 characters in an input leaves the input where it is, and the control never changes under the cursor. A field chosen by length alone, with no line break in its saved value, is a one-line value: Enter does nothing in it, and line breaks that arrive by paste or drop become single spaces.
- **Labels.** A field's label is the first of: the site's `ui.label` hint, the `title` of its schema (Zod `.meta({ title })`), and its key made readable. The key is split at `_`, `-`, a lowercase letter or digit before a capital, and the last capital of a run before a capitalised word; a letter and a digit are never split. The first word is capitalised, a word cut out of camel case is lowercase, and a run of capitals stays as written: `meta_title` is "Meta title", `greetingTemplate` is "Greeting template", `pageURL` is "Page URL", `item2Name` is "Item2 name", `sha256` is "Sha256". The `title` keyword of JSON Schema is not the property named `title`: the property still names a new document. A union branch's `title` names its add button ("Add feature"), and a branch with none keeps "Add <type> block". A list's add button names its item by the item's label, else "Add to" the list's label.
- **Help text.** The `description` of a field's schema (Zod `.meta({ description })` or `.describe()`) is shown in full as a muted note under the field's label, and under the heading of a group, a list or a block. A block shows the description of its own type, and the form of a root union shows the description of the type the document names, above its fields. The note is the site's own text, so it is not translated. Each control names its note in `aria-describedby`; a group, a list and a block name theirs on their own element. A field with no description has no note. There is no `ui` hint for help text: write it in the schema.
- **Required.** A required field shows a red `*` after its label (hidden from assistive technology) and `aria-required="true"` on its control. One line at the top of a form that has a starred field says "* Required". Group and list headings carry no mark.
- **Select with no choice.** An enum with no value and no default shows "Choose an option" as a disabled first choice. Showing it writes nothing: the document is not changed until a real choice is made. A nullable enum keeps its "None" choice, which writes null.
- **Delete.** For a document whose collection keeps one file per entry, Delete is the last thing in the form: a red text button under a rule. Its confirmation names the document by its readable name (its key while no name is known). A collection the site lists in `fixedCollections` has a fixed set of documents: its saved documents have no Delete, the New document form leaves it out and names it as not offered, and a restored draft of a new document in it is refused by the server with `fixed-collection`, which the editor words itself.

## Seeing and discarding changes

- **Dots.** A field is *changed* when its draft differs from the saved value (the same structural comparison a no-op save uses). A changed field shows an amber dot after its label, and so does each group or list above it (a group shows it only while collapsed, since an open one shows its fields' own dots). The document's row in the page list and in the content tree shows one too. The dot is an image named "changed", so screen readers say the word; the label's own text does not change. The marks read one signal per field, so a keystroke redraws only the marks that flip, never the form or a field's control.
- **Counts.** Save reads "Save (3)", where 3 is the number of changed documents, and the header shows the same count beside the site name.
- **Typed back.** A value typed back to its saved value is not a change: its dot goes, and when no field of the document differs, its stored draft is removed from `localStorage` and the document leaves the count. Other changed fields of that document are kept. A stored draft that equals the saved document is dropped when it is opened or restored.
- **Discard changes.** The button next to Save returns the open document to its saved value. It is off, with a reason line under the buttons, while no document is open or the open one has no change. A new document that was never saved is forgotten by a discard, and its form closes.
- **Undo.** After a discard, the line under the buttons offers "Undo" for 5 seconds. Undo puts back the exact draft, in the form, in `localStorage` and in the preview. After 5 seconds, or after any new edit of that document, the offer is gone and nothing comes back. The row-level Discard on the **On this page** tab offers the same Undo.
- **Open row.** The open document's row on the **On this page** tab carries `aria-current="true"` and the tree's selected style (a tint and an accent bar). The tree on **All content** marks its open row with `aria-selected`. A page change closes a clean document that the page does not read, unless it was opened from **All content**; a document with unsaved changes stays open, with a "Not on this page" notice.

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Field tree | `cms-contract/src/field-tree.ts` | Turns a document's schema (or, with no schema, its saved value) into a tree of typed fields. A field the editor cannot type gets the JSON box, for that field alone. |
| Draft store | `src/model/draft-store.ts`, `persist.ts`, `discard-undo.ts` | Drafts, the per-field changed signals behind the dots, their persistence, restoring them after a reload, and the undo of a discard. |
| Document session | `src/model/document-session.ts` | The open document: its tree, its value, its errors. The form is rebuilt after a commit from the JSON box. |
| Widgets | `src/ui/fields/` | Text, number, date, boolean, list, group, union, image, reference, public image and JSON fields; a registry chooses one per node. |
| Document names | `src/model/document-names.ts`, `cms-contract/src/display-name.ts` | The readable name of each document for the page list, the heading, the breadcrumbs and the saved changes: the `title` of its collection list, read once per collection and again after a save. The names come from one function in cms-contract, which the server uses for that `title`, so the two cannot differ. Until a list arrives the page list and the breadcrumbs show the key. The heading of the open document draws its key line in small muted type from the first draw and names the document from its own fields as they were when it opened (its title, else its id made readable); the collection's name then replaces that text, so the form below never moves when a name arrives. |
| Content tree | `src/ui/content-tree.tsx` | Collections (by their `label` in the site config, else their name as words) and documents; create and delete a document; an "Open its page" action for a collection that has a permalink. |
| Breadcrumbs, reveal | `src/ui/breadcrumbs.tsx`, `src/model/expand-state.ts` | Where you are, and a step that opens the collapsed groups on the way to a field. The last step is plain text; a trail that does not fit folds its middle steps into one `…` button that shows them in place. |
| Preview controller | `src/shell/shell.ts` | Owns the frame: the page-load handshake, the overlay, render answers, the status line, **Show in preview** and **Click to edit**. |
| Status bar | `src/ui/status-bar.tsx` | One line: build and sync state, the language select. The render line ("Page `/` rendered in 5 ms") and the preview mode sit in a Details disclosure; Report a problem, with its privacy notice before the download link, sits in a `?` disclosure. |
| Shell shortcuts | `src/model/shortcuts.ts`, `panel-visibility.ts` | Ctrl or Command with S saves when Save is enabled (the browser's save dialog never opens); with a backslash it hides or shows the editing panel, a choice kept in `localStorage`. The backslash shortcut is not triggered with AltGr, so on layouts where backslash needs AltGr (Spanish, for one) the panel toggle button is the way to hide the panel. The panel's footer shows the product version, written into the bundle by the build. |
| Strings | `src/strings/` | Every text the editor shows. |

**Show in preview** scrolls the preview to the field being edited. **Click to edit** (off by default, remembered per browser) turns a click in the preview into a jump to the field that shows that text. Both ask the bridge through the protocol described in [preview render server](preview-render-server.md#message-protocol).

The side the user acts on never moves; the other side brings the target into view. A click in the preview scrolls only the form: the field lands in the band from 15 % to 75 % of the form's height (nothing moves when it is already inside; a field shorter than the band is centered, a taller one has its top at 15 %). The field lands with its whole card (its label, group or list row) when the card fits the band, and alone when it does not. The preview is not asked to scroll, so the clicked text stays where it was; in the one-column layout of a narrow window the form and the preview share one scroll, so there the page does move to the field. A focus that starts in the form scrolls the preview to the field and does not move the form.

## Strings and languages

Every text the editor shows is a key of one typed dictionary, `Strings` (`src/strings/strings.ts`). English (`en.ts`) is in the entry chunk and is the fallback. Spanish (`es.ts`) is its own chunk, loaded with a dynamic `import()` when it is chosen. The choice is stored in `localStorage`; with none stored, each entry of `navigator.languages` is matched by its base tag against the registry (`es-MX` gives `es`), then English. The editor waits for the language before it mounts, so no English flashes first.

Rules that keep it tidy:

- One whole message per key. A text with numbers or names is a function member, and plurals go through `Intl.PluralRules` inside the member. Components build no sentences from fragments and make no `Intl` calls; formatting goes through `format.ts`, with the locale as an argument.
- Text the server wrote (a render failure, a validation message from the site's schema, git and build output) is shown as the server wrote it, in English. That is a stated limitation.
- Messages already on screen when the language is switched are rewritten, except the answers of a save or a publish, which keep their language until the next action.
- The content of the site is never translated.

### How to add a language

1. Add the tag to `Locale`, to `LOCALES`, to `localeNames` (the language's own name) and to the registry in `src/strings/locales.ts`.
2. Copy `es.ts` to `<tag>.ts` and translate it. It is typed `Strings`, so `tsc` lists every missing key and wrong argument list. Pass the language's own tag to `format.ts`.
3. Run `npx vitest run cms-editor/src/strings`. The parity test checks both directions (no key missing, no key extra) and the argument kinds, and the probe table calls every function member.
4. The build test checks that the new language is its own chunk, listed in the manifest and absent from the entry chunk.

From then on, any change that adds an editor string adds its text in every language in the same change; the parity test fails otherwise. Moving to a translation library becomes worth it when a translator needs a file format (JSON or XLIFF) or about four languages make manual parity costly. The locale files hold data only, so that move is mechanical.

## Known limits

- Chromium-based browsers only. Safari shows no preview, and the editor says so.
- Data documents (`data:` entries) have no schema: they get a typed form inferred from the saved value, with no enum, image, reference or required rule. A field that is null, empty or of mixed kinds gets the JSON box.
- Free text from the server stays English (see above).
- Two tabs on one document: drafts live in `localStorage`, which both tabs share. There is no locking: the last tab to write wins. A tab that holds a document dirty shows "This document is being edited in another tab" on its form when another tab writes that document's draft, and the notice goes when this tab's copy is saved, discarded or deleted. Another tab's removal of the draft (its save or discard) shows the notice too.
