# Origin

This is the sample site of AnangkeCMS, a stand-in for a real customer site.
It is a copy of [themefisher/bigspring-light-astro](https://github.com/themefisher/bigspring-light-astro)
at commit `4b40e8e` (2026-06-27), MIT licensed (see `LICENSE`).

Changes from upstream: removed deploy config (Cloudflare, Netlify), the
Sitepins CMS config, Google Tag Manager, ESLint, Prettier and `@astrojs/check`;
other package managers’ files were dropped; Astro and its integrations were
moved to the versions of this workspace. CMS-specific configuration does not
live here but in `preview-render-server/sites/`.

## Images

Most pictures here are original artwork made for this project: every file in
`public/images/`, the blog covers `src/assets/blog/cover-1.jpg` and
`cover-2.jpg`, and the author picture `src/assets/authors/noor-haddad.png`.
Text in some of them is set in Inter (SIL Open Font License 1.1); no font file
is in the repository. Origins and licenses are listed in
[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

Eight pictures are kept as they were in earlier versions of this sample. Their
origin and license are not recorded, so there is no clear right to share them.
They are for demonstration only: do not reuse them. This warning stays until
these files are replaced:

- `src/assets/authors/`: `ana-torres.png`, `kofi-mensah.png`, `lena-fischer.png`, `marco-rossi.png`
- `src/assets/partners/`: `atlas.png`, `bright.png`, `loop.png`, `northwind.png`

## Running it

The sample runs inside the CMS. From the repository root, `npm run demo` starts
the editor on a local copy of this sample. See
[`docs/getting-started.md`](../docs/getting-started.md).

## License

Code: MIT, Copyright (c) 2016 - Present, Themefisher. See [`LICENSE`](LICENSE).
Upstream: <https://github.com/themefisher/bigspring-light-astro>.
