# Getting started

Run the AnangkeCMS editor on the bundled sample site, on your own machine, with one command. A five-minute tour follows, then where to go for your own site and how to report a problem.

AnangkeCMS `v0.1.1` is an early release. It runs, and it has [known issues](#6-known-issues).

## 1. Prerequisites

- **Node 26** (see `.node-version`). Check with `node --version`.
- **git 2.29** or newer on your PATH. Check with `git --version`.
- **A Chromium-based browser**: Chrome, Edge or Brave. See [Browsers](#2-browsers).
- **Ports 4400 and 4401 free.** `npm run demo` checks them and says which one is in use.

Developed on Windows 11. The main checks run on Linux in CI; a macOS smoke run is weekly.

## 2. Browsers

Use Chrome, Edge or Brave. The preview is a page inside the editor, and the automated tests run it in Chromium only.

- **Safari:** the preview does not show. The editor says so and offers a reload.
- **Firefox:** it works in a manual check on Windows (version 162), but the automated tests do not cover it.

## 3. The one command

This gets the latest release, `v0.1.1`:

```sh
git clone --branch v0.1.1 https://github.com/alezias/AnangkeCMS.git
cd AnangkeCMS
npm ci
npm run demo
```

Git shows a note about a "detached HEAD". That is normal: the folder stays on the release. `git describe --tags` answers with its version.

For the newest work instead, leave out `--branch v0.1.1`. These pages describe `main`, which can be ahead of the release; the `docs` folder of your copy matches the version you have.

`npm run demo` does, in order:

1. Makes a local bare git repository from `sample-site` in `.dev/demo-remote.git`, when it is missing. If it is missing but `.cms/demo` still holds a clone, the demo stops and says to run `npm run demo:reset`.
2. Runs `doctor`, which checks Node, git, the two `*.localhost` names, the two ports and the config. A `FAIL` line says how to fix the problem; run the demo again after that. A `WARN` on the `*.localhost` names is fine: Chrome, Edge and Brave need nothing.
3. Writes `cms.demo.config.ts` for that repository, under the site name `demo`. An existing one is kept.
4. Builds the editor into `cms-editor/dist/`.
5. Starts the CMS and waits for the editor to answer. Then it prints the editor's address:

```
Editor: http://cms.localhost:4400/  (press Ctrl+C to stop the CMS)
```

Open that address in a Chromium-based browser. Open it exactly as printed. On `127.0.0.1` or `localhost` the editor shows only a message with a link to the right address.

The CMS writes its log as JSON lines in the same terminal. The first start also clones the sample site and builds its preview, which can take a few minutes; the status bar shows the build while it runs. Press Ctrl+C to stop.

**A second run** reuses the remote, the config and the clone in `.cms/demo`, so it keeps what you saved and published, and reaches the editor faster. If the first run is still going, stop it first: its ports are in use.

**The demo never touches your own site.** It does not read or write `cms.config.ts`, the config of a site you connect; when one exists, the demo says so, and `npm start` opens that site. The demo starts only with its own remote in `.dev/`, and ignores the variables of a hosted install, such as `SITE_REPO`.

**To start the demo over**, stop it and run `npm run demo:reset`. It lists the demo's config, remote and state, and asks before it deletes them; `npm run demo:reset -- --yes` does not ask. Your own config and site are left alone. The reset does not clear the browser: unsaved changes are stored there, so they can come back in the new demo; discard them in the editor.

## 4. A five-minute tour

1. **Pick a page.** The preview on the right shows the sample site. Follow its links to the page you want, or stay on the homepage. On the left, the **By page** tab lists the documents that the page reads, under **This page**. Its top button is named after the page (**Home**, on the homepage). Choose **Homepage**.
2. **Edit a field.** The panel now shows the form of the document. Change the banner's title. The preview updates a moment after you stop typing, and a dot marks the field you changed. The **Show in preview** icon at the end of a field's label scrolls the page to it; the link above the form takes you back to the list.
3. **Save.** Press **Save**. The **Saved, not published** line above the buttons counts the documents you saved, and pressing it lists them. Your site's repository has not changed yet.
4. **Publish.** Press **Publish**. Your saved changes become one commit on the `main` branch of the demo's local remote. To see it, run `git -C .dev/demo-remote.git log --oneline`.
5. **Open a document from the tree.** The **All site content** tab lists every collection and document of the site. Opening a document with a page of its own, such as a blog post, also shows that page in the preview.
6. **Change the language.** **Language** in the status bar switches the editor between English and Spanish.
7. **If the preview does not change**, press **Reload preview**. If the frame stays empty and the editor says the preview did not answer, your browser is probably not Chromium-based.

## 5. Your own site (experimental)

**Connect only a site you trust.** The CMS runs the connected site's code, for its build and its preview, and it pushes to that site's repository. To report a security problem, see [SECURITY.md](../SECURITY.md).

The walk-through for your own site, from `npm ci` to the first page, is in [run the CMS on your own site](own-site.md). It covers the packages, the two config files, git sign-in and the first start. What a site must satisfy is in the [configuration reference](configuration.md).

## 6. Known issues

- **Safari:** the preview does not show. Use Chrome, Edge or Brave.
- **Firefox:** it works in a manual check on Windows (version 162), but the automated tests do not cover it.
- **First load:** if the editor answers 401 on the first load after a start, reload the page.
- **Widgets that keep state** may reset when the preview updates after an edit. **Reload preview** loads the page again.
- **Spanish** is a first pass, and text that comes from the server (save refusals, build errors, schema messages) stays in English.
- **Date-times** are shown in your local time zone.
- **Pages whose address comes from a content value**, such as tag and category pages: a click does not find the field used in the address (the tags, on a tag page). Where the site cuts the value or replaces it to make the address, or keeps its posts or tags in a variable of a module, the preview finds no field of that page.

More limits are in the [release notes](releases/v0.1.1.md#known-limitations), which link to the full list of each part.

If you hit something not on this list, report it (next section).

## 7. Report a problem

Press **?** at the right end of the status bar, then **Report a problem**. The browser downloads `anangkecms-diagnostics.json`. It holds the setup of this CMS (versions, operating system, the remote without its sign-in, the state of the build and the sync) and the first line of each error. When Astro's log names the page that broke, the file also holds its address beside the first line of that failed build, such as `/blog/page/2`, and nothing else. A remote of an unclear form is hidden. It is meant to hold no content and no secret, but an error's first line can still show some text, so read it before you share it.

Send the file to your site's developer first. When the CMS is at fault, [open an issue](https://github.com/alezias/AnangkeCMS/issues/new/choose) and choose **Problem report**. The form asks for what happened, the operating system and the browser, and the diagnostics file. The file is optional: if the editor does not start, the form says what to write instead.

**Issues in this repository are public.** Read the downloaded file before you attach it, and remove anything you do not want to share. The file can hold the address of a page, so check that too.

## 8. License

- The project is licensed under the **Apache License 2.0** ([`LICENSE`](../LICENSE)).
- The sample site in `sample-site/` keeps its own **MIT** license ([`sample-site/LICENSE`](../sample-site/LICENSE)).
