# Third-party notices

This file lists the material in the repository that comes from elsewhere, and
the origin and license of the pictures in the sample site.

## Theme code and text

| Files | Origin | License |
| --- | --- | --- |
| `sample-site/` (code and text) | [themefisher/bigspring-light-astro](https://github.com/themefisher/bigspring-light-astro), with changes | MIT, see [`sample-site/LICENSE`](sample-site/LICENSE) |
| Text copied from that theme into `cms-server/test/fixtures/` (`bundle`, `bundle-src`, `data-config`, `json`, `markdown`) | The same theme | MIT, see [`sample-site/LICENSE`](sample-site/LICENSE) |
| Rendered pages in `preview-render-server/test/fixtures/judged-pages/stratus/` | [CloudCannon/stratus-astro-documentation-template](https://github.com/CloudCannon/stratus-astro-documentation-template), cut down | MIT, see [`stratus/LICENSE`](preview-render-server/test/fixtures/judged-pages/stratus/LICENSE) |
| Rendered pages in `preview-render-server/test/fixtures/judged-pages/astroplate/` | [zeon-studio/astroplate](https://github.com/zeon-studio/astroplate), cut down | MIT, see [`astroplate/LICENSE`](preview-render-server/test/fixtures/judged-pages/astroplate/LICENSE) |
| Rendered pages in `preview-render-server/test/fixtures/judged-pages/astro-paper/` | [satnaing/astro-paper](https://github.com/satnaing/astro-paper), cut down | MIT, see [`astro-paper/LICENSE`](preview-render-server/test/fixtures/judged-pages/astro-paper/LICENSE) |
| Rendered pages in `preview-render-server/test/fixtures/judged-pages/pinwheel/` | [themefisher/pinwheel-astro](https://github.com/themefisher/pinwheel-astro), cut down | MIT, see [`pinwheel/LICENSE`](preview-render-server/test/fixtures/judged-pages/pinwheel/LICENSE) |

## Fonts

| Files | Origin | License |
| --- | --- | --- |
| `cms-server/test/fixtures/fonts/*.woff2` | DejaVu Sans | DejaVu license, see [`LICENSE-DejaVu.txt`](cms-server/test/fixtures/fonts/LICENSE-DejaVu.txt) |

## Logos

| Files | Origin | License |
| --- | --- | --- |
| `cms-server/src/http/google-g.png` | Google's "G" logo, [the file Google publishes](https://developers.google.com/static/identity/images/g-logo.png), unchanged | A trademark of Google LLC. It is not under the license of this repository. It is used only on the button that signs in with Google, under the [Sign in with Google Branding Guidelines](https://developers.google.com/identity/branding-guidelines) |

## Sample site pictures made for this project

| Files | Origin | License |
| --- | --- | --- |
| `sample-site/public/images/*` (all 25 files: logo, favicon, OG image, banners, blog and service pictures, icons) | Made for this project, original artwork | Apache License 2.0, as the repository (see `LICENSE`) |
| `sample-site/src/assets/blog/cover-1.jpg`, `sample-site/src/assets/blog/cover-2.jpg`, `sample-site/src/assets/authors/noor-haddad.png` | Made for this project, original artwork | Apache License 2.0, as the repository (see `LICENSE`) |
| `sample-site/src/assets/authors/ana-torres.png`, `kofi-mensah.png`, `lena-fischer.png`, `marco-rossi.png` (initials) and `sample-site/src/assets/partners/*` (plain shapes) | Made for this project as placeholders | Apache License 2.0, as the repository (see `LICENSE`) |
| Text set in the logo, banners and similar pictures | Inter typeface, rendered into the pictures only; no font file is in the repository | SIL Open Font License 1.1 |

Earlier versions of the sample's pictures in `sample-site/public/images/` came
with the copy of the upstream theme (commit `01f3fb1f`, 2026-10-26). They were
replaced, but they remain in the git history of this repository.
