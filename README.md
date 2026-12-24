# AnangkeCMS

A visual editor for Astro sites that keep their content in files. Edit a document in a form, watch the page change in a live preview, then publish your changes as one git commit to your site's repository.

> **Pre-release.** The latest release is `v0.1.0-alpha.1`. The `main` branch is ahead of it and is on its way to `v0.1.0`, the first MVP. It runs, and it has [known limits](#known-limits).

![The AnangkeCMS editor: the form of the homepage on the left, with an edited title, and the page showing that title on the right](.github/assets/editor.png)

## Why

Content for a static Astro site lives in Markdown, MDX, JSON or YAML files in git. Editing those by hand is fine for a developer and hard for everyone else. AnangkeCMS gives editors a form built from your site's own schema, shows the real page as they type, and leaves the result as a normal commit. There is no database, no hosted service and no change to how your site builds.

- **Your files stay the source of truth.** The CMS works on its own clone of your site and never touches your working folder.
- **A real preview.** The page is rendered by your site's own code, in a separate process, beside the form.
- **One commit per publish.** Save checks your changes against the schema and keeps them on your machine. Publish pushes everything you saved as a single commit.
- **Runs on your machine.** Single user, local, no account.

## Quick start

You need **Node 26**, **git 2.29** or newer, a Chromium-based browser (Chrome, Edge or Brave) and ports 4400 and 4401 free.

```sh
git clone https://github.com/alezias/AnangkeCMS.git
cd AnangkeCMS
npm ci
npm run demo
```

`npm run demo` checks your machine, makes a local git remote from the bundled sample site, builds the editor and prints its address. Open it exactly as printed (`http://cms.localhost:4400/`). The first start also builds the preview of the sample site, which can take a few minutes.

Then make a first edit:

1. On the **Home** tab, under **This page**, choose **Homepage**. The list holds everything the previewed page shows.
2. Change the banner's title and watch the page follow.
3. Press **Save**, then **Publish**. The demo publishes to the local git remote, so nothing leaves your machine.

The full tour, browser notes and known issues are in [getting started](docs/getting-started.md).

## Use it on your own site (experimental)

You can run the CMS on a site you already build with Astro. Not every site works yet. Follow [run the CMS on your own site](docs/own-site.md) step by step; the [configuration reference](docs/configuration.md) lists every config field and what a site must satisfy.

## Known limits

- Use Chrome, Edge or Brave. Firefox works in a manual check on Windows (version 162), but the automated tests do not cover it. Safari shows no preview.
- One user, on one machine: there is no login.
- The preview updates a moment after you stop typing, and widgets that keep state may reset. **Reload preview** loads the page again.
- The editor is in English and Spanish; text that comes from the server (build errors, schema messages) stays in English.
- Developed on Windows 11. Linux is covered by CI; macOS has a weekly smoke run.

The full list is in the [notes for v0.1.0](docs/releases/v0.1.0.md#known-limitations).

## How it is built

Git is the storage: there is no database. The CMS works on its own clone of your site, and your repository stays the source of truth.

![How the parts fit together. In your browser: the editor and the live preview. On your machine: the CMS server, its own git clone of your site, and the preview render server. Outside the CMS: your site's git repository, developers who push to it, and your public site](.github/assets/how-it-fits.svg)

1. **Type.** The editor sends your unsaved changes to the previewed page.
2. **Preview.** The render server renders that page again, with your changes laid over the files, and the page updates in place.
3. **Save.** The CMS server checks the changes against your site's schema.
4. **Commit.** It writes them to the files in its clone, as a local commit.
5. **Publish.** Everything you saved goes to your repository as one commit, on top of what developers pushed.
6. **Go live.** Your host rebuilds the site, as it does for any other commit.

**Memory footprint.** From about 150 MB to about 1.7 GB for one site, depending on what it is doing:

| State | Memory, about |
| --- | --- |
| Dormant: no one editing | 150 MB |
| Editing | 0.4 to 0.6 GB |
| Peak: editing a site that keeps state between renders, during a preview build | 1.7 GB |

These are estimates from Windows, December 2026, and a large site can need more. The peak adds up parts that were measured separately. Linux figures will follow. Details: [footprint](docs/how-it-works.md#footprint).

An npm workspace of small packages. The editor is Preact; the servers are Node and Hono; the site preview is rendered by Astro's container API.

| Package | What it is |
| --- | --- |
| [`cms-editor`](cms-editor) | The browser editor: the panel with its form and save bar, the preview |
| [`cms-server`](cms-server) | Saves, git sync, publish, build check, the HTTP API |
| [`cms-contract`](cms-contract) | The API's request and answer shapes, shared by the editor and the server |
| [`preview-render-server`](preview-render-server) | Renders a page in memory with unsaved edits laid over it |
| [`preview-contract`](preview-contract), [`preview-protocol`](preview-protocol) | The wire formats between editor, server and renderer |
| [`sample-site`](sample-site) | The Astro site the demo edits |

How it works and why: [how it works](docs/how-it-works.md) and [decisions](docs/decisions.md). Reference: [editor](docs/cms-editor.md), [CMS server](docs/cms-server.md), [preview render server](docs/preview-render-server.md). Working on the code: [development](docs/development.md). All pages: [docs](docs/README.md).

## Contributing

Bug reports are welcome. In the editor, press **?** at the right end of the status bar, then **Report a problem**, and [open an issue](https://github.com/alezias/AnangkeCMS/issues/new/choose). Read the downloaded file first: issues here are public. Ideas, questions and small fixes are in [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE), copyright 2026 Alezias LLC. The sample site in `sample-site/` is a third-party theme and keeps its own MIT license ([`sample-site/LICENSE`](sample-site/LICENSE)). The browser tests load the DejaVu Sans font (free Bitstream Vera and public-domain license, [`cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt`](cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt)); it is a test fixture and is not part of any shipped package.
