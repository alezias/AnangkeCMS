# Run the CMS on your own site

This guide takes a site you already build with Astro and opens it in the editor. Run the steps in order. Each step ends with the check that says it worked.

The CMS runs beside your site. It keeps its own clone under `.cms/<site>/` and pushes a publish to your site's repository; it never writes to your working folder.

The own-site setup is experimental: not every site works. The limits are at the end.

**Connect only a site you trust.** The CMS runs the connected site's code, for its build and its preview, and it pushes to that site's repository. To report a security problem, see [SECURITY.md](../SECURITY.md).

You need Node 26, git 2.29 or newer, Chrome, Edge or Brave, and ports 4400 and 4401 free. This repository is the CMS. Your site is a separate folder. You also need a local checkout of your site, because `site:install` reads its `package.json` and its lockfile.

## 1. Stop any running CMS

Press Ctrl+C in the terminal that runs the CMS.

The config is read at start, so a change takes effect only after a restart.

Check: the prompt returns.

## 2. Install the packages

From the root of this repository:

```sh
npm ci
```

It installs the packages of the CMS from its lockfile. Your site's own packages are installed at the end of step 4, once the config names your site.

Check: the command exits with 0.

## 3. Create the preview site config

The preview renderer needs one config per site. Create `preview-render-server/sites/my-site.config.ts`, where `my-site` is the `site` you choose in step 4:

```ts
import type { SiteConfig } from '../src/types.ts';

// cms-server passes --root, so it replaces this path with its clone of your site.
// Set it to your own site folder, relative to this file, only for a standalone run.
export default {
  root: '../../sample-site',
  regions: {},
  port: 4401,
} satisfies SiteConfig;
```

- `regions` stays empty for a first run. A region names a component of your site, and the preview works without one.
- The CMS sets the root of the preview build and the port of the preview node itself, so `root` and `port` matter only when you run preview-render-server on its own. Keep `port` at 4401, the port of `origins.preview` in step 4.

**Do not copy `sample-site.config.ts`.** It describes the sample site, not yours. Its `buildTimeFields` name `data:src/config/config.json` and `data:src/config/theme.json`, and a `buildTimeFields` file your site does not have fails the build with `documents.json not written: <cause>`. Its `uiHints` name sample fields such as `blog.description` and `landing.blocks[].title`. A hint that matches no field is dropped with a warning: `ui hint "<key>" matches no field, so it is not applied`.

Check: this prints the object you wrote.

```sh
node -e "import('./preview-render-server/sites/my-site.config.ts').then((m) => console.log(m.default))"
```

## 4. Write `cms.config.ts`

Create `cms.config.ts` at the root of this repository. The file is gitignored; it belongs to this machine.

```ts
export default {
  site: 'my-site',
  remote: 'git@github.com:OWNER/REPO.git',
  previewSiteConfig: 'preview-render-server/sites/my-site.config.ts',
  origins: {
    cms: 'http://cms.localhost:4400',
    preview: 'http://preview.localhost:4401',
  },
  publish: { buildCheck: 'auto' },
};
```

- `site` names the folder `.cms/<site>/`. Use lower-case letters, digits and hyphens.
- `remote` is your site's repository. `git@github.com:OWNER/REPO.git` signs in with SSH; `https://github.com/OWNER/REPO.git` uses the credential helper.
- `previewSiteConfig` is relative to this file, so it starts at the repository root.
- `origins` must differ, and should use two host names: cookies ignore the port, so one host name shares them. The two names must belong to one site, as `cms.localhost` and `preview.localhost` do, or two subdomains of one domain; otherwise the preview and the image thumbnails do not load.
- `publish.buildCheck` is `always`, `auto` or `never`. `auto` builds before the push only when the change needs it.

Add one or both to the object when they apply:

| Field | Add it when |
| --- | --- |
| `branch` | The branch to read from and publish to is not `main`. |
| `siteDir` | Your site is in a subfolder of the repository. A relative path. |

Publishing pushes your saved changes as one commit to `refs/heads/<branch>` of `remote`, never forced. It pushes to `remote` only; it does not open a pull request.

The other fields and their defaults are in the [configuration reference](configuration.md). `npm run doctor` checks this file against the schema in step 6.

