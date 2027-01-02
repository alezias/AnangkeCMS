# Quality tooling: manual

Day-to-day reference for the automated checks in this repo: what each one
guards, how to run it, and how to read what it says. It is meant to be read on
its own.

## The project in one paragraph

`AnangkeCMS` is the preview side of a CMS built on Astro. A visual editor
sends a page's unsaved content to the **preview render server**, which renders
the real site with that unsaved content in memory (nothing is written to disk) and
returns HTML. A small client script, the **bridge**, runs inside the previewed
page and patches the DOM as unsaved changes are made. The code is a set of npm workspaces:

| Workspace | What it is | Checked by the tools below |
| --- | --- | --- |
| `preview-render-server` | The server, the Astro integration, the overlay that swaps in unsaved content, and the bridge (`src/client/`). All the production logic. | yes |
| `preview-protocol` | Shared types for the messages between editor, server and bridge. | yes |
| `preview-contract` | The contract between the renderer and `cms-server`: manifest shapes, `schema.json`, the render request body, with Zod schemas. Depends only on `preview-protocol` and Zod. | yes |
| `cms-server` | The CMS server on `127.0.0.1`: Hono routes over plain modules for documents, git, media and preview nodes. Depends on `preview-protocol` and `preview-contract`, never on the renderer. | yes |
| `sample-site` | Sample Astro site the server renders in tests and demos. | no (fixtures, not our code) |

Because the server will later handle many sites and untrusted editor input, the
tooling aims at four risks: type holes, bad input at the edges, dead or tangled
code, and regressions in size, speed and memory. A fifth tool, Stryker, checks
whether the tests themselves are good enough.

## How to use this document

