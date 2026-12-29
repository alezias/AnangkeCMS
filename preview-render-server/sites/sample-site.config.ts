import type { SiteConfig } from '../src/types.ts';

// The test-only fixtures (their pages and their collection) are in a build made with SAMPLE_SITE_FIXTURES=1 only. A name
// in readOnlyCollections or uiHints that is no part of the build is a warning, so the demo build lists neither.
const fixtures = process.env.SAMPLE_SITE_FIXTURES === '1';

// The richer sample site (bigspring template plus additions). No regions yet:
// page rendering replaces regions and comes with a content overlay.
export default {
  // Site folder, relative to this file.
  root: '../../sample-site',

  regions: {},

  // Fields that build code reads. The import scan already finds both
  // files; the list narrows config.json to the fields astro.config.mjs uses,
  // because the rest of it (nav_button, params, ...) is read by components.
  buildTimeFields: {
    'data:src/config/config.json': [
      'site.base_url',
      'site.base_path',
      'site.trailing_slash',
    ],
    'data:src/config/theme.json': ['*'],
  },

  // The test-only fixtures collection is not sample content,
  // so the editor must not list it.
  readOnlyCollections: fixtures ? ['fixtures'] : [],

  // UI hints for the CMS forms. `[]` marks array items; the landing hint applies to every block type with a title.
  uiHints: {
    'blog.description': { widget: 'textarea' },
    'blog.image': { widget: 'public-image' },
    // The image of the cta and workflow blocks. The same path is the banner block's image, which is a public path too.
    // If a block type ever uses Astro's image() under this key, the hint must become per-block.
    'landing.blocks[].image': { widget: 'public-image' },
    // The images of a services block are public paths too: each item of the `images` list. `[]` marks the list items.
    'landing.blocks[].items[].images[]': { widget: 'public-image' },
    // The other fields that hold a path of the public folder.
    'landing.blocks[].items[].icon': { widget: 'public-image' },
    'homepage.banner.image': { widget: 'public-image' },
    'homepage.feature.features[].icon': { widget: 'public-image' },
    'homepage.services[].images[]': { widget: 'public-image' },
    'homepage.workflow.image': { widget: 'public-image' },
    'homepage.call_to_action.image': { widget: 'public-image' },
    'pricing.call_to_action.image': { widget: 'public-image' },
    'pages.image': { widget: 'public-image' },
    'landing.blocks[].title': { label: 'Heading' },
    ...(fixtures
      ? { 'fixtures.entries[].image': { widget: 'public-image' } }
      : {}),
  },

  // These pages never show the Markdown body of their document: the form folds an existing body away and offers none to
  // add.
  body: {
    homepage: 'hidden',
    contact: 'hidden',
    faq: 'hidden',
    pricing: 'hidden',
  },

  // Pages the site builds from one file each: none can be added, removed or hidden.
  fixedCollections: ['faq', 'contact', 'pricing'],

  // Pages whose scripts build their DOM (the carousels of the landing page). The preview reloads them after an edit
  // instead of patching the page, so every script runs as on a normal load.
  reload: ['/landing/home-v2'],

  port: 4401,
} satisfies SiteConfig;
