# Frozen pages of public templates

Fixtures of `test/browser/judged-pages.browser.test.ts`, with the answer the page map gave for each field when the page
was frozen. The test fails when an answer moves and names the rows, and when a field has no row or the map's own
round-trip check breaks.

| Folder | Template | Kind of site | What it holds that the small shape pages do not |
| --- | --- | --- | --- |
| `stratus/` | [CloudCannon/stratus-astro-documentation-template](https://github.com/CloudCannon/stratus-astro-documentation-template) 1.0.0 | Documentation | A sidebar tree of grouped and nested pages, breadcrumbs and a next link, all from the same documents |
| `astroplate/` | [zeon-studio/astroplate](https://github.com/zeon-studio/astroplate) 6.2.1 | Blog starter, an author page | A marker render that puts a list in another order, so a title is looked for and found in a hidden link |
| `astro-paper/` | [satnaing/astro-paper](https://github.com/satnaing/astro-paper) 7.2.1 | Blog archive | Posts grouped under year and month headings, with dates that have no marker |
| `pinwheel/` | [themefisher/pinwheel-astro](https://github.com/themefisher/pinwheel-astro) 4.0.2 | Product marketing, a pricing page | Price cards in an island, a closed menu and closed questions, and settings that the page does not show |

All four are under the MIT license; each folder keeps the template's `LICENSE`.

## Terms for pages from elsewhere

Only permissive licenses (MIT, BSD, Apache-2.0, ISC), no GPL, and nothing of a client or a store. The template's
license file stays beside its fixtures, with a line naming the source in `THIRD_PARTY_NOTICES.md`. Test files only,
holding only what the test reads: cut-down rendered HTML, with no image, font, style sheet or script code of the
template. No personal data beyond the template's made-up samples.

## How far the answers were checked

Not row by row, and most not against a picture. The boxes were read in tables that give one line to each group of like
rows of a site, to count the wrong ones; rows with no box (`page`, `none`) were not looked at. The rows in `wrong` and
`loose` are those of the groups found wrong or wide. Two rows of these pages were also looked at in pictures:
`docs/introduction#data.image` in `stratus/token-reference`, and
`posts/how-to-configure-astropaper-theme#data.tags.0` in `astro-paper/archives`. So an answer with no mark is what the
map did, not proof that it is right.

## The files

Each page folder has:

- `page.html`: the render of the page. `data-unseen` marks the elements that nobody saw at 1280 by 900 with the site's
  styles, since the frozen page has none.
- `marked.html` and `probe.json`: the marker render the bridge settled on, its tokens, its references and the page's own
  document.
- `answers.json`: every field of the documents the page reads, with the answer of the map. `wrong` lists the rows whose
  answer is known to be wrong, and `loose` those whose answer is wider than it could be and was not counted as wrong.

The HTML is cut down to what the map reads: classes, styles, comments and the insides of scripts, styles and drawings are
gone. The JSON-LD data of a page stays, and a drawing with a marker in it; a script with a marker keeps the marker and
none of its code.

When a change of a rule moves a row on purpose, look at the element the new answer names, and write the new answer into
`answers.json`. Take a row out of `wrong` or `loose` when its new answer is right.