What describes the site itself, such as the names of its collections, can go in [`anangke.json`](#settings-the-site-keeps-itself-anangkejson) in your site's repository instead; you need none for a first run. To shape your site so that it edits well, see [build a site that edits well](site-guidelines.md).

Check: this prints the object you wrote.

```sh
node -e "import('./cms.config.ts').then((m) => console.log(m.default))"
```

### Install your site's own packages

```sh
npm run site:install -- cms.config.ts "../my-site"
```

`"../my-site"` is the quoted path of the folder that holds your site's `package.json`, relative to this repository's root or absolute. Keep that checkout on the same commit as the branch the CMS clones.

The command installs the packages of your site from its own `package-lock.json`, development packages too, into `.cms/<site>/node_modules`. The build and the preview then use the versions your site's own build uses, its Astro included, which must be in `>=7.3.1 <8.0.0`. Nothing is written in your site's folder, and your site needs no package of the CMS: the CMS brings the Node adapter itself, and the renderer of Markdown drafts when your site has none.

- **Run it again when your site's packages change.** Stop the CMS first: it can hold the old packages open. When a build fails and the lockfile of the commit is not the one that was installed, the status bar says `Build failed: The site's packages have changed since they were installed.` and names the command. The old preview keeps serving. At its next start, the CMS builds the preview again on the packages you installed.
- **A failed install changes nothing.** The new packages are installed beside the old ones and take their place only when the install worked.
- **Install scripts are off.** Add `--allow-scripts` for a site with a package that needs its own. The site's own install scripts (`preinstall`, `install` and `postinstall` in its `package.json`) are never run, and the command names them.
- **No `package-lock.json`** (pnpm, yarn or no lockfile): the packages are installed from the ranges in `package.json`, with a warning that their versions can differ from those of your site's own build.
- **It reads your site's `.npmrc`,** and hides its tokens and passwords in what it prints.
- **It refuses packages from another folder:** a package named as `file:`, `link:` or `workspace:`, and `workspaces` in a `package.json` without an npm lockfile. It also refuses a site whose only lockfile, of any kind, is in a folder above it. The message says which.
- **`npm run site:install -- <site folder> --to <folder>`** installs into `<folder>/node_modules` and reads no config. The folder must be above the site's clone and its bundles.

Without this command, a site takes its packages from this repository, as before. `npm run site:deps -- <site folder>` still adds the ones this repository lacks, and goes away in the next version. To move such a site to its own packages, stop the CMS, run `site:install`, and start it again. It builds the preview on them once, and the old preview serves until then.

After you move this repository's folder, run `npm ci` in it. The next start builds the preview again, and until then there is no preview.

Check: the last line says `Installed the site's packages in`, and the command exits with 0.

## 5. Check git sign-in

The CMS runs git without prompts: no password and no passphrase question. The sign-in must already work in your terminal.

```sh
ssh -T git@github.com
git ls-remote git@github.com:OWNER/REPO.git
```

`ssh -T` prints a line that starts with `Hi <your account>! You've successfully authenticated`, then says that GitHub does not provide shell access. That is the expected answer: GitHub offers no shell over that connection. `git ls-remote` takes the exact `remote` written in `cms.config.ts`, and prints the refs of your site's repository.

- **An `https://` remote:** skip `ssh -T` and run `git ls-remote` with that URL, for example `git ls-remote https://github.com/OWNER/REPO.git`. It must print the refs without asking for a password.
- **A failed sign-in:** load the SSH key in the agent with no passphrase prompt, or fix the credential helper, then run the checks again. The CMS reports a failed sign-in as `Git could not sign in to <remote>. Check the machine's git credential helper or SSH key.`
- **The account must be able to push** to `branch`.

Check: `git ls-remote` prints the refs and exits with 0.

## 6. Start the CMS

```sh
npm run doctor
npm start
```

`npm run doctor` checks this machine and the config: Node, git, the main checkout's packages, the two `*.localhost` names, the two ports, the config's place, the remote, your site's packages, and the collection names in the site config (`body`, `fixedCollections`) against the last build, and the collections that get the Show on the site switch with no page of their own, and the settings file (`anangke.json`) as the last build read it. When a [deployment variable](configuration.md#deployment-variables-hosted-mode) is set, it also prints which ones are set and what is wrong with them. In hosted mode it checks `PORT` and 4401 in place of the config's names and ports, reads the state under `DATA_DIR`, warns that there is no sign-in yet, and warns when `DATA_DIR` holds the clone of another site name. A `WARN package versions` line names those of `vite`, `shiki`, `zod` and `unstorage` that the preview would load at another version than the site's Astro; there is none when the site has its own packages. Each check line starts with `ok`, `WARN`, `FAIL` or `skip`, and a `FAIL` line says how to fix it. The last line counts the results:

```text
ok   node
ok   git
ok   main packages
ok   cms.localhost
ok   preview.localhost
ok   port 4400 (cms)
ok   port 4401 (preview)
ok   config in workspace
ok   remote
skip site packages: no clone yet: it is made on the first start
skip body hints: no bundle yet: it is made on the first build
skip fixed collections: no bundle yet: it is made on the first build
skip hidden switch: no bundle yet: it is made on the first build
skip site settings: no bundle yet: it is made on the first build
9 ok, 0 warn, 0 fail, 5 skip
```

A `WARN` does not stop the start. On Windows the two `*.localhost` names usually give one, and Chrome, Edge and Brave need nothing for them. The last five checks are skipped before the first start because there is no clone and no build yet.

`npm start` builds the editor, then starts the CMS. Its JSON lines include `"message":"cms started"` with the two origins. The CMS clones your site before it listens; the first build starts once it listens.

Open exactly this address in Chrome, Edge or Brave:

```text
http://cms.localhost:4400/
```

Do not open `localhost` or `127.0.0.1`: the editor frames only `origins.cms` and refuses saves from another origin, so it shows only a message with a link to the address to open instead of the preview. To show another page, follow the site's links in the preview.

Check: the editor opens, the status bar shows `Building the site` while the build runs and then only the sync, `Synced 17:40`, and the preview shows your site's page. Then stop the CMS with Ctrl+C, run `npm run doctor` again to check the clone's packages, and start the CMS again. The port checks pass only while the CMS is stopped.

## What you should see

- The status bar shows `Building the site` while a build runs, and `Build failed: …` after a failed build until the next build succeeds. With no build running it shows only the sync, `Synced 17:40`; its tooltip has the full time with seconds. `Builds are off` shows after the sync while the site has turned builds off.
- The tab of the panel named after the previewed page (for example **Home**) lists the documents that the page reads. Every unsaved draft, of any page, is in the **Unsaved changes** drawer at the bottom of the panel.
- The start clones your site before the server listens. The first build compiles a temporary worktree of that clone once; it can take a few minutes. Later builds are faster.
- A save is a commit on the clone's `cms/work` branch. Nothing reaches your site until you press Publish.
- If the first load answers 401, reload the page. This is a known issue.

## Settings to add once it runs

Both go in the preview site config from step 3. The preview reads that file when it is built, and a restart alone does not build again. After a change, stop the CMS, delete `.cms/<site>/bundles/` and `.cms/<site>/state.json`, then start it again. Your saved changes are kept: they are in `.cms/<site>/repo/`.

### Protect the documents your build needs

If a collection holds a fixed set of files, such as the `pages` and `settings` of a site whose build breaks when one is missing or stray, list it: `fixedCollections: ['pages', 'settings']`. Editors still edit those documents. The editor offers no way to create or delete one, and the server refuses it (`fixed-collection`, 422) in a save that tries, in a save that gives a document another id through its `slug`, and in a save that changes the discriminator of a collection whose schema is a discriminated union at its root (a page's `template`).

For a collection the editor should show but never change, list it in `readOnlyCollections` instead: the editor marks its documents **Read-only**, and the server refuses a save that changes or deletes one of them, or creates one. A collection in both lists is read-only. A folder of data files is listed the same way, such as `'data:src/config'`; the list covers the files directly in it, not those of its subfolders.

A name that is no collection is dropped with a warning: `fixedCollections lists "<name>", which is not a collection of the build`. `npm run doctor` fails on such a name, and warns about a name that `readOnlyCollections` lists too (read-only already covers it) and about a fixed collection with no documents.

### Say which pages show their Markdown body

The form of a Markdown or MDX document offers a body field. If a collection's page never shows that text (the sample site's homepage), say so in the config: `body: { homepage: 'hidden' }`. The value is `'shown'` or `'hidden'`, keyed by collection name.

The body field is labelled **Content** (**Contenido** in Spanish). To label it yourself, add a hint for `<collection>.body`, such as `uiHints: { 'blog.body': { label: 'Article' } }`; only the `label` of that hint counts, and the `uiHints` of [`anangke.json`](#settings-the-site-keeps-itself-anangkejson) take it too. When the schema has a field `body` of its own, the hint is for that field.

- Without `body`, a body with text shows its text area and an empty body shows an "Add body text" button.
- With `'shown'`, the text area is always there.
- With `'hidden'`, an empty body has no field, and a body with text stays editable, collapsed under "This page does not show this text".

The editor never drops the text: a save writes the body back byte for byte. A name that is no collection is dropped with a warning: `body hint "<name>" matches no collection, so it is not applied`. `npm run doctor` also fails on such a name once a bundle exists.

### Mark the fields that hold a picture of `public/`

A text field that holds a path such as `/images/logo.png` shows as a plain text box. Give it the `public-image` widget, and the form shows the picture with **Choose image** and **Upload image**. `[]` marks the items of a list:

```ts
uiHints: {
  'pages.image': { widget: 'public-image' },
  'services.items[].images[]': { widget: 'public-image' },
},
```

The same hint goes in the `uiHints` of [`anangke.json`](#settings-the-site-keeps-itself-anangkejson). A field so marked that the schema requires must not be empty when it is in the document: a save refuses `""`. An optional one may hold `""`, and a save keeps it. An item of a list of such fields is refused empty too, since it has no key. A hint names a field of a collection only, not of a data file. An `image()` field of the schema needs no hint.

### Say how a document is hidden

A document of a collection with a top-level boolean `draft` field gets a switch in the editor's heading, **Show this page on the site** when the document has a page of its own and **Show on the site** when it has none: on writes `draft: false`, off writes `draft: true`. The CMS does not hide anything itself. **Make the collection's pages leave out a document with `draft: true`** (in `getStaticPaths` and in every list), or turn the convention off for that collection. `visibility` in the preview site config says which, keyed by collection name:

```ts
visibility: {
  team: 'none', // the pages ignore `draft`: no switch, and the field stays in the form
  legal: 'always', // always shown: the switch is on and cannot be turned off
  events: { field: 'live', hiddenWhen: false }, // another field, and the value of it that hides
},
```

- A collection in `fixedCollections` that has the `draft` field is always shown, unless it has a `visibility` entry.
- Only a top-level field of a collection's documents counts: never a field of a block or a list item, or a shared data file, and not a `draft` that `uiHints` hides from the form, unless `visibility` names it.
- A name that is no collection, or a field that is not a top-level boolean, is a warning in the build log, and the entry is not applied.
- `npm run doctor` warns about a collection that gets the switch by the convention, is not fixed, and has no `permalink`, so nothing shows that its pages honor the field.

To let an editor see the page of a hidden document while preparing it, list it in `getStaticPaths` in the preview only: `getCollection('blog', ({ data }) => import.meta.env.CMS_PREVIEW || !data.draft)`. Keep `!data.draft` alone in every list, so the preview shows the lists as the live site will. The live build does not set `CMS_PREVIEW`, so it makes no page for the document. The page then stays in the preview when the switch is turned off; the note under the switch says that visitors won't see it. The editor marks such a page in the preview with a **Hidden page** tag after its name in the address above the preview (see [CMS editor](cms-editor.md#how-a-change-travels)), so it is not taken for a page that does not exist.

## Settings the site keeps itself: `anangke.json`

A site can carry some of its settings in its own repository, in `anangke.json` beside its `package.json` (the folder `siteDir` names). The file is optional. It is JSON data: the CMS parses it and never runs it, never writes it, and does not list it with the content. The preview build reads it, so its settings belong to the built commit: a change takes effect with the next build, which a change from the remote starts by itself.

```json
{
  "$schema": "https://raw.githubusercontent.com/alezias/AnangkeCMS/main/docs/anangke.schema.json",
  "version": 1,
  "collections": {
    "pages": { "fixed": true, "body": "hidden" },
    "post": { "label": "Articles", "permalink": "/blog/{id}" }
  },
  "documents": {
    "pages/about": { "label": "About us" },
    "data:src/data/build.json": { "hidden": true }
  },
  "reload": ["/landing"]
}
```

`$schema` gives your code editor completion and checks ([anangke.schema.json](anangke.schema.json)).

| Key | Value |
| --- | --- |
| `version` | Required. `1`. |
| `collections.<name>.label` | A name, or `{ one, many, new }`. The editor uses the name, or `many`; `one` names one item in the bubble of a click on it. |
| `collections.<name>.permalink` | As `collections.permalink` of [`cms.config.ts`](configuration.md), or `false` for a collection whose documents have no page. |
| `collections.<name>.readOnly`, `.fixed` | `true` adds the collection to `readOnlyCollections` or `fixedCollections`. `false` does not take it out of the site config's list. |
| `collections.<name>.body`, `.visibility` | As `body` and `visibility` of the preview site config. |
| `collections.<name>.newEntryFormat` | `json`, `md`, `mdx` or `yaml`. |
| `collections.<name>.hidden` | `true` keeps the collection, or a folder of data files, out of the editor: see [hidden files](#hidden-files). |
| `documents.<key>.label` | The document's name, for the key `<collection>/<id>` or a `data:` key. It wins over the document's own texts: see [document names](#document-names). |
| `documents.<key>.hidden` | `true` keeps this one document out of the editor: see [hidden files](#hidden-files). |
| `decimalSign` | `"."` or `","`: the sign your pages write decimals with. The editor receives it and does not use it yet. |
| `collections.<name>.shared` | `true` or `false`. `true` says the whole site uses the collection's documents: the editor lists them under **Shared across the site**. |
| `pages` | An address, without the site's `base`, to the key of the document it shows, such as `{ "/about": "pages/about" }`, or to `{ "document": "pages/about", "label": "About" }`, with either part alone allowed (a page with no document of its own can still have a name; the editor receives the name and does not show it yet). An older CMS stops the build at the object form, so write it only after your CMS knows it. It wins over what the preview finds in the page's own render. Two addresses may name one document. The editor does not list that document as shared by its collection: it shows under **Shared across the site** only where the header, navigation or footer shows it. |
| `reload` | URL paths of pages that reload after an edit, without the site's `base`. |
| `buildTimeFields` | Document key to a list of field paths that build code reads, as in the preview site config. The file can add fields, but never narrow a data file that the build already reads. A data file it adds must be JSON or YAML under `src/`. |
| `uiHints` | `<collection>.<path>` to `{ label, widget, hidden }`. |
| `extraLanguages` | Code languages to load besides those of the site. |
| `placeholders.<name>` | `{ "from": "<collection>/<document>#<field>", "label": "..." }`: a code `{<name>}` that a help text of your schema may name (letters, digits, `_` and `-`). `from` is the document and the field, with dots for nested keys, whose value the code shows. `label` is optional; the name the buttons that insert the code will show, not used yet. See [codes in help texts](#codes-in-help-texts). |

A folder of data files (`data:src/config`, or `data:` for data files at the site root) can be named under `collections` too. **Only `readOnly` and `hidden` work there**; any other key of such an entry is a warning. To protect data files, use `readOnly`.

### Document names

A document is named by its label in `documents`. Without one, by its `title`, else its `name`, else its first text, counting only texts that a person writes: never a field of fixed values (`const`, `enum`), a `reference()`, an image or a date. With none of these, it is named by its id. A data file is named by its file name unless it has a label. A label is shown as written. A name taken from the document's own text leaves out paired Markdown emphasis (`*a*`, `**a**`, `_a_`, `__a__`) where the marks stand at the edge of words, so `snake_case` and `5 * 3 * 2` stay (a text over 500 characters is left as it is); the field, the file and the key keep the marks. The search finds a document by the name shown and by its own text, with or without the marks, so a labelled document is still found by its title.

In a collection whose documents are a fixed set (`fixed`), and in a folder of data files, the documents that `documents` names come first within their folder, in the order the file gives them, then the rest by key. A collection that grows keeps the key order.

### Hidden files

`hidden: true` is for a file the site's editors cannot do anything with, such as settings only the build reads. It makes the file read-only too: a save that creates, changes or deletes it is refused. The file stays in the build and in the preview, a document it names stays in use (a delete is refused), and the [site report](#the-site-report-npm-run-sitereport) says how many files are hidden. For now the editor's lists still show it, read-only. Hiding is for calm, not secrecy: the editor's server still reads the file.

Where the preview site config or `cms.config.ts` has the same setting, **that one wins**, and `npm run doctor` says so. The lists (`readOnly`, `fixed`, `reload`, `extraLanguages`) are added together.

**What fails the build** (the message names the key, and the editor stays on the last good bundle):

- the file is not valid JSON, or cannot be read;
- `version` is missing;
- a known key has a wrong value;
- a key of `cms.config.ts` other than `collections` (`site`, `remote`, `branch`, `siteDir`, `previewSiteConfig`, `origins`, `publish`, `media`, `git`, `syncIntervalSeconds`). A site can never change where a publish goes or turn a check off.

**What only warns**, in the build log and in `npm run doctor`: an unknown key or a name that matches nothing in the site (with the nearest name), a `version` newer than this CMS knows (the keys it knows still work), and a setting that is also set elsewhere.

## Marks for what a click cannot find: `data-cms`

A click in the preview opens the field behind what was clicked. It cannot do that for a text the site makes from a value (a formatted price or date), an icon, or a text that a script draws. Name the field on the element, or on one around it:

| `data-cms` | A click opens |
| --- | --- |
| `products/creatine#price` | this field |
| `products/creatine#variants[id=90].price` | the field of the list item with that `id`, for a list that skips blank items. `variants[2]` also works: the third item |
| `products/creatine#variants` | the list, at its heading row, for a text such as "from 18.00" that belongs to no single field |
| `products/creatine` | the document, at its top |
| `none` | nothing: the click says **Not edited here: the site fills it in.**, also in the empty space of the element. A field that the CMS finds inside the element still opens |

The part before `#` is the document's key: its collection and its id. For a Markdown document, `#body` is the body and any other name is a field of the frontmatter.

The innermost place wins. The mark of the nearest marked element comes before anything the CMS finds around that element, and gives way to what it finds inside it, so a card marked with its product still opens the product's title from a click on the title. On one element the mark comes before the text the element shows, unless that text is part of the list, block or document the mark names. Under a link that covers a card, that is the element beneath, not the link. A mark that names nothing real is ignored, and the report lists it. The page cannot tell such a mark from a real one, so a click inside it does not reach what is around the marked element: the CMS opens the field that the marked element itself shows, or looks for the clicked text. A script may write or change a mark: it is read at each click. A mark on a section also tells the editor which place was clicked when a page shows one item several times.

A preview build sets `import.meta.env.CMS_PREVIEW`. Write marks only when it is set, so your live pages do not show the names of your files:

```astro
<span data-cms={import.meta.env.CMS_PREVIEW ? `products/${id}#price` : undefined}>
  {formatPrice(price)}
</span>
```

## The site report: `npm run site:report`

The report says how well the editor fits your site, and what is missing. It reads a built bundle: by default the last one the CMS built from `cms.config.ts`, so start the CMS once before you run it.

```bash
npm run site:report                          # the last bundle of cms.config.ts
npm run site:report -- other.config.ts       # the last bundle of another config
npm run site:report -- --bundle <folder>     # a bundle folder
npm run site:report -- --draft "../my-site"  # also draft anangke.json
npm run site:report -- --strict              # fail on a name that matches nothing
```

It renders up to three pages of each route, and more where only a render can tell which document a page is about. It does this in a render worker of its own, at the lowest priority: it never makes an editor's render wait in line, but it uses the memory of one more render worker. The worker runs in the site's working copy, the folder the CMS runs its preview in, so a page that reads a file by a relative path finds it as the preview does. Without `--bundle` that is the working copy `cms.config.ts` names, which the CMS makes when it starts. With `--bundle` the workers use it when the config is there and the folder with it; otherwise they run in the folder the command is run from, and one line on stderr says so. It stops after 3 jobs in a row with no answer, and says what is then not known. The sampled pages are then rendered again to count their fields: twice as they are, and once with a marker in each value. A site that keeps its content in a module gets a new worker for each page with markers, so there the report takes some seconds more for each page.

Each collection gets a level:

| Level | When |
| --- | --- |
| tier 3, as it comes | no `anangke.json`, or no label for the collection in it, or a name in the file that matches nothing of it |
| tier 2, described | the file has a label for the collection, and names nothing of it that is missing |
| tier 1, built for it; its texts on the pages were not checked | tier 2, and every field has a title, and no text field looks like a link written without `reference()` |

The report does not check that every text on a page can be found or is marked, so click through your pages too. [The count of the fields](#the-fields-of-the-sampled-pages) says how many have a place. A field looks like a link when it is named as another collection is (`author` and `authors`). The report takes only the last bundle from `cms.config.ts`, not its collection settings, so a permalink set there can make the editor pair a fixed page with a different document than the report does.

It also lists:

- names in `anangke.json` that match nothing, among them a `documents` key or a `pages` entry that names a missing document;
- how many files `hidden` keeps out of the editor;
- which entries have a page of their own, and what is not known: a route that could not be listed, a page that did not render, and routes rendered on demand;
- pages that read no document and have none of their own, and fixed pages with no document of their own;
- the collections a sampled page reads whole, since the page's list does not show their entries;
- sets that look like lists: an object with three or more objects in it that share a text field. It is a note, never a failure;
- [`data-cms`](#marks-for-what-a-click-cannot-find-data-cms) marks on the sampled pages that name no document or no field. A mark that a script writes is not seen, and since the bundle holds no values, a list item is taken as there when its list is;
- guesses, for you to decide: among them the address form of entries that were found by a route parameter alone, which is never written to the file.

### The fields of the sampled pages

For each route, the report counts the fields of the documents its sampled pages read, by what the page answers for each. The answers are those of [the page map](preview-render-server.md#the-page-map), which the preview uses for its outlines, its tags and its clicks:

| Answer | The page |
| --- | --- |
| `own` | has an element that shows the field |
| `near` | has no element for it; the part it is in (an item, a group, the card of its document) stands for it |
| `unsure` | has one element that could show it or its part, and that element may be another field's, so nothing is marked |
| `page` | shows other fields of the document and has no place for this one |
| `none` | shows nothing of the document, as a list that reads a whole collection and shows some of it |

The five are not a score. A switch or an order number has no element of its own on any page, so `near` and `page` are never 0 on a real site, and a field that goes from `page` to `near`, or to an `own` that is wrong, is not a gain. Use the count to find the page to look at: a route with many fields in `page`, or any in `unsure`. A document that several pages read is counted on each.

The count reads the HTML without its styles and its scripts. A field that a style hides counts as `own`, and what a script writes, moves or removes is not seen. The report has no values to compare with, so when the markers put a list in another order, a text is taken as found where its marker stood, unless the words around it differ. `Not counted` names a page that does not answer with markers in its values, as one whose address the site makes from a shortened value, or a page that the count cannot read. A route whose pages read no document has no line.

The count reads the pages with a development package of the workspace. After an install without them (`npm ci --omit=dev`) the report has everything else, and one line says that the fields were not counted.

### `--draft` and `--strict`

**`--draft <folder>`** takes the folder of your site's `package.json` in your own checkout, never the CMS's clone. It writes `anangke.json` with a label for each collection, the permalinks that every entry of a collection shows (two entries or more), and a `pages` entry for each fixed page where the editor would pick a document as the page's own and the page asks for that document by name (an address whose entry has only a `label` is offered as `{ document, label }`). Change the labels, which are made from the folder names, to the words your editors use. Guesses are not written. When the file exists, it is not changed, and the report prints what the draft would add.

**`--strict`** ends with an error when a name in the file matches nothing, so your site's CI can run it after a build. An unknown key stays a warning.

## Labels and help text for your fields

The editor takes the words of a form from your schema, so an editor sees your names and your help, not the CMS's.

- **Label.** A field is labelled by the `ui.label` hint of the site config, else by the `title` of its schema (`z.string().meta({ title: "Greeting" })`), else by its key made readable: `greetingTemplate` is "Greeting template", `pageURL` is "Page URL", `meta_title` is "Meta title". A title belongs to the field it is written on, so two block types may both have a field `buttonLabel` with a different title, which a `ui` hint for a path cannot do.
- **Help text.** Write `description` in the schema (`.meta({ description: "..." })` or `.describe("...")`). It appears in full under the label, for a field, and under the heading of a group, a list or a block type, and for the type of a document whose collection is a union. Use it to say what a placeholder such as `{store}` means and that the editor must keep it. It is shown as written: the CMS does not translate or shorten it.
- **Shared schemas.** A `title` or `description` on a schema that several fields share (a Zod schema that Zod exports once under `$defs`) labels and describes every field that references it. A `title` or `description` written on the referencing field itself wins, for that field only.
- **Lists of blocks.** The note under a block is the description of the block type that row holds. The description of the list's item schema as a whole is not shown; put it on the list, or on each block type.
- Both come from Zod's JSON Schema export, so a schema that Zod cannot export has neither.

### Codes in help texts

A help text may name a code that the site's build fills in, such as `{threshold}`. Declare the code in `placeholders`, and the editor draws it as the code with its value beside it, in the help text of each field that names it:

```json
"placeholders": {
  "threshold": { "from": "settings/shipping#freeFrom", "label": "Free shipping from" }
}
```

- The value is the one of the document named by `from`, as it is saved: `30`, not `$30`. A text or a number is shown, cut at 40 characters; an empty text is no value. Any other value (true or false, a list, an object, nothing) leaves the code as it is written.
- Once you have opened that document in this editor, the value is the one its form shows, saved or not. A draft restored from an earlier visit counts once its document is opened. Otherwise the editor shows the saved value, read when the document with the help text opens.
- A code that the settings file does not declare, or a help text that names none, is shown as written. The text is text: a value is never read as HTML.
- The build checks the key. A key of the wrong shape stops the build, with its name. A `from` whose document is not in the build, or whose field the build can read and finds missing, is a warning in the build's log and in `npm run doctor`.

## Required fields and new blocks

A required field with a format (a `pattern`, or a rule written in code) can keep a new block out of the preview until the field is filled ([filling in a form](cms-editor.md#filling-in-a-form)). If the block can show without that field, make the field optional (`.optional()`) or give it a default (`.default(...)`): the preview then gets no sample for it.

## If the first build fails

- The status bar shows `Build failed: <first line>`. The console's `Build finished` line has `"ok":false` and the same `error`.
- The full output is in `.cms/<site>/logs/<bundleId>.log`, one file per build. The `Build finished` line names the bundle; or open the newest file in that folder.
- **A missing package:** the log names the import. If the site's `package.json` does not list it, add it there. Stop the CMS with Ctrl+C, run `npm run site:install -- cms.config.ts "../my-site"` again, then start the CMS again.
- **`documents.json not written: <cause>`:** a `buildTimeFields` entry names a file your site does not have. Remove the entry or fix its path.
- **`ui hint "<key>" matches no field`:** a warning, not a failure.
- **`body hint "<name>" matches no collection`:** a warning in the build log and a `FAIL` in `npm run doctor` once a bundle exists. Fix the name in `body`, or remove it.

## Where your content lives

Content stays in your site's repository, in the folder that each collection loads. For a glob loader that folder is the loader's `base`, for example `src/data/post`. The CMS clones `remote` and reads `branch`, so push your commits before the first start.

The editor writes into its clone under `.cms/<site>/repo/`, never into your working folder. A save is a commit on `cms/work` in that clone. Publish pushes them as one commit to your site's repository, so your content reaches the site through git.

The page's tab lists the documents that the previewed page reads. A document the page reads but does not show, such as a post that a listing page reads and leaves out, goes into a collapsed group under the list. To reach a post, follow the site's links in the preview to the page that lists it, for example the blog page.

## Scripts that run again after an edit: `cms:updated`

When the preview shows an edit, it patches the new markup into the live page, and the page's own scripts do not run again by themselves. A script that formats a price, for example, can listen for the `cms:updated` event on `document` and run again:

```js
document.addEventListener('cms:updated', formatPrices);
```

- The event is sent once for each patch that changed the page. It comes after the page has its new markup and the new scripts of the render, and before the preview's answer. It is not sent for an edit that leaves the page as it was, for a page the preview reloads, or for the page's first load.
- The listener must be safe to run again, because it runs on a page it has already changed. Read the value it formats from an attribute of the element, not from text the listener wrote itself.
- `astro:page-load` is not sent after a patch. A script that listens for it does not run after an edit; listen for `cms:updated` instead.
- A listener that throws does not stop the edit. The error goes to the browser's console, and the page still shows the new markup.

## Scripts that open what holds a field: `cms:reveal`

The element that shows a field can be closed away: in a drawer, a phone menu, a search panel or a tab. In **Edit**, the preview says on `document` which field is being edited, so a script of your own can open what holds it:

```js
document.addEventListener('cms:reveal', (event) => {
  const { document: key, path, element, waitUntil } = event.detail;
  const drawer = document.querySelector('#drawer');
  const mine = Boolean(
    (element && drawer.contains(element)) ||
      (key === 'site/drawer' && path.startsWith('empty.')),
  );
  drawer.classList.toggle('open', mine);
  if (mine) {
    waitUntil(Promise.all(drawer.getAnimations().map((one) => one.finished)));
  }
});
```

`event.detail` always says the whole state, so one listener that remembers nothing is enough:

| Name | What it holds |
| --- | --- |
| `document` | The key of the field's document. Absent when no field is being edited |
| `path` | The field's path as a [`data-cms`](#marks-for-what-a-click-cannot-find-data-cms) mark writes it after the `#`, with an index for a list item: `empty.title`, `links[2].name`, `body`. Empty for a document itself, and when no field is being edited |
| `element` | The element that shows the field, whether it can be seen now or not. Absent when the page has none |
| `waitUntil(promise)` | Call it when what you open takes time. The preview waits for the promise, 1 s at most, then looks at the page again, scrolls to the field and outlines it |

The event is sent:

- when the field or part that the form marks changes, also when it is in plain sight, so that you can close what you opened for the one before;
- again when the preview is asked to show the field: by a focus, by **Show in preview**, and at each width that the search for another screen size tries;
- again after an edit patched the page, after `cms:updated`, since a patch puts the closed state of the render back. **So your listener runs while the person types.** An animation that it starts right then on `element` or on a box around it is finished at once, so a drawer does not slide open at each key. One that starts later (in a frame, or after a promise), and one for a field with no element, plays again;
- with no `document` when no field is edited any more, and when **Browse** comes on.

In your listener:

- Open and close by the names (`document`, `path`) or by `element`, with `contains`.
- Make it safe to run again.
- **Do not move the focus**: no `focus()` and no `showModal()`, and tell a widget not to focus what it shows, as some sliders and tabs do with the slide or panel they switch to. The person is typing in the form. Chrome, Edge and Brave keep the focus there, but in Firefox and Safari a script of the page can still take it.

For a text that is on no page until something happens, such as an order just sent, see [a state that is not happening now](site-guidelines.md#a-state-that-is-not-happening-now).

A listener that throws, and a promise that fails, go to the browser's console and change nothing. After one promise that takes more than 1 s, the console says so once, and the preview does not wait for that field again while it stays marked.

## Limits today

- **Your site's Astro must be in `>=7.3.1 <8.0.0`.** The build stops when it is not, and the log names the site's version and the range.
- **A site cannot use packages from another folder of its repository** (a monorepo), or have its only lockfile in a folder above it: `site:install` refuses both. A site in a subfolder with its own lockfile and no such packages works.
- **Content collections must use `astro:content` with a glob or file loader.** Markdown and MDX documents both list.
- **The content config may import helpers that use `astro:content`**, such as shared schemas in `src/lib/`. A helper that the config imports, directly or through another file, must not also read content (`getCollection`, `getEntry`, `getEntries`, `render`): move the reading into a file of its own, import by name (not `import * as …`), and write `import type` for what is only a type. The build stops and names the file otherwise.
- **A template's `engines.node` must accept Node 26.**
- **An SVG drawn into the page as code** (`<Logo />`) has no address, so a click on it finds its block and not the field. One shown by `<img>` or `<Image>` opens its field. An SVG cannot be uploaded.
- **A client directive of the site's own** (such as `client:interaction`, added by an integration) is not supported: a page that uses one fails to render in the preview.
- **Component scripts do not run again on a swapped preview.** A component that hydrates keeps what it did on load. **Reload preview** forces a full reload. A script of your own can run again after an edit: see [`cms:updated`](#scripts-that-run-again-after-an-edit-cmsupdated).
- **A page that picks its texts by `Astro.currentLocale`** can show the wrong language in the preview while it has unsaved changes. Read the language from `Astro.url` or from the page's own data instead. See [the page's language and route](preview-render-server.md#one-preview-render-inside-the-server).
- **MDX bodies show the saved body in the preview** until publish; code fences in a language the site does not use render as plain text.
- **Chrome, Edge and Brave show the preview.** Safari does not. Firefox works in a manual check on Windows (version 162), but the automated tests do not cover it.
- **One user, no login.** The server listens on `127.0.0.1`; run it on a machine you trust.

## Worked example: AstroWind

AstroWind is an Astro template with a `post` collection loaded by a glob from `src/data/post`. The site sits at the root of its repository, so `siteDir` is not set.

1. Clone the repository you will edit (`OWNER/REPO`, an AstroWind checkout) into a folder next to this repository, for example `../astrowind`.
2. From the root of this repository, install the packages of the CMS: `npm ci`.

3. Create `preview-render-server/sites/astrowind.config.ts` with the file from step 3.
4. Create `cms.config.ts`:

   ```ts
   export default {
     site: 'astrowind',
     remote: 'git@github.com:OWNER/REPO.git',
     previewSiteConfig: 'preview-render-server/sites/astrowind.config.ts',
     origins: {
       cms: 'http://cms.localhost:4400',
       preview: 'http://preview.localhost:4401',
     },
     publish: { buildCheck: 'auto' },
   };
   ```

5. Install AstroWind's own packages, check the sign-in, then start the CMS:

   ```sh
   npm run site:install -- cms.config.ts "../astrowind"
   ssh -T git@github.com
   git ls-remote git@github.com:OWNER/REPO.git
   npm run doctor
   npm start
   ```

6. Open `http://cms.localhost:4400/`. In the preview, open the Blog menu, then Blog List.

The blog page lists the `post` collection, so the blog page's tab shows its documents from `src/data/post`. Choose a post, change its title, press Save, then press Publish. Publish pushes one commit to `main` of `OWNER/REPO`, unless you set `branch`.
