# AnangkeCMS

A visual editor for Astro sites that keep their content in files. Edit a document in a form, watch the page change in a live preview, then publish your changes as one git commit to your site's repository.

> **MVP (`v0.1.0`).** It runs, and it has known limits. Read [Known limits](#known-limits) before you judge it.

![The AnangkeCMS editor: the list of documents on the left, the site preview on the right](.github/assets/editor.png)

## Why

Content for a static Astro site lives in Markdown, MDX, JSON or YAML files in git. Editing those by hand is fine for a developer and hard for everyone else. AnangkeCMS gives editors a form built from your site's own schema, shows the real page as they type, and leaves the result as a normal commit. No database, no hosted service, no change to how your site builds.

- **Your files stay the source of truth.** The CMS works on its own clone of your site and never touches your working folder.
- **A real preview.** The page is rendered by your site's own code, in a separate process, beside the form.
- **One commit per publish.** Save checks your changes against the schema; Publish pushes them as a single commit.
- **Runs on your machine.** Single user, local, no account.

## Quick start

You need **Node 26**, **git**, a Chromium-based browser (Chrome, Edge or Brave) and ports 4400 and 4401 free.

```sh
git clone https://github.com/alezias/AnangkeCMS.git
cd AnangkeCMS
npm ci
npm run demo
```

`npm run demo` checks your machine, makes a local git remote from the bundled sample site, builds the editor and prints its address. Open it exactly as printed (`http://cms.localhost:4400/`). The first start builds the sample site's preview, which can take a few minutes.

Then pick a page, edit a field, press **Save**, press **Publish**. The full tour, browser notes and troubleshooting are in the [quick start](docs/getting-started.md).

## Use it on your own site (experimental)

Run the CMS against a site you already build with Astro. The walk-through, from `npm ci` to the first page, is in [run the CMS on your own site](docs/own-site.md). The config fields and what a site must satisfy are in the [configuration reference](docs/configuration.md).

## Known limits

- Chrome, Edge and Brave only. Safari shows no preview; Firefox is untested.
- The preview updates about a moment after you stop typing; **Reload preview** forces it. Widgets that keep state may reset.
- The editor is in English and Spanish; text that comes from the server (build errors, schema messages) stays in English. See the [release notes](docs/releases/v0.1.0.md#known-limitations) for the full list.
- Developed on Windows 11. Linux is covered by CI; macOS has a weekly smoke run.

## How it is built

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

Bug reports are welcome. In the editor, press **Report a problem** in the status bar, then [open an issue](https://github.com/alezias/AnangkeCMS/issues/new/choose). Read the downloaded file first: issues here are public. Ideas, questions and small fixes are in [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE), copyright 2026 Alezias LLC. The sample site in `sample-site/` is a third-party theme and keeps its own MIT license ([`sample-site/LICENSE`](sample-site/LICENSE)). The browser tests load the DejaVu Sans font (free Bitstream Vera and public-domain license, [`cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt`](cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt)); it is a test fixture and is not part of any shipped package.
