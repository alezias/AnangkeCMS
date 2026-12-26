# Origin

This is the sample site of AnangkeCMS, a stand-in for a real customer site.
It is a copy of [themefisher/bigspring-light-astro](https://github.com/themefisher/bigspring-light-astro)
at commit `4b40e8e` (2026-06-27), MIT licensed (see `LICENSE`).

Changes from upstream: removed deploy config (Cloudflare, Netlify), the
Sitepins CMS config, Google Tag Manager, ESLint, Prettier and `@astrojs/check`;
other package managers’ files were dropped; Astro and its integrations were
moved to the versions of this workspace. The CMS configuration is in
`preview-render-server/sites/`; `anangke.json` and the field titles in
`src/content.config.ts` are the site's own part of it, as
[the site guidelines](../docs/site-guidelines.md) describe.

## Images

The pictures here are original artwork and plain placeholders made for this
project: `public/images/` and `src/assets/`. Text in some of them is set in
Inter (SIL Open Font License 1.1); no font file is in the repository. Origins
and licenses are listed in
[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

## Running it

The sample runs inside the CMS. From the repository root, `npm run demo` starts
the editor on a local copy of this sample. See
[`docs/getting-started.md`](../docs/getting-started.md).

## License

Code: MIT, Copyright (c) 2016 - Present, Themefisher. See [`LICENSE`](LICENSE).
Upstream: <https://github.com/themefisher/bigspring-light-astro>.
