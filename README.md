# AnangkeCMS

A git-based visual editor for Astro sites that keep their content in files. Edit a document in a form, watch the page change in a live preview, then publish your changes as one git commit to your site's repository.

It is built around four goals:

- **Easy, visual editing.** Click what you want to change on the page, and see it change as you type.
- **An editor in your language.** English and Spanish today. Another language is mostly one file to translate.
- **Astro's own strengths.** Your content schemas make the forms, your components draw the preview, and the CMS adds nothing to your published site.
- **Somewhat lightweight.** No database, and an editor of less than 175 KB compressed.

> **Early release.** The latest release is `v0.1.1`. It runs, and it has [known limits](#known-limits). The `main` branch can be ahead of it.

![The AnangkeCMS editor: the form of the homepage on the left, with an edited title, and the page showing that title on the right](.github/assets/editor.png)

## Why

Content for a static Astro site lives in Markdown, MDX, JSON or YAML files in git. Editing those by hand is fine for a developer and hard for everyone else. AnangkeCMS gives editors a form built from your site's own schema, shows the real page as they type, and leaves the result as a normal commit. There is no database, no hosted service and no change to how your site builds.

- **Your files stay the source of truth.** The CMS works on its own clone of your site and never touches your working folder.
- **A real preview.** The page is rendered by your site's own code, in a separate process, beside the form.
- **One commit per publish.** Save checks your changes against the schema and keeps them on your machine. Publish pushes everything you saved as a single commit.
- **Runs on your machine.** Single user, local, no account.

## Quick start

You need **Node 26**, **git 2.29** or newer, a Chromium-based browser (Chrome, Edge or Brave) and ports 4400 and 4401 free.

This gets the latest release, `v0.1.1`:

```sh
git clone --branch v0.1.1 https://github.com/alezias/AnangkeCMS.git
cd AnangkeCMS
npm ci
npm run demo
```

For the newest work instead, leave out `--branch v0.1.1`. This README describes `main`, which can be ahead of the release.

`npm run demo` checks your machine, makes a local git remote from the bundled sample site, builds the editor and prints its address. Open it exactly as printed (`http://cms.localhost:4400/`). The first start also builds the preview of the sample site, which can take a few minutes.

Then make a first edit:

1. On the **By page** tab, under **This page**, choose **Homepage**. The list holds everything the previewed page shows.
2. Change the banner's title and watch the page follow.
3. Press **Save**, then **Publish**. The demo publishes to the local git remote, so nothing leaves your machine.

The full tour, browser notes and known issues are in [getting started](docs/getting-started.md).

## Compatibility

What the automated tests and CI cover, and what they do not.

| Area | Tested | Not tested or not supported |
| --- | --- | --- |
| Astro | 7.3.1, the oldest supported version, and 7.4.14, the version the workspace uses; and, in a weekly run (not a required check), the newest release and a pre-release (accepted only for that run). Supported range: `>=7.3.1 <8.0.0`. | The other 7.x versions: not tested. Astro 8 and later, and pre-releases: not supported. |
| Node | 26 (`.node-version`) | Other versions: not tested. Below 26: not supported. |
| Browsers | Chromium in the CI browser suite (Playwright's build, on Ubuntu 24.04). Chrome, Edge and Brave are Chromium-based. | Firefox: not in the automated tests; a manual check on Windows (version 162) worked. Safari: no preview. |
| Operating systems | **Linux:** CI runs the checks and unit tests on `ubuntu-latest`, and the end-to-end and browser suites on Ubuntu 24.04, on every push to `main` and every pull request. **macOS:** a weekly CI run of the unit tests and one start test (not a required check). **Windows 11:** the developer's machine, and a weekly CI run of the unit tests and the memory budget (not a required check). | Other systems: not tested. The end-to-end and browser suites do not run on macOS or Windows. |
| Content formats | JSON; YAML (`.yaml`, `.yml`); Markdown (`.md`) and MDX (`.mdx`), with YAML frontmatter. Each is edited in the form and saved in its own format. | TOML and other formats: read-only, shown as built. Markdoc, and TOML or JSON frontmatter: not supported. YAML or TOML files that components import: not supported. |
| Other | — | Several users or a login. A site brings its own packages: `npm run site:install` installs them from the site's own lockfile, beside the CMS's. Not supported: a site that uses packages from another folder of its repository (a monorepo). Sites with middleware: not fully supported. The preview of unsaved changes does not run it, so a page can look wrong or fail. |

## Use it on your own site (experimental)

**Connect only a site you trust.** The CMS runs the connected site's code, for its build and its preview, and it pushes to that site's repository. To report a security problem, see [SECURITY.md](SECURITY.md).

You can run the CMS on a site you already build with Astro. Not every site works yet. Follow [run the CMS on your own site](docs/own-site.md) step by step; the [configuration reference](docs/configuration.md) lists every config field and what a site must satisfy. [Build a site that edits well](docs/site-guidelines.md) tells a developer, or their coding agent, how to shape a site for the editor.

## Known limits

- Use Chrome, Edge or Brave. Firefox works in a manual check on Windows (version 162), but the automated tests do not cover it. Safari shows no preview.
- One user, on one machine: there is no login.
- The preview updates a moment after you stop typing, and widgets that keep state may reset. **Reload preview** loads the page again.
- The editor is in English and Spanish; text that comes from the server (build errors, schema messages) stays in English.
- Developed on Windows 11. The [compatibility table](#compatibility) says what CI covers on each system.

More limits are in the [notes for v0.1.1](docs/releases/v0.1.1.md#known-limitations). What comes next, and how it covers them, is in the [roadmap](docs/roadmap.md).

## How it is built

Git is the storage: there is no database. The CMS works on its own clone of your site, and your repository stays the source of truth.

![How the parts fit together. In your browser: the editor and the live preview. On your machine: the CMS server, its own git clone of your site, and the preview render server. Outside the CMS: your site's git repository, developers who push to it, and your public site](.github/assets/how-it-fits.svg)

1. **Type.** The editor sends your unsaved changes to the previewed page.
2. **Preview.** The render server renders that page again, with your changes laid over the files, and the page updates in place.
3. **Save.** The CMS server checks the changes against your site's schema.
4. **Commit.** It writes them to the files in its clone, as a local commit.
5. **Publish.** Everything you saved goes to your repository as one commit, on top of what developers pushed.
6. **Go live.** Your host rebuilds the site, as it does for any other commit.

The packages of the workspace, and the memory the CMS uses, are on [packages and memory](docs/packages-and-memory.md).

How it works and why: [how it works](docs/how-it-works.md) and [decisions](docs/decisions.md). Reference: [editor](docs/cms-editor.md), [CMS server](docs/cms-server.md), [preview render server](docs/preview-render-server.md). Working on the code: [development](docs/development.md). All pages: [docs](docs/README.md).

## Contributing

Bug reports are welcome. In the editor, press **?** at the right end of the status bar, then **Report a problem**, and [open an issue](https://github.com/alezias/AnangkeCMS/issues/new/choose). Read the downloaded file first: issues here are public. Ideas, questions and small fixes are in [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE), copyright 2026 Alezias LLC. The sample site in `sample-site/` is a third-party theme and keeps its own MIT license ([`sample-site/LICENSE`](sample-site/LICENSE)). The browser tests load the DejaVu Sans font (free Bitstream Vera and public-domain license, [`cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt`](cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt)); it is a test fixture and is not part of any shipped package.
