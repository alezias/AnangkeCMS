# Build a site that edits well

This page is for a developer, or a developer's coding agent, who builds an Astro site that people will edit in AnangkeCMS. To connect a site that exists, start with [run the CMS on your own site](own-site.md).

Build your site the way the Astro docs show, and the CMS will understand most of it. There are three levels, counted per collection:

- **Tier 3, as it comes.** You do nothing. The CMS reads your routes, collections and schemas.
- **Tier 2, described.** You add one data file, `anangke.json`. No change to your code.
- **Tier 1, built for it.** Your code also follows the rules below.

**What the CMS cannot edit:** texts written in your templates, live collections, and what only the browser works out (search results, the products in a visitor's cart). Move a text to a content collection to make it editable, also one that a script draws, such as the words of an [empty cart](#a-state-that-is-not-happening-now). Collections must use `astro:content` with a glob or file loader.

## How to work through it

1. Connect the site and start the CMS once, so it builds the site. See [own-site](own-site.md).
2. From the CMS repository, write the first `anangke.json` into your own checkout of the site (the folder with its `package.json`):

   ```sh
   npm run site:report -- --draft "../my-site"
   ```

3. Correct the file and the code with the two tables below.
4. Commit and push. The report reads the last build of the CMS's clone, so wait for that build. Then run `npm run site:report` again.
5. Click through your pages in the editor. The report cannot check this for you.

[The site report](own-site.md#the-site-report-npm-run-sitereport) shows the level of each collection, what is missing, and what it could only guess. It gives tier 2 when the file has a label for the collection and names nothing of it that is missing. It gives tier 1 when, besides, every field has a title and no text field looks like a link written without `reference()`. It does not check the other rules on this page.

## Tier 2: describe the site

`anangke.json` sits beside your `package.json`. It holds data only and needs `"version": 1`. All its keys are in [settings the site keeps itself](own-site.md#settings-the-site-keeps-itself-anangkejson).

```json
{
  "$schema": "https://raw.githubusercontent.com/alezias/AnangkeCMS/main/docs/anangke.schema.json",
  "version": 1,
  "collections": {
    "pages": { "label": "Pages", "fixed": true },
    "settings": { "label": "Settings", "shared": true }
  },
  "pages": { "/": "pages/home", "/contact": "pages/contact" }
}
```

| In `anangke.json` | Without it |
| --- | --- |
| Name the document of each fixed page (home, contact) in `pages` | The page's own document may not be first in the list |
| Mark a collection of site-wide settings `shared` | Settings may mix with the page's own texts |
| Give each collection a `label`. Write `{ "many": …, "one": … }` when one item has another name | Editors see names made from your folder names |
| Give each text field that holds a path of `public/` the `public-image` widget in `uiHints` ([how](own-site.md#mark-the-fields-that-hold-a-picture-of-public)) | Editors type image paths by hand |
| Set `permalink` where the report shows entries with no page of their own although they have one, and `permalink: false` for entries with no page | The switch to the entry's page may be missing |
| Mark collections whose files your build needs as `fixed` | An editor can delete a page your build requires |
| List pages whose scripts keep data in memory in `reload` | The preview shows old values after an edit. The live site is not affected |

A label may also carry `new`, the text of the button for a new document. The CMS accepts it, but the editor does not show it yet.

The file cannot name the repository, the branch, the origins, a credential or the publish check: those stay in `cms.config.ts` on the machine that runs the CMS. A wrong value stops the build, and the message names the key.

## Tier 1: build for it

Every rule in this table is optional: a site that follows none of them still works in the CMS. The right column says what an editor misses. One thing is not a choice: [do nothing real from the preview](#do-nothing-real-from-the-preview).

| Rule | Without it |
| --- | --- |
| Pass the entry itself in `props` from `getStaticPaths` (not only its `data`), or fetch it with `getEntry` by the route's parameter | The CMS has to guess which document the page shows |
| Link entries with `reference()`, not with a typed code, and fetch them with `getEntry` | Editors type codes by hand, a wrong code breaks the page, and an editor cannot change which item a place shows |
| Write a union of objects in the schema as `z.discriminatedUnion` on a string key, with a literal of that key in every branch | The union has no form: its value shows as one JSON field |
| Make a block a list when an editor may want to add, remove or reorder its items: chosen products, contact cards, panels. Name each part only when the design needs exactly those | The texts can be edited, but not which items there are nor their order |
| Draw a list in the order of the content. Do not sort or cut it in the code | An editor moves an item and the page does not change |
| Give every field a title and a description in the schema: `.meta({ title: "…", description: "…" })` | The labels are made from your key names, and there is no help |
| When a text may hold tokens such as `{threshold}`, refuse unknown ones in the schema with a message that lists the valid ones, and say in the field's description where each value is edited | A mistyped token shows on the page as it is written |
| Keep the texts of fixed pages in a collection | They cannot be edited |
| Mark what the CMS cannot find with `data-cms`, in the preview only: a formatted price or date, an icon, a text drawn by a script | A click may say "Not editable" |
| Mark a value your site works out with `data-cms="none"` | The CMS may guess a wrong field |
| Listen for `cms:updated` on `document` and draw your data again after an edit. Then remove the page from `reload` | A script's values stay old after an edit, or the page has to reload each time |
| Listen for [`cms:reveal`](own-site.md#scripts-that-open-what-holds-a-field-cmsreveal) on `document` to open the drawer, menu or tab that holds the field being edited, without moving the focus | An editor cannot see what they type in a closed drawer, menu or tab |

### Marks

Copy this helper into your site, for example as `src/lib/cmsMark.ts`. It writes nothing outside a preview build, so your live pages do not show the names of your files.

```ts
export const cmsMark = (mark: string): { "data-cms"?: string } =>
  import.meta.env.CMS_PREVIEW ? { "data-cms": mark } : {};
```

```astro
<span {...cmsMark(`products/${product.id}#price`)}>{formatPrice(product.data.price)}</span>
<strong {...cmsMark("none")}>{total}</strong>
```

The values a mark can take are in [marks for what a click cannot find](own-site.md#marks-for-what-a-click-cannot-find-data-cms).

### Scripts after an edit

The preview patches the new markup into the page, and your scripts do not run again by themselves. Make the function safe to run twice:

```js
document.addEventListener("cms:updated", formatPrices);
```

See [scripts that run again after an edit](own-site.md#scripts-that-run-again-after-an-edit-cmsupdated).

### Do nothing real from the preview

The scripts of your pages run in the preview as they do for a visitor, in **Edit** as well as in **Browse**, and the CMS blocks none of them. An order sent from there is a real order. Leave out of a preview build what reaches the outside world, or point it at a test address: analytics, orders, payments, forms and messages.

```astro
{!import.meta.env.CMS_PREVIEW && <Analytics />}
```

### A state that is not happening now

Some texts are on no page until something happens: an order just sent, an empty cart, a form's error. An editor can open their fields, but the preview has nothing to show. Your script can draw that state with sample data when [`cms:reveal`](own-site.md#scripts-that-open-what-holds-a-field-cmsreveal) names one of its fields:

```js
document.addEventListener("cms:reveal", (event) => {
  const { document: key, path, waitUntil } = event.detail;
  if (key === "site/cart" && path.startsWith("sent.")) {
    waitUntil(drawSampleOrder());
  } else {
    drawVisitorCart();
  }
});
```

- **Choose by `document` and `path`.** `element` is absent until your script has drawn the text.
- **Draw the sample again each time the event comes.** It comes after every edit, when the page holds the new text.
- **Mark each text you draw** with `data-cms`. The preview then outlines it at once. Without a mark that can take a second or more.
- **Never save the sample.** Keep it out of the visitor's cart and storage, and bring their own state back when the event names another field or none.
- **Its buttons do nothing real.**

## Good to have

- **Unique titles in a collection.** Two entries with one title are hard to tell apart in the list.
- **Hide internal notes** with a `hidden` UI hint. The form and the click search then skip them. The key is the collection, then the field's path, without `data`:

  ```json
  { "uiHints": { "products.reviewNote": { "hidden": true } } }
  ```

- **Do not keep content in module variables.** The preview is slower, since it must render in fresh processes, and it can miss that a page reads a collection.
- **Use `publish.buildCheck: 'always'`** in `cms.config.ts` when a publish goes straight to the live site.
