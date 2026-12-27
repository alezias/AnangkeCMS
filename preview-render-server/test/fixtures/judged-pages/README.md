# Judged pages

Pages of public templates, frozen for `test/browser/judged-pages.browser.test.ts`. A person judged the box of each field
on them. The test fails when the page map answers any field differently, and names the rows that moved.

| Folder | Template | Kind of site | What it holds that the small shape pages do not |
| --- | --- | --- | --- |
| `stratus/` | [CloudCannon/stratus-astro-documentation-template](https://github.com/CloudCannon/stratus-astro-documentation-template) 1.0.0 | Documentation | A sidebar tree of grouped and nested pages, breadcrumbs and a next link, all from the same documents |
| `astroplate/` | [zeon-studio/astroplate](https://github.com/zeon-studio/astroplate) 6.2.1 | Blog starter, an author page | A marker render that puts a list in another order, so a title is looked for and found in a hidden link |
| `astro-paper/` | [satnaing/astro-paper](https://github.com/satnaing/astro-paper) 7.2.1 | Blog archive | Posts grouped under year and month headings, with dates that have no marker |
| `pinwheel/` | [themefisher/pinwheel-astro](https://github.com/themefisher/pinwheel-astro) 4.0.2 | Product marketing, a pricing page | Price cards in an island, a closed menu and closed questions, and settings that the page does not show |

All four are under the MIT license; each folder keeps the template's `LICENSE`.

Each page folder has:

- `page.html`: the render of the page. `data-unseen` marks the elements that nobody saw at 1280 by 900 with the site's
  styles, since the frozen page has none.
- `marked.html` and `probe.json`: the marker render the bridge settled on, its tokens, its references and the page's own
  document.
- `answers.json`: every field of the documents the page reads, with the answer of the map. `wrong` lists the rows whose
  answer is known to be wrong, and `loose` those whose answer is wider than it could be and was not counted as wrong.

The HTML is cut down to what the map reads: classes, styles, comments and the insides of scripts, styles and drawings are
gone, unless a marker is in them.

When a change of a rule moves a row on purpose, look at the element the new answer names, and write the new answer into
`answers.json`. Take a row out of `wrong` or `loose` when its new answer is right.