Run everything from the repo root `AnangkeCMS/` unless a command says
otherwise. Times are measured on the dev machine. To run every check at once,
use `npm run check` (see [Running everything](#running-everything)). If an
`npx` or `npm run` wrapper garbles output, call the binary directly
(`node_modules/.bin/...`). A change needs only the targeted
tests for it; the full unit suite runs in `npm run check`, before a large change.

## Overview

| Tool | What it guards | Config | Gate? | Where it runs |
| --- | --- | --- | --- | --- |
| Strict `tsc` flags | type holes | `preview-render-server/tsconfig.json` | gate | local, CI `fast` |
| gitleaks | no secret in a staged change; the exact fake values in three test fixtures are allowlisted in `tooling/security/gitleaks.toml` | `tooling/security/gitleaks.toml` | gate | local, pre-commit |
| Biome | code style and common mistakes | `biome.json` | gate | local, pre-commit, CI `fast` |
| Unit tests and coverage floors | every package's unit tests pass, and each package stays above its line, function, branch and statement floor | `vitest.config.ts` (root), `vitest.projects.ts` | gate | local, CI `fast` |
| Zod at the boundaries | untrusted input | code pattern | gate (tested at runtime) | in the unit tests |
| osv-scanner | known vulnerabilities in dependencies | `tooling/security/osv-scanner.toml` | gate | local (if installed), CI `fast` |
| Knip | dead code, unused exports and dependencies | `knip.json` | gate (should print nothing) | local, CI `fast` |
| dependency-cruiser | import rules: client stays browser-safe, protocol is a leaf, read-only request path, cycles, tests | `tooling/dependency-cruiser/dependency-cruiser.cjs` | gate | local, pre-commit, CI `fast` |
| Module graph (dependency-cruiser) | nothing: diagrams for people, an edge list for agents | `tooling/dependency-cruiser/dependency-cruiser-graph.cjs`, `scripts/graph.ts` | neither (a view) | local |
| Budget tests | bridge size, editor size, render latency, memory growth | tests | gate | the two sizes: local, CI `fast` (unit tests); the others: local `--e2e`, CI `e2e` |
| Browser tests | the preview in a real Chromium: hydration, morphing, styles, editor origins | `preview-render-server/vitest.browser.config.ts` | gate | local `--e2e`, CI `e2e` |
| Memory metric | rss and private memory of one preview process, idle, after warm-up, after renders | `scripts/measure-memory.mjs` | neither (a number to record) | local |
| Memory of cms-server | commit charge (Windows, `PrivateMemorySize64`), rss and private memory of the cms-server process, at rest and after 200 saves, and commit charge after every 10 saves | `scripts/measure-cms-memory.mjs` | budget: fails when the highest commit charge of saves 160 to 200 is more than 15 MB over the highest of saves 60 to 100, or is over 450 MB (`scripts/lib/memory-budget.ts`). The highest of several readings, because a single one can be tens of MB low after garbage collection. In a trial, leaks of 0.25 MB per save or more failed it; smaller ones were not tried. rss is for information only. Not measured off Windows, and then not checked | local; CI `windows` weekly job |
| Range of sites | the cost of a site with N entries (default 1,000): the render of an entry page with and without the probe, its markers and the 5,000 cap, the listing render, the address book, the editor's content tree and search, and the document list of cms-server | `scripts/measure-range-site.mjs`, `scripts/measure-range-list.mjs` | neither (numbers to record; the CI tests for the cap and the tree are exact, the timings are not asserted) | local, by hand after a change to the render, the probe, the address book or the list |
| Publish timing of cms-server | publish latency per `buildCheck` mode, rebuild and swap times, highest rss and commit charge after publishes (a local remote) | `scripts/measure-cms-publish.mjs` | neither (a number to record) | local, by hand after a change to publish, build or swap; not in CI (shared runners are too noisy to compare timings) |
| Stryker | whether the tests catch changes to the code | `tooling/stryker/stryker.config.json`, `tooling/stryker/stryker.<group>.config.mjs`, `tooling/mutation-waivers.json` | gate (75 changed set, 80 per changed file) | CI `mutation-diff` (in parallel with `fast` and `e2e`), CI `mutation-full` (21 shard jobs, skipped on a quiet night), CI `mutation-branch` (by hand); local only as an exception |

"Gate" means a failure should stop a change from landing (and fails the
build in CI; see [ci-pipeline.md](ci-pipeline.md)). "Report" means the output needs a human reading it.

### How each tool is applied here

- **Strict `tsc` flags.** `preview-render-server` is type-checked only (no
  emit: Node runs the `.ts` files directly). On top of `strict` it turns on
  `noUncheckedIndexedAccess` (an array or record read may be `undefined`),
  `exactOptionalPropertyTypes` (`{ a?: string }` does not accept an explicit
  `undefined`), `noImplicitOverride` and `noFallthroughCasesInSwitch`. When one
  fails, fix the code rather than relaxing the flag.
- **Biome** lints and formats `preview-render-server`, `preview-protocol`, `preview-contract` and `cms-server`
  (test fixtures are excluded). Rules are the recommended set plus three
  stricter ones: unused imports are errors, a promise nobody awaits is an error
  (`noFloatingPromises`), and `any` is an error. Test files may use `any` and
  non-null assertions. Style: 2-space indent, single quotes, LF line endings.
- **Unit tests and coverage floors.** One Vitest run (`npm run coverage`, from
  the root `vitest.config.ts`) runs the unit tests of all four packages. Their
  projects come from `vitest.projects.ts`, which Stryker shares. The run uses
  at most five workers (`maxWorkers`): Vitest's default of cores minus one lets
  one run use too much memory when several test runs share a machine; the
  cms-server e2e run, whose files start real preview nodes, uses at most three. The
  coverage report covers each package's `src/`. Each package has its own floor
  (one glob each), so a weak package cannot hide behind strong ones. Every package's floors are
  Lines 80, Functions 90, Branches 80, Statements 80. The
  aim is test quality, not chasing a number. If a metric cannot reasonably be
  met for a file, the file may be excluded from coverage, temporarily or
  permanently, but only after a maintainer approves it; the exclusion is listed with
  its reason in `vitest.config.ts`.
- **Zod** (imported from `astro/zod`, the copy Astro already ships) parses
  everything that crosses a trust boundary instead of casting it: the render
  request envelope (`src/render/envelope.ts`), the query checks in
  `src/render/handlers.ts`, and the site config (`src/site-config.ts`). The
  parsed type is what the rest of the code sees, and the 400 messages the
  server returns stay byte-identical because tests assert them. Document
  *contents* are not checked here; that is a separate schema pass later. This
  one is a code pattern, so there is no command: its protection is the unit
  tests of those files.
- **dependency-cruiser** builds the import graph of the production code and
  enforces the import rules. It includes cycles (`no-circular`: file A imports B
  imports A, which make code hard to test and to move; runtime imports only, as
  `import type` vanishes at compile time). The same graph is drawn by `npm run graph`. The rules also
  keep the bridge (`client/`) free of Node and server modules and keep test
  fixtures out of production code.
- **osv-scanner** (Google's open-source scanner) checks every package in
  `package-lock.json` against the OSV vulnerability database. Advisories we
  have judged harmless (dev-only tools such as Stryker's dependencies) are
  listed in `tooling/security/osv-scanner.toml`, each with a reason and an expiry date.
- **Knip** finds files, exports, types and dependencies nothing uses. Several
  files are loaded by name rather than imported (Astro routes, the bridge, the
  image service, site configs); `knip.json` lists them as entry points so they
  are not reported as unused. The two sample sites are skipped.
- **Budget tests** turn performance into tests that fail when a number crosses
  a limit:
  - *Bridge size* (`src/client/bridge-size.test.ts`, a unit test): the bridge
    is bundled and gzipped; it must stay under its byte budget (measured
    6646 B, budget 6650 B; 6650: fragment and router state kept, per-frame id
    in the window name, with a guard against site use of the name; raised from
    6400), because it ships into every preview page.
  - *Click chunk size* (`src/client/click-size.test.ts`, a unit test): the
    chunk that finds the element a click is aimed at and the block of a Markdown
    body, loaded when edit-clicks turns on, imports nothing and stays under
    1988 B gzipped (measured 1688 B; lowered from 2050 when the page map took
    over which field an element stands for, and what stands around it, and
    raised from 1511 for the blocks of a body that its outline goes round, and
    from 1694 for the end of a body and a body that starts with a quote).
  - *Probe chunk size* (`src/client/probe-size.test.ts`, a unit test): the
    chunk that finds the fields on the page and answers clicks, loaded on the
    first page that takes them, stays under 17681 B gzipped (measured 17381 B; raised from 16921 for the
    `cms:reveal` event and its wait;
    raised from 8420 for the question a resting mouse pointer asks, from
    8550 for where each item added since the last save is, or would be, on the
    page, from 8710 by 16 B for the crosshair on the button of a file
    input, and from 8730 for what each position says for the page map: how the
    value is present there, and the text of an element that shows it, and from
    8990 for the page map itself, which decides where every field stands in
    place of the older rules, and from 13111 for the clicks and hovers that the
    map answers and for what stands around a click, both from the click chunk or
    in place of its rules, and from 14273 for positions that count the scripts,
    styles and links after the other children, read once for each pass, and
    from 14422 for looking for each lost text position on its own, from
    14955 for looking for that position of an edited field by its new value, and
    from 15085 to 15204 for the blocks of a body that the outline is given, with
    a scroll that waits for them, and
    from 15204 to 15319 for naming a card only from an element that holds it and
    none of its siblings, and ordering the documents met at one element, 115 B on
    top of the 14904 B of origin/main then, and from 15319 to 15428 for the mark
    of the end of a body, 109 B on top of the 15019 B of origin/main then, and
    from 15428 to 16178 for finding a data file's picture by its address).
  - *Outline chunk size* (`src/client/outline-size.test.ts`, a unit test): the
    chunk that draws the outline of the field being edited and the box under a
    resting pointer, loaded on the first highlight or the first movement of a
    mouse in Edit, or the first render with an added item to mark, stays under
    4032 B gzipped (measured 3905 B, with the field's tag and the tag that
    stands alone on the corner of the view; raised from 2500 for the box under
    the pointer, from 2600 for the outline, fading tint, tag and line of added items, and
    from 3150 for the broken line of a field that nobody sees now, and for a tag
    that stays inside the right side of the view, and from 3528 for the check
    that the mark of an added item holds no item beside it, and from 3553 for
    the box round the blocks of a body and the flash of the ones that change).
  - *Editor size* (`cms-editor/scripts/build-size.test.ts`, a unit test, so CI runs it in `fast`): the
    editor is built fresh into a temporary folder with the options of
    `npm run build -w cms-editor`, and the gzipped sizes of its JS and CSS files
    (lazy chunks included) are summed into one total; it must stay under its byte
    budget (measured 153795 B, budget 154095 B), because the browser downloads the
    editor on every visit. The budget was 101600 B when the test was added (the
    size on origin/main then, plus 3 %, rounded to 100 B); it is raised for the
    undo request and answer in the shared contract, which the editor bundles, and
    the room left is for the bar and panel changes planned next; it is lowered
    again after the last of them. It was raised from 112000 B to 118000 B for the
    hidden switch, the place labels and the undo of saved changes. After the last
    of the bar and panel changes, the moved block and the reload of a repeated
    preview address, it was set to the measured size plus about 1500 B: 119400 B.
    It was raised to 121600 B, the measured size plus about 1500 B, for the Undo
    button of each changed field and list: about 2200 B, for the rule that says which button shows and how long a Redo
    lasts, the button and its place beside each kind of field, its icons, styles
    and words in both languages.
    The budget was set to 115245 B, the measured size plus 4000 B, when the
    stylesheet began to be minified at build (`minifyStylesheet` in
    `cms-editor/scripts/build.ts` drops its comments and indentation; the source
    keeps them). The measured size went from 120210 B to 111245 B: the stylesheet
    gzipped from 17160 B to 8195 B.
    It was raised to 115899 B, the measured size plus 300 B, for the light and
    dark button and its theme, the script that sets the theme before the first
    draw, and the notes on groups of the same name: 1157 B on top of the
    114442 B of origin/main then.
    It was raised to 116691 B, the measured size plus 300 B, for **Fixed order**
    on a set that looks like a list: the rule, the words and the note in the
    heading, its icon and styles, and the words of the two choices of a click on a
    chosen item: 792 B on top of the 115599 B of origin/main then.
    It was raised to 117094 B, the measured size plus 300 B, for the two rules
    of a click on a text that several documents hold: the module that tells which
    document the clicked link points to, the check for a tie and the note that
    says so in both languages: 403 B on top of the 116391 B of origin/main then.
    It was raised to 117324 B, the measured size plus 300 B, for the text search
    that ignores formatting marks: the links, tags and paired marks taken out of a
    value before it is compared, and out of a filled template (`unformatted`,
    `comparedOf` and `fills` in `cms-editor/src/model/field-text-match.ts`, with
    the patterns that take them out): 230 B on top of the 116794 B of
    origin/t3/tied-matches then.
    It was raised to 117973 B, the measured size plus 300 B, for the `data-cms`
    click marks: reading a mark and walking its field path (from
    `cms-contract`), asking only for a document that exists, opening the marked
    field and the words for a value the site calculates: 879 B on top of the
    116794 B of the branch with the rules of a tied click.
    It was raised to 118237 B, the measured size plus 300 B, for the text search
    that ignores formatting marks on top of the click marks: the links, tags,
    paired marks and filled templates taken out before a comparison, a tag
    taken out again until none is left (`unformatted`, `comparedOf` and `fills`
    in `cms-editor/src/model/field-text-match.ts`): 264 B on top of the 117673 B
    recorded for origin/t3/click-marks then.
    It was raised to 119521 B, the measured size plus 300 B, for the click on a
    chosen item: the rule that finds who holds it, the bubble with its two
    icons, placement, focus and styles: 1284 B on top of the 117937 B of origin/main then.
    It was raised to 120196 B, the measured size plus 300 B, for a help text of
    more than two drawn lines, which folds behind **Show more** and **Show less**
    (**Ver más** and **Ver menos** in Spanish): the folding component (the lines
    of its text counted and cut, its watch on the width, the button and its
    name), the note that a list of simple values keeps for its later items, the
    styles of the button and of the visibility switch's bubble, the bubble's
    focus and hold, and the four words: 675 B on top of the 119221 B of
    origin/main then.
    It was raised to 120562 B, the measured size plus 300 B, for what a schema
    with rules asks of an added element: the limits of a value in the field tree,
    a new item that holds its required fields and the minimum of its lists, and
    the messages of Save that go when a document is edited: 366 B on top of the
    119896 B of origin/main then.
    It was raised to 120826 B, the measured size plus 300 B, for the preview
    that follows the edited field: asking it to come back on a press or a change,
    and showing a list item or group as it opens: 264 B on top of the 120262 B
    of origin/main then.
    It was raised to 121017 B, the measured size plus 300 B, for the picture of an
    `image()` field that holds a path: its address, the lazy loading, the file's
    name, and the layout that puts an image field's name and buttons beside its
    picture: 191 B on top of the 120526 B of origin/main then.
    It was raised to 121324 B, the measured size plus 300 B, for the words of a
    refused upload (the three codes of the contract's table, each with its reason
    in both languages, and the message that goes when the field's value changes)
    and the publishing line that says it can take a few minutes: 307 B on top of the
    120717 B of origin/main then.
    It was raised to 121585 B, the measured size plus 300 B, for the section
    tags and the breadcrumb labels: a block's tag from the words of its add
    button, the name that falls back to them, the field label of each breadcrumb
    step, and no required mark in an optional group that holds nothing: 261 B on
    top of the 121024 B of origin/main then, more than the 150 B the change was
    planned for.
    It was raised to 122041 B, the measured size plus 300 B, for the Show in preview
    icon at the end of each field's label line, the list of simple values, whose
    rows draw no label of their own, the list of lists whose row keeps its own
    buttons, the changed word that the dot of a simple value adds to its name, and
    the buttons that wrap to the right edge of their row: 456 B on top of the
    121285 B of origin/main then, 6 B above the 450 B agreed for that change and
    accepted.
    It was raised to 122433 B, the measured size plus 300 B, for a code of a help
    text that the settings file declares: the code drawn as a chip with its value
    beside it, the folding component that draws it, the form's value of each code
    (the one the editor holds for its document, saved or not) and the value that an open document's
    answer gives, and the chip's styles: 392 B on top of the 121741 B of
    origin/main then.
    It was raised to 122304 B, the measured size plus 300 B, for the places a delete
    names, each named as the form names its item, with the Cancel of the list and
    the start-aligned text of its buttons: 719 B on top of the 121285 B of
    the branch with the section names in the form then.
    It was raised to 121618 B, the measured size plus 300 B, for the places that
    name a document, asked before a delete: the question to the server and the
    list of places it answers, each a button that opens its field, and the
    words of the in-use line in both languages: 294 B on top of the 121024 B of
    origin/main then.
    It was raised to 122482 B, the measured size plus 300 B, for the places a delete
    names past the first ten, read at once and counted in a line of their own, a place
    whose reference the draft no longer holds named by its document alone, and the
    Cancel on a line of its own: 897 B on top of the 121285 B of t3/form-names, within
    the 900 B allowed for this change.
    It was raised to 123345 B, the measured size plus 300 B, for the in-use line naming
    the document, in both languages, and the places as links in a list, one to a line,
    with the rest counted in its last line. With the rest of the change that names
    where a document is used it is 912 B on top of the 122133 B of
    origin/main then, agreed up to 950 B.
    It was raised to 125351 B, the measured size plus 300 B, for two tabs on
    one document: the module that joins an unsaved document with what was saved
    meanwhile (about 290 B), the labels of the fields to choose between and the
    line with the other version of each (about 420 B), the words in both
    languages (about 180 B), what keeps the open form and the notice true after a
    join (the rows and the controls that keep their text, the second comparing at
    a press; about 250 B), and the comparing, the second Save, the notice, its
    styles and the stored value an unsaved change started from (the rest):
    2006 B on top of the 123045 B of origin/main then, more than the
    900 B first estimated and accepted.
    It was raised to 125424 B, the measured size plus 300 B, for the Reload
    preview button's turn: the shell's loading state from the start of a load to
    the page on screen or a message, the busy mark on the button, and its tint
    and turn in the stylesheet: 73 B on top of the 125051 B of origin/main then.
    It was set to 125374 B, the measured size plus 300 B, for the status bar without its Details
    disclosure, preview mode and render line, the publish texts under the buttons ("Publishing",
    "Published at 17:40." or "Nothing to publish"), and the moving line, the slower ring and the
    reduced-motion fades of a Save or a publish: 50 B below the 125124 B of origin/main then. What
    the dropped Details gave back paid for the publish line, the moving line and the fades, so the
    editor does not get smaller by it, as agreed.
    It was raised to 125685 B, the measured size plus 300 B, for the tag on the
    outline of a field with no position of its own: the text of the tag and its
    cut of a value longer than 40 characters with an ellipsis, the editor's part
    that sends the tag with the field's value as it is typed (`field-tag.ts` and
    the form): 311 B on top of the 125074 B of origin/main then.
    It was raised to 125874 B, the measured size plus 300 B, for the reference
    field that sends the preview its chosen document: 189 B on top of the
    125385 B of origin/main then.
    It was raised to 125911 B, the measured size plus 300 B, for the tag of a
    field with no place and no section, which stands alone on the corner of the
    view: the editor sends an image's or a body's tag only with a nearby field
    that stands for it (`standsAloneOf` and `tagWith` in the form), and sends
    the other fields' tags as before: 37 B on top of the 125574 B of
    origin/main then.
    It was raised to 125937 B, the measured size plus 300 B, for the Edit edge
    drawn around the preview's frame rather than over the page: the room beside
    the frame and the first measure of the stage that takes it out
    (`STAGE_ROOM` in `frame.tsx`), and the toolbar 5 px higher: 26 B on top
    of the 125611 B of origin/main then.
    It was raised to 126421 B, the measured size plus 300 B, for the name of
    the field under a resting pointer in the preview: the read of the one
    document the page names, the lookup of the field's label in it
    (`hover-name.ts`), and the two messages: 484 B on top of the 125637 B of
    origin/main then.
    It was raised to 127656 B, the measured size plus 300 B, for the top of the
    form: the slim bar that stays with the way back, the document's name and the
    section in view, the switch between the page the person was on and the
    document's own page, the heading in two lines, and their styles: 1235 B on
    top of the 126121 B of origin/main then, agreed up to 1260 B.
    It was raised to 127668 B, the measured size plus 300 B, for a field with a
    long help text: a click in the preview lands on the field and not on the
    button that opens its help text, and Undo gives the focus back to the field:
    12 B on top of the 127356 B before it.
    It was raised to 130522 B, the measured size plus 300 B, for what an added
    element still misses and what a refused Save says: 2854 B on top of the
    127368 B of origin/main then, agreed up to 2900 B. Roughly: the rules of
    what is missing, the words of a refusal, its lines in Save, the new document
    and the optional reference 1060 B; the chips, limits and resting Add of the
    form 550 B; the new words in both languages 500 B; the list in the bar, with
    its links and Discard buttons, 300 B; the question before a Discard from that
    list 260 B, of which 50 B make the drawer's question a component of its own;
    the styles 60 B; the fixes of the review 120 B.
    It was raised to 131303 B, the measured size plus 300 B, for the wait while
    the site opens: the shape of a page, its pill with the texts of the three
    waits in both languages, the first build's line, the fade that takes the
    wait out of the frame, the gate that keeps "reads no documents" back until
    a page has rendered, and the slow text's count, which starts after a first
    build: 781 B on top of the 130222 B of origin/main then, within the 800 B
    agreed for it.
    It was raised to 133712 B, the measured size plus 300 B, for the preview's
    own copy of the drafts: 2409 B on top of the 131003 B of origin/main then,
    more than the 800 B planned for the change and accepted up to 2400 B (the
    9 B above it are of the merge). Roughly: the samples in what is new, what
    is held back and the paths between the draft and the page (`samples.ts` and
    `preview-copy.ts` in `cms-editor/src/model`) with their wiring 1790 B; the
    second render after a refusal in the shell and the number that starts empty
    340 B; what is held back sent once more when the drafts rest, and the copies
    kept while a draft does not change, 280 B.
    It was raised to 134798 B, the measured size plus 300 B, for telling which
    of several places that hold an item was clicked: 1086 B on top of the
    133412 B before it, accepted up to 1200 B. Roughly: the places of an item,
    the one a click proves and their names, the marks and positions of what
    stands around a click read as the draft's, and a choice for each place in
    the bubble.
    It was raised to 135036 B, the measured size plus 300 B, for what is held back
    in a list whose rows change place: the hold that goes, and the last good
    value found by the row it is of and not by its place (`pathBefore` in
    `preview-copy.ts`): 238 B on top of the 134498 B before it.
    It was raised to 135461 B, the measured size plus 300 B, for a save that
    waits for the preview: the wait and its limits, the resend of the same
    request, and the status bar's line in both languages: 425 B on top of the
    134736 B before it.
    It was raised to 137218 B, the measured size plus 300 B, for numbers as
    people type them (the text box that reads a comma and a point, the question
    and its two buttons, the held text that Save refuses, and the words in both
    languages), for a held text counting as unsaved work, for arrow keys that
    stop at the schema's limits, and for the rule that takes the key of a cleared
    optional field out: 1757 B on top of the 135161 B before it.
    It was raised to 137682 B, the measured size plus 300 B, for the lines of a
    failed build (the publish message names the error once, and the strip keeps
    the line breaks of a line as text, in a bar that grows for several lines), a
    checkbox or a choice that shows its schema default while the key is missing,
    the new-document form naming collections by their labels, and the sentences
    of a failed publish in both languages: 464 B on top of the 136918 B before
    it.
    It was raised to 138664 B, the measured size plus 300 B, for the items added
    since the last save: which rows they are and where the page has them, the
    words of their tag and line in both languages, the request that the preview
    go to a new one, Add and Remove in a list of one fixed length, and telling a
    row just added from a saved one that was edited or cleared: 982 B on top of
    the 137382 B before it.
    It was set to 138688 B, the measured size plus 300 B, for documents named
    in the save, publish and delete messages as their forms name them, no name
    in front of a sentence that already names its document and tooltips that
    stay at their button on a scrolled page, less the comments of the page
    head's script, no longer downloaded: 24 B on top of the 138364 B before it.
    It was set to 138758 B, the measured size plus 300 B, for the names of the
    documents that a publish's warnings and invalid lines show, read from their
    lists first, as the referrers of a refusal are: 70 B on top of the 138388 B
    before it.
    It was set to 138959 B, the measured size plus 300 B, for numbering the
    rows that Add makes, so that one added where a removed one stood is still
    told as new until a save stores it: 201 B on top of the 138458 B before it.
    It was set to 140012 B, the measured size plus 300 B, for the size of the
    preview that shows a field hidden at this one (the search through the sizes,
    the note and its link in both languages), and for a form whose icons and
    marks follow the page's own answers: 1053 B on top of the 138659 B before it.
    It was set to 140550 B, the measured size plus 300 B, for a click on the
    empty space of a part, which opens the part at its heading row, and the name
    of that part under a resting pointer: 538 B on top of the 139712 B before it.
    It was set to 140971 B, the measured size plus 300 B, for four faults of the
    form's and the lists' scroll, the breadcrumbs and the text areas (118 B), for
    a page's list that drafts add no document to (18 B), and for the chip of a
    shared document with its texts and styles (196 B): 332 B on top of the
    140339 B before them.
    It was set to 141381 B, the measured size plus 300 B, for a press of Move up
    or Move down with the pointer at rest, which moves the same row again: 410 B
    on top of the 140671 B before it.
    It was set to 141708 B, the measured size plus 300 B, for two repairs: a
    click that opens something shows a hidden panel, with the preview scrolled
    to the clicked place when it is not fitted (230 B), and a question about all
    documents closes when those documents change (97 B): 327 B on top of the
    141081 B before them.
    It was set to 142018 B, the measured size plus 300 B, for the image dialog
    that keeps its search and buttons in view, with its pictures shown whole on a
    checkered ground: the parts of the dialog, the scroll of its images and their
    styles, 239 B on top of the 141479 B of origin/main then.
    It was set to 142648 B, the measured size plus 300 B, for what a click on the
    page leaves open in the form: the other rows of each list closed, a row shown
    closed and tinted, and the first refusal inside a closed row under its
    heading: 630 B on top of the 141718 B before them.
    It was set to 142937 B, the measured size plus 300 B, for the two rows of the
    image fields: the copy and Clear icons of the first row, the rule that cuts a
    path at its start, the Web address words in both languages, the icon of the
    copy path and the rule that keeps those icons out of a reveal's focus: 289 B
    on top of the 142348 B of the head before them.
    It was set to 143171 B, the measured size plus 300 B, for the list of single
    images: each image is its picture beside a row of its name and its end, and a
    row of its buttons; the tips of a path and a web address wrap inside the window;
    the copy icon is not drawn in a list, and a web picture in it is its host alone,
    as the link that opens it; and the web address box of a row is in its text
    column: 523 B on top of the 142348 B of the head before them.
    It was set to 144290 B, the measured size plus 300 B, for the address and the
    back arrow above the preview: the list of the pages shown and the parts of an
    address (`page-trail.ts`), the arrow and the link moves in the shell, the
    group in the toolbar and its styles: 1119 B on top of the 142871 B before it.
    It was set to 144400 B, the measured size plus 300 B, for the rule that an optional
    public image may be empty: the form's mark and the preview's count of it both use
    `refusesEmptyText`: 110 B on top of the 143990 B of origin/main then.
    It was set to 144539 B, the measured size plus 300 B, for the places a click
    on a chosen item is about: the other entries of a collection left out unless
    one is the closest to the click, then that one alone, and the field named also
    when one place is left: 139 B on top of the 144100 B of origin/main then.
    It was set to 144266 B, the measured size plus 300 B, when the switch
    between two pages in the form gave way to a link in the document's heading:
    the editor is 273 B smaller than the 144239 B of origin/main then.
    It was set to 144766 B, the measured size plus 300 B, when a document that
    opens began to ask the server for its page: the request and its answer in the
    shared contract, the wait for a page that is still being found, the rule that
    says whether the preview moves, the count of the pages the person asks for,
    which cancels that move, and the line for a document that no page shows:
    500 B on top of the 143966 B before it.
    It was set to 144874 B, the measured size plus 300 B, for the words of a
    link or a button that no field holds: the page says the whole text of the
    control, the editor says Not editable for it, and the hover box is left out:
    108 B on top of the 144466 B of origin/main then.
    It was set to 145190 B, the measured size plus 300 B, when the join of a
    draft and a saved document moved to the shared contract: the join takes its
    rule of equality from the caller and has one of its own, which compares
    dates: 132 B on top of the 144758 B of origin/main then.
    It was set to 145915 B, the measured size plus 300 B, for Choose image on an
    `image()` field: the request for the list of images and its answer in the
    shared contract, the dialog it shares with the public image chooser, and its
    words in two languages: 725 B on top of the 144890 B of origin/main then.
    It was set to 148216 B, the measured size plus 300 B, when the page menu
    gained New page: its row and form, the checks that the id and the address
    are free, the wait for the new page in the preview and the two lines shown in
    its place: 2272 B on top of the 145644 B of origin/main then.
    It was set to 148924 B, the measured size plus 300 B, when Delete took the
    document's name, a new document was named as its title is typed and its form
    offered Save before Delete.
    It was set to 149426 B, the measured size plus 300 B, for the upload of a
    picture from a public image field: the file box in its dialog, the web
    address behind a link there, the thumbnail from the CMS and the words for a
    name already taken: 502 B on top of the 148624 B of origin/main then.
    It was set to 150038 B, the measured size plus 300 B, for the row names: the
    title rules and the label an item has in its schema, the body's label in the
    editor's language, and the header that wraps its tag and count: 612 B on top
    of the 149126 B of origin/main then.
    It was set to 150680 B, the measured size plus 300 B, when New page offered
    the kinds with no permalink: the two requests and their answers in the shared
    contract, the wait for a draft's address, asked one at a time and again after
    a failure, and the forgetting of a removed document's page: 642 B on top of
    the 149738 B of origin/main then.
    It was set to 151011 B, the measured size plus 300 B, for the wait of an
    undo: the question that stays with its busy button until the answer, the rows
    that leave at the yes, the documents read side by side, and the words of the
    button and of the note for a place that is not edited: 277 B on top of the
    150434 B of origin/main then.
    It was set to 151581 B, the measured size plus 300 B, when a refused publish
    named what is new or deleted: the names with their links, the count of the
    rest, the site's error under them and the words in two languages: 570 B on
    top of the 150711 B of origin/main then.
    It was set to 152386 B, the measured size plus 300 B, when a document took
    the name people use: the rule that only a text a person writes names a
    document and the removal of Markdown emphasis in the shared contract, the
    settings file's labels, the order of a fixed set, and the new fields of the
    schema answer: 805 B on top of the 151281 B of origin/main then.
    It was set to 152826 B, the measured size plus 300 B, for three changes that
    came together: the Hidden page tag above the preview, the cover of a removed
    page that names no change when there is none, and the end of the size search
    at a click in the preview: 440 B on top of the 152086 B before them.
    It was set to 154500 B, the measured size plus 300 B, for two changes that
    came together, 1674 B on top of the 152526 B before them. Duplicate adds
    720 B: its row in the page menu, the copy of a document's values, the
    form's heading and folder and the words in two languages. The switch to
    another page adds 954 B: the one overlay read that starts with the click,
    the wait it holds until the new page is on screen, the answers of an earlier
    page that end nothing, and the veil over the preview.
    It was set to 156045 B, the measured size plus 300 B, for the editor's side
    of the sign-in: noticing that the session ended, the line above Save and
    Publish, reading again what was refused, coming back to the open document,
    signing out and the words in two languages: 1545 B on top of the 154200 B
    before it.
    It was set to 156278 B, the measured size plus 300 B, for four error codes of
    the server (`forbidden`, `unknown-user`, `user-exists`, `last-owner`): 233 B
    on top of the 155745 B before them. The editor reads every error answer with
    the one table of `cms-contract`. The schemas of the users routes stay out of
    the editor: they are in `cms-contract/users`, not in the index.
    It was set to 157510 B, the measured size plus 300 B, when a copy took the
    shape of its file: 1232 B on top of the 155978 B of origin/main then, for
    the rules for where a copy goes and which relative paths it can keep, the
    file a draft names, the preview of it, the line under an MDX text, and a
    title that goes only into a field which takes a text.
    A pull request that grows the editor by more than 2500 B says in its
    description where the bytes went. A change that would go above the budget is
    asked first. A raise is then made on purpose, in the pull request that needs
    it, and is recorded here with its reason.
  - *Render latency* (e2e, `test/e2e/budgets.e2e.test.ts`): after
    warmup, median render under 30 ms and p95 under 50 ms, for an HTML page and
    for a Markdown document. The `landing/long` render budget (100 consecutive
    edits of a 44-block page) is wider: median under 60 ms and p95 under 100 ms.
    Five runs measured the median at 8 to 33 ms, so a median near 60 ms is a
    real regression, not noise. The budget file runs as its own Vitest project
    after the other e2e files (`vitest.e2e.config.ts`, `groupOrder`), so no
    other file loads the CPU while a median is measured.
  - *Memory* (same e2e file): after warmup, `rss` under 400 MB, and `heapUsed`
    grows by under 10 MB over 500 more renders. The test reads memory from a
    dev-only route (`/__dev/memory`) after a forced GC. The server is started
    with `PREVIEW_DEV=1` and `--expose-gc` for this; neither exists in
    production.
- **Browser tests** (Vitest browser mode, Chromium through Playwright) are the
  only checks that see what the bridge does in a page: hydration of islands,
  morphing unsaved content into the live DOM, computed styles, and the editor-origin
  check. The harness page plays the editor and loads the preview in an iframe
  from a real server built with `test/browser/site.config.ts`. Their
  configuration, scope and file list are in the [browser suite](#browser-suite).
- **Stryker** is described in its own section below.

## Commands

| Tool | Command | Time |
| --- | --- | --- |
| Typecheck | `cd preview-render-server && ../node_modules/.bin/tsc` | seconds |
| Typecheck, protocol | `npm run typecheck -w preview-protocol` | seconds |
| Unit tests, protocol | `npm run test -w preview-protocol` | seconds |
| Typecheck, contract | `npm run typecheck -w preview-contract` | seconds |
| Unit tests, contract | `npm run test -w preview-contract` | seconds |
| Typecheck, cms-server | `npm run typecheck -w cms-server` | seconds |
| Typecheck, sample site | `npm run typecheck -w sample-site` | seconds |
| Unit tests, cms-server | `npm run test -w cms-server` | seconds |
| Unit tests and coverage floors, all packages | `npm run coverage` (root `vitest.config.ts`: one run, prints the coverage summary, fails under any package's floor) | ~25 s (measured 2026-11-02: 24.6 to 25.5 s) |
| Lint | `node_modules/.bin/biome lint` | ~2 s |
| Format check | `node_modules/.bin/biome format` (fix with `--write`) | ~2 s |
| Unit tests, one file | `cd preview-render-server && ../node_modules/.bin/vitest run <file>` | seconds |
| Unit tests, all | `cd preview-render-server && ../node_modules/.bin/vitest run` | ~5 s (1039 tests, 35 files) |
| e2e and budgets | `cd preview-render-server && ../node_modules/.bin/vitest run --config vitest.e2e.config.ts` | ~46 s (94 tests, 14 files; measured 2026-11-02: 46.0 to 46.7 s; the budget file runs last, alone, see *Render latency* under [How each tool is applied here](#how-each-tool-is-applied-here)) |
| Browser tests | `npm run test:browser -w preview-render-server` (one file: append `-- <file>`) | ~32 s (10 files, 25 tests; measured 2026-11-02: 31.0 to 33.4 s) |
| Browser tests, cms-server | `npm run test:browser -w cms-server` (Chromium on `cms.localhost` drives the editor and its preview iframe on `preview.localhost`; one file: append `-- <file>`) | ~91 s (1 file, 2 tests, measured 2026-11-22; includes the sample-site build of the global setup) |
| Memory of one preview process (manual) | `npm run measure:memory` (see [Memory metric](#memory-metric)) | ~21 s |
| Memory of cms-server (manual) | `npm run measure:cms-memory` (see [Memory metric](#memory-metric)) | ~3 min |
| Publish timing of cms-server (manual) | `npm run measure:cms-publish`, by hand only (not in CI): after a change to publish, build or swap | the last line of the output gives the total time |
| Re-apply time on a 200-post site (manual) | `npm run measure:reapply`, by hand only (not in CI): after a change to the re-apply | ~1 min |
| Typing latency (manual) | `npm run measure:typing` (`scripts/measure-typing.mjs`; needs `npm run build -w cms-editor` first). Five sequential undisturbed runs on `landing/long`; reports the median and p95 of keystroke-to-patched-preview lag. Not in CI; fails when the median of the five p95s is over the budget of 250 ms | median of the medians 133 ms, median of the p95s 159 ms, worst p95 163 ms (five runs, 2026-12-20, development machine, shared mode) |
| Audit | `npm run audit` (needs `osv-scanner`, see below) | ~3 s |
| Knip | `npm run knip` | ~2 s |
| dependency-cruiser | `npm run depcruise` (rules: [Annex](#annex-dependency-cruiser-rules)) | ~3 s |
| Module graph | `npm run graph` (see [Module graph](#module-graph)) | ~20 s |
| Edges of one file | `npm run -s deps -- --focus "<regex>"` or `--reaches "<regex>"` | ~3 s |
| Stryker | `node scripts/stryker-run.mjs tooling/stryker/<config> --mutate <files>` (CI runs it; see Stryker) | see Stryker |
| Everything | `npm run check [-- flags]` | ~38 s fast, ~115 s with `--e2e`, ~710 s with `--all` (measured 2026-11-02, step sums, see [Running everything](#running-everything); the Stryker step is 594 s of the `--all` total) |

The e2e run builds the sample site and spawns the server, so it needs a free
port and some memory. Add `--disableConsoleIntercept` to see its `console.log`
output (the memory test prints its readings that way).

`osv-scanner` is not an npm package. It is installed once with
`winget install -e --id Google.OSVScanner --version 2.7.0` (open a new shell
afterwards so it is on PATH).

Cycles are checked by the `no-circular` rule in the `depcruise` step. It counts
type-only imports too (`tsPreCompilationDeps`), as Skott did, so a cycle made of
`import type` alone also fails. Run `npm run depcruise` to see them. The
"missing-tsc-transpiler" notice it prints is expected: the swc parser does the
work, because dependency-cruiser does not support TypeScript 7 yet.

### Module graph

`npm run graph` draws the import graph with dependency-cruiser, over the
production code of `preview-render-server`, `preview-protocol` and `preview-contract` (tests, test
helpers, Vitest configs and `.d.ts` files left out). It enforces nothing. It writes two files to `reports/graph/`:

- **`modules.html`, for people.** Open it in a browser (it loads Mermaid from a
  CDN, so it needs internet). Two diagrams: *Folders* (each `src/` folder
  collapsed to one box, about 25 edges: the architecture at a glance) and
  *Files* (every file, grouped by folder, about 75 edges). Packages are left
  out to keep it readable.
- **`deps.txt`, for agents.** One `from → to` line per edge, npm packages
  collapsed to their name (`node_modules/astro`) and Node builtins kept
  (`fs`), so `grep` answers "who imports X" and "what does X import". About
  9 KB; the JSON reporter says the same in about 110 KB.

For one question, skip the files and ask directly: `npm run -s deps -- --focus
"render/handlers"` prints that file's imports and importers, and `--reaches
"preview-protocol/src/index.ts"` prints everything that depends on it,
directly or not.

### Running everything

`npm run check` runs `scripts/check.ts` (plain Node, no dependencies, so it
behaves the same on Windows and a Linux CI). Flags go after `--` and combine:

| Flag | Runs | Time |
| --- | --- | --- |
| `--fast` (default) | tsc for the five packages (the sample site included), biome lint, biome format, unit tests and coverage floors (every package, one run), knip, depcruise, osv-scanner | ~38 s (measured 2026-11-02: the unit tests and coverage step 25 s, the rest 13 s; 2026-11-01 measured 127 s for the same steps, not explained) |
| `--e2e` | the fast set, then e2e and the budget tests, and the browser suite | the fast set plus ~77 s (measured 2026-11-02: e2e 46 s, browser 31 s) |
| `--mutation` | `node scripts/stryker-changed.ts --run`: Stryker on the files the branch changed (commit first), judged like the `mutation-diff` job | minutes to tens of minutes; see [ci-pipeline.md](ci-pipeline.md) |
| `--all` | everything above (the coverage floors run in the fast set) | the fast set plus e2e plus the changed-files mutation run |

Example: `npm run check -- --e2e --mutation`. An unknown flag exits with code 2.

The browser suites (`--e2e` runs both packages') need the Playwright Chromium
build. Install it once per machine, before the first `--e2e` run:
`npx playwright install chromium`.

The `depcruise` step enforces the import rules listed in the [annex](#annex-dependency-cruiser-rules).

- Tools run one after another (memory is low) and their output streams live. A test, build or mutation step waits
  while another worktree runs one ([CI pipeline](ci-pipeline.md), section 10).
- A failure does not stop the run; the closing summary table lists every tool
  with `pass`, `fail`, `report` or `skipped`, and its duration. The exit code
  is non-zero if any gate failed.
- Stryker shows `report`, but fails the run when its score is under
  `thresholds.break`.
- If `osv-scanner` is not on PATH, that step is `skipped` with the install
  command, and the run does not fail locally. With `CI` set a missing tool fails
  the step, and CI installs osv-scanner at a pinned version.
- **Who runs it:** a person, before a large change. The full unit suite runs
  here; a small change needs only its targeted tests.
- **Mutation timing:** the first `--mutation` run after tests change can be
  long (9 min once, when the stored baseline was stale and only 281 of 2684
  mutants were reused). The next run reused all 2684 and took 26 s. Changing
  one line of source re-runs only the mutants on that code.
- **The sample-site build "exit 1" :**
  `npm run build` and `npm run build:sample` in `preview-render-server` exit 1
  when `.build/sample-site` already holds files from an earlier build but no
  `bundle.json`. `assertOutDirIsSafe` (`preview-render-server/src/site-config.ts`)
  refuses to clear a folder it did not create. A fresh `--out` folder builds
  with exit 0 (checked on Windows, 2026-11-07). The stale folder is gitignored:
  delete it, or pass a new `--out`. CI runs no site build step; its e2e tests
  build into fresh `.build/e2e-*` folders, so the check never trips there.

### Pre-commit hook

`.githooks/pre-commit` (plain `sh`) first scans the staged changes for secrets with gitleaks (`tooling/security/gitleaks.toml`;
`winget install Gitleaks.Gitleaks`; the hook fails if it is missing). Then it runs a typecheck only when a staged path
can change its result, then `biome lint`, `biome format` and `depcruise`, stopping at the first failure. Measured on
Windows with a warm cache: about 6 s for a commit that needs no typecheck, about 15 s when both run. Unit
tests run before a push instead (the pre-push hook, [CI pipeline](ci-pipeline.md), section 10); Knip and the audit stay in `npm run check`. Enable both hooks once per clone:

```sh
git config core.hooksPath .githooks
```

Git for Windows runs it with its bundled `sh`, so PowerShell needs nothing
extra. Skip it with `git commit --no-verify` only rarely, and say why in the
commit message.

Which typecheck runs: `preview-render-server` (its program also reads
`cms-contract`, `preview-contract`, `preview-protocol` and `scripts/lib`) when a
staged path is under one of those folders, or is the root `package.json`,
`package-lock.json` or a `tsconfig*.json`; `preview-protocol` when a staged path
is under its own folder or is one of those root files. Deleted and renamed paths
count. A commit with nothing staged (`--allow-empty`, or an amend that changes
only the message) runs no typecheck. An amend checks only the paths it stages;
`fast` in CI runs both typechecks on every push.

### How to read the results

- **tsc:** no output and exit 0 is a pass. Each error is
  `file(line,col): error TSxxxx: message`. Read the first line of each.
- **Biome:** exit 0 is a pass. Each finding names the rule and the line. For
  format findings, run `biome format --write` rather than editing by hand.
- **Unit and e2e tests:** on a failure read the one assertion line (expected
  against received), not the stack trace.
- **osv-scanner, a package vulnerability:** upgrade the dependency, or add an
  `[[IgnoredVulns]]` entry with `id`, `ignoreUntil` (at most three months out)
  and a `reason`.
- **osv-scanner, an expired ignore entry:** the audit fails again once
  `ignoreUntil` passes. Re-check the entry (is the advisory still unfixed? is
  the package still dev-only?), then either upgrade or renew the date with a
  fresh reason. Do not renew blindly.
- **Knip:** it should print nothing. A new finding is either dead code (delete
  it) or a file used in a way Knip cannot see (declare it in `knip.json`).
  Knip's output is easy to over-trust: check a flagged item before deleting it.
- **dependency-cruiser:** a violation names the rule (see the [annex](#annex-dependency-cruiser-rules)) and the `from → to` edge. Fix the import, not the config. The one legitimate config edit is an `fs` allowlist entry (`request-path-fs-allowlist`), which needs a comment giving the reason the file only reads. Orphan warnings print but never fail the run.
- **Cycles:** a `no-circular` violation is a real runtime cycle, so fix the import
  structure (move the shared piece to a third file). To see its edges, run
  `npm run -s deps -- --reaches "<regex>"`.
- **Files loaded by path:** the graph follows only `import` statements, so
  `src/dev/memory-route.ts` and `src/client/bridge.ts` (both loaded through
  `new URL(...)` in `integration.ts`) show as orphans. They are not dead code.
- **Budget failures:** the assertion prints the measured value next to its
  bound, for example `bridge is 6477 bytes gzipped, budget 6650`. Latency and
  memory numbers can be noisy on a busy machine, so re-run once before
  digging. A real regression repeats.
- **Memory test:** it judges `heapUsed` growth, not RSS growth. RSS only has a
  coarse ceiling (400 MB) because V8 reserves heap and the OS keeps freed pages,
  so RSS moves by tens of MB between runs without a leak. A live-heap rise of
  several MB across the 500 renders is the real signal of a leak.
- **Browser tests:** a failure names the test and the assertion, and some name
  a GAP or KNOWN LIMIT (asserted as the product does today, so they pass). A
  run that loses its browser connection under low memory has passed on a
  re-run; re-run once before digging, as with the budgets.
- **Memory metric:** compare private memory across runs, not rss. Private
  memory is what the process owns; rss also counts shared pages.

## Stryker (mutation testing)

Line coverage says which code the tests *run*, not whether they would *notice*
it being wrong. Stryker changes the production code in small ways, one change
at a time (a `<` becomes `<=`, a condition becomes `true`, a string becomes
empty). Each change is a *mutant*. It then re-runs the tests: if one fails the
mutant is *killed* (good); if none fails it *survived* (the tests do not pin
that behaviour down).

- **Packages covered:** `preview-render-server`, `preview-contract`,
  `preview-protocol` and `cms-server` (`mutate` in `tooling/stryker/stryker.config.json`). Their tests run through
  `tooling/vitest/vitest.mutation.config.ts`, which lists each package as a Vitest project;
  a new package needs a project entry there as well as `mutate` globs.
  `vitest.related: true` is set so a single-file run (`--mutate <file>`) runs only
  the tests that import that file.
- **Tests left out of the Stryker run:** `cms-editor/src/model/added-elements.test.ts`, which builds the
  sample site's schemas while the sandbox leaves `sample-site` out (`ignorePatterns`), and
  `cms-editor/src/main.test.tsx`. `main.tsx` is not mutated, and that test re-imports the entry graph (`vi.resetModules()` and `import('./main.tsx')`)
  inside each test. Under `perTest` coverage that would count every module the entry imports at load
  time (for example `strings/en.ts`) as covered by a test that asserts none of it. Both files are
  left out of the two Stryker Vitest configs only: `tooling/vitest/vitest.mutation.config.ts` (the
  whole-repo run) and `tooling/vitest/vitest.mutation.cms-editor-app.config.ts` (the `cms-editor-app`
  group). `stryker.config.json` cannot hold it: the runner takes only `configFile`, `dir`, `related`
  and `pool`. The normal unit run (`vitest.projects.ts`) still runs both.
- **Where it runs (renderer):** on `preview-render-server/src`, excluding test files, type
  files and the entry scripts and routes that unit tests cannot reach (the
  exclusions mirror the coverage exclusions in `vitest.config.ts`). Tests run
  through Vitest with `coverageAnalysis: perTest`, so each mutant runs only the
  tests that cover its line.
- **Score:** (killed + timeout) / (killed + timeout + survived + no coverage).
  Errored mutants are not counted. Thresholds in `tooling/stryker/stryker.config.json`: `high`
  90, `low` 80. Above 90 is healthy; below 80 needs attention.
- **Floor:** `break` is 75 . A score below 75
  fails the run. The thresholds live only in `tooling/stryker/stryker.config.json`; the docs quote them
  from there.
  It is a ratchet: raise it when the score rises; lower it only
  with a reason in the commit.
- **Per-package gates: none.** One pooled
  threshold: `break` 75 on the whole run, and the per-file 80 on the changed
  files in `mutation-diff`. The coverage floors stay per package (above).
- **Report:** open `reports/mutation/mutation.html` in a browser. Filter by
  file, then by status (Survived, NoCoverage); each survivor shows the original
  and the changed code. `reports/` is gitignored.
- **Triage survivors**, in this order:
  1. *No coverage:* no test reaches the code. Add one.
  2. *Conditions and logic* (boundaries, `&&` against `||`, error paths): add a
     test whose input tells the original from the mutant.
  3. *Equivalent mutants* (the change cannot alter behaviour, such as a
     `?? ''` fallback that is never reached) and *bare constants* (regexes,
     word lists, message strings) last. They are usually not worth a test.
- **One file (local, the exception):** `node scripts/stryker-run.mjs tooling/stryker/stryker.renderer.config.mjs --mutate "preview-render-server/src/overlay/dates.ts"`
  takes seconds to a few minutes depending on the file.
- **Where it runs:** in CI (`mutation-diff` on every pull request push, advisory: read before review, not a required check; `mutation-full`
  nightly and by hand before a release); see [ci-pipeline.md](ci-pipeline.md). Locally only through
  `scripts/stryker-run.mjs`, never `npx stryker run`.
- **Split groups in `mutation-full`:** `renderer`, `cms-server` and `cms-editor-app` do not fit in one job each, so
  they run as two, three and four shards with the group's config (`SHARDS` and `splitShards` in
  `scripts/lib/stryker-parts.ts`). The files are divided by estimated time: the measured seconds in `FILE_SECONDS` for
  the slow files, size for the rest. The verdict fails when a shard has no report, or a file of the group is not in exactly one shard. The
  score is judged on all reports together, and the per-file baseline still names the group, not the shard. A new shard
  needs a line in the workflow's matrix and the new count in `SHARDS`.

### Running Stryker through the script

A raw `npx stryker run` creates its sandbox (`.stryker-tmp`) inside the repo. The sandbox has
no `.git`, so a git call made by a test or a mutant climbs to the main checkout. This switched
the checkout to another branch three times. The
rules that came from it:

1. **Clean tree.** Commit or stash before a run.
2. **Tripwire hook.** `.githooks/reference-transaction` refuses any ref or `HEAD` change in the
   main checkout while `VITEST` or `STRYKER_MUTATOR_WORKER` is set. Needs `core.hooksPath`
   set to `.githooks` (see Pre-commit hook).
3. **Only the script runs Stryker:** `node scripts/stryker-run.mjs <config> --mutate <files>`.
   It refuses a dirty tree and a run without `--mutate`, adds `--force`, exports `HEAD` with
   `git archive` to `%TEMP%\avc-stryker\<stamp>` (no `.git`, no repository above it), links
   `node_modules` with junctions, and checks that git finds no repository there. Before and
   after, it compares the main checkout's branch, `HEAD`, refs (except refs of other tools that write
   their own refs), local config (except `branch.*` tracking lines) and root `node_modules`. A change
   of refs alone (a branch made or deleted) is printed as a note and the results are kept. Any other
   change is named, copies nothing back, and exits 75; `stryker-changed.ts` runs that group once
   more. Cleanup removes junctions as links, never following them.

Configs: one per group (`tooling/stryker/stryker.<group>.config.mjs`, groups in [ci-pipeline.md](ci-pipeline.md) section 3; `cms-server/src/` is seven groups (six by folder or file, plus the rest); `cms-editor` is `cms-editor/src/api/`). Output: `reports/stryker-runs/<stamp>/`
(`run.json` has the config, arguments and `HEAD`), plus the console output. Each run starts
from an empty incremental file, so the accumulated `reports/stryker-triage-*.json` files are
not updated. `--mutate` is required; the whole repo runs in CI as `mutation-full`.

### Incremental mode

`"incremental": true`, with the baseline stored in
`reports/stryker-incremental.json` (gitignored, so local to the machine).

- Only mutants whose code or covering tests changed since the last run are
  re-run; the rest reuse the stored result. The summary line says how many were
  reused.
- Changing a test or the config re-runs every mutant those tests cover, so a
  small edit to a widely used test file can still mean a long run.
- Delete `reports/stryker-incremental.json` to force a full run, or pass
  `--force` to re-run everything while still updating the file.
- A fresh clone has no baseline, so its first run is a full run. CI does not use
  incremental mode: `stryker-run.mjs` always passes `--force`, so every score is
  fresh.

## Browser suite

The browser suite runs the preview in a real Chromium, which the HTTP tests
cannot do: hydration of islands, morphing unsaved content into the live page,
computed styles, and the editor-origin check.

- **Where:** `preview-render-server/test/browser/`, ten `*.browser.test.ts`
  files (25 tests), with `vitest.browser.config.ts`. Vitest runs in browser
  mode through `@vitest/browser-playwright`, on Chromium headless. It needs the
  Playwright Chromium build (`npx playwright install chromium`, once per
  machine).
- **How it works:** a harness page on port 5174 (`origin.ts`) plays the editor.
  `global-setup.ts` builds `site.config.ts` (the sample site) and starts it on a
  free port with the harness origin in `PREVIEW_EDITOR_ORIGINS`. It also starts the
  fixture `trailing-slash-base-site` under its base (`/docs`), for
  `base-path.browser.test.ts`. The harness loads that preview in an iframe and sends
  it the real protocol messages.
  `commands.ts` holds the custom commands (`previewEval`, `delayRenders`, and
  others) that run in Node with Playwright's API, because the iframe is
  cross-origin to the harness page.
- **Run:** `npm run test:browser -w preview-render-server`. Files run one at a
  time (`fileParallelism: false`; memory is low). To run one file, append it:
  `npm run test:browser -w preview-render-server -- morph.browser.test.ts`.
- **Gate:** the `browser` step of `npm run check -- --e2e`, after e2e and the
  budgets.
- **cms-server browser project:** `cms-server/test/browser/`, run by
  `npm run test:browser -w cms-server` (`vitest.browser.config.ts`, the same
  Playwright and Chromium, so the install above covers it). The same `browser`
  step runs it. It drives the editor and the preview together.
- **Out of the coverage floors and Stryker on purpose.** The root
  `vitest.config.ts` includes only each package's `src/`, so the coverage run
  never reaches `test/browser/`. Stryker mutates only `src/` and runs through
  `tooling/vitest/vitest.mutation.config.ts`, and a browser test cannot map a mutant to its
  line. Its floors are unchanged by the browser suite.
- **Not in dependency-cruiser's scope.** It scans `src/` only, so the suite is
  not checked by it. Production code still may not import `test/`
  (`no-test-in-production`).
- **Knip:** `test/browser/commands.ts` and `test/browser/site.config.ts` are
  entry points in `knip.json`: the commands are reached by name through the
  config's `commands` object, and the site config is named by a path string in
  `global-setup.ts`. Knip cannot follow either.

## Memory metric

`npm run measure:memory` (`scripts/measure-memory.mjs`) is a manual script, not
a gate. It builds the default sample (`sites/sample-site.config.ts`), starts
its server in its own process, and reports two numbers at three points: idle
(listening, no request), after warm-up (`POST /__preview/warm`), and after 100
renders of `landing/home-v2`.

- **rss** is `process.memoryUsage().rss` from `/__dev/memory`, after a forced
  GC, the same figure the memory budget uses.
- **Private memory** comes from the OS: the private working set on Windows
  (`WorkingSetPrivate`), and `Private_Clean` plus `Private_Dirty` in
  `/proc/<pid>/smaps_rollup` on Linux. Only Windows has been run.
- Measured on Windows in October 2026, on the single-process preview node, before render workers. Current figures by isolation mode are in [How it works](../how-it-works.md#footprint).

  | Stage | rss | Private |
  | --- | --- | --- |
  | Idle | 98.8 MB | 49.0 MB |
  | After warm-up | 202.0 MB | 150.2 MB |
  | After 100 renders | 231.3 MB | 177.6 MB |

  Record both figures and the machine's conditions next to any new reading.

## Adding a workspace package

Every new package (`cms-server` is next) has to join the guardrails, because
most tools list their scope by path and a package they do not list is
unchecked. Go through this list when the package is created:

1. **Root `package.json`:** add it to `workspaces`.
2. **Package scripts:** `typecheck` (`tsc`) and `test` (`vitest run`), as in
   `preview-protocol`.
3. **`tsconfig.json`:** copy `preview-protocol/tsconfig.json`, so the strict
   flags carry over. Do not relax one for the new package.
4. **`biome.json`:** add `<package>/**` to `files.includes`.
5. **`knip.json`:** add a `workspaces` entry with its entry points (files
   loaded by name rather than imported).
6. **`tooling/stryker/stryker.config.json`:** add its `src` globs to `mutate`, with the same
   exclusions as for the render server (glue scripts with top-level effects).
7. **`package.json` `depcruise` script:** add `<package>/src` to the paths, and
   add rules for what the package may and may not import (see the
   [annex](#annex-dependency-cruiser-rules)). Update the annex table. Add the
   same path to the `deps` script and to `BASE`, `INTERNAL` and `FOLDERS` in
   `scripts/graph.ts`.
8. **`scripts/check.ts`:** add its `typecheck` step to `FAST`. Its unit tests
   run in the one `unit tests + coverage` step, so they need no step of their own.
9. **Coverage:** add a project for it to `vitest.projects.ts` (shared by the coverage and Stryker configs) and a per-package threshold glob to the root `vitest.config.ts`
   threshold, so the unified coverage run covers it. A package
   without a floor is unguarded.
10. **This manual:** update the overview and command tables.

Skipping a line does not fail anything; the package is just unchecked. That
is the reason for the list.

## Annex: dependency-cruiser rules

`npm run depcruise` checks every import under `preview-render-server/src`,
`preview-protocol/src`, `preview-contract/src` and `cms-server/src` against `tooling/dependency-cruiser/dependency-cruiser.cjs`. A rule is an
"allowed to import" question; a violation prints the rule name below.
"Request path" means the files that serve a preview request: `render/`,
`overlay/`, `client/`, `serve/` (the front server and the gate), `*-route.ts` and
`request-guard.ts`.

| Rule | In plain words | Why | Severity |
| --- | --- | --- | --- |
| `client-stays-browser-safe` | `client/` imports no `node:*` builtin, no server module outside `client/` and nothing from `preview-contract` (its index pulls in `node:crypto` and Zod) | the bridge runs in the browser and has a size budget | error |
| `protocol-is-a-leaf` | `preview-protocol` never imports `preview-render-server` or `cms-server` | it is the shared contract; the CMS app imports it too | error |
| `contract-is-a-leaf` | `preview-contract` imports no workspace package except `preview-protocol` (Zod is external and allowed) | it is shared with `cms-server`; it must not pull in the renderer, the sample site or the CMS server | error |
| `request-path-no-process-or-git` | the request path imports no `child_process`, git library or store/write module | the preview node is read-only (decision 4) | error |
| `request-path-fs-allowlist` | only `render/runtime.ts`, `overlay/plugins.ts` and `serve/static.ts` import `fs` | the tool sees imports, not calls, so each `fs` user is reviewed once; `serve/static.ts` only reads the client folder, traversal-guarded | error |
| `renderer-never-imports-cms-server` | `preview-render-server` never imports `cms-server` | the two apps share only `preview-contract` and `preview-protocol` (design 5.11) | error |
| `cms-server-never-imports-renderer` | `cms-server` imports no `preview-render-server` module | the CMS uses `preview-protocol` and `preview-contract` only (design 5.11) | error |
| `child-process-only-in-git-and-preview` | only `cms-server/src/git/` and `cms-server/src/preview/` import `node:child_process` | process calls stay in two reviewable places (design 5.11) | error |
| `hono-only-in-http` | only `cms-server/src/http/` imports `hono` | the other CMS modules stay HTTP-free (design 5.11) | error |
| `no-circular` | no runtime import cycles (`import type` is ignored) | cycles break load order and make code hard to test | error |
| `no-test-in-production` | production code (the four packages' `src`) never imports a test, test helper or fixture | tests must not ship or shape the build | error |
| `no-orphans` | lists files nothing imports | Knip already gates dead code; entries loaded by URL look orphaned | warning |
| `not-to-unresolvable` | every import resolves (`virtual:` and `astro:` are exempt) | a typo or missing dependency fails here | error |

Test files (`*.test.ts` and anything under `test/`) are exempt from
`child-process-only-in-git-and-preview` and `hono-only-in-http` (`pathNot: TESTS`),
because the git test harness (`cms-server/test/helpers/`) runs `git` in tests.
Packages in `node_modules` are shown as edges but not followed (`doNotFollow`),
so the `node_modules/` matchers see them.

Out of scope on purpose: build-time code (`manifest/`, `schema/`, `build.ts`,
`integration.ts`) writes files, and `dev/` runs only under `PREVIEW_DEV`.

**When a rule fails:** fix the import, not the rule. The one routine config
edit is a new `fs` allowlist entry, with a comment saying why the file only
reads. To change or add a rule, edit `tooling/dependency-cruiser/dependency-cruiser.cjs` and update this
table.
