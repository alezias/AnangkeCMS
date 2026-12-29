// The preview config of this site. Its image copies it to /app, beside cms.config.ts. The fields are in
// docs/preview-render-server.md of the CMS.
export default {
  // The CMS builds the clone it made and gives that folder to the build, so this is not read for it.
  root: '.',
  regions: {},
  // Fields that build code reads.
  buildTimeFields: {
    'data:src/config/config.json': [
      'site.base_url',
      'site.base_path',
      'site.trailing_slash',
    ],
    'data:src/config/theme.json': ['*'],
  },
  // Hints for the editor's forms. `[]` marks array items.
  uiHints: {
    'blog.description': { widget: 'textarea' },
    'blog.image': { widget: 'public-image' },
    'landing.blocks[].image': { widget: 'public-image' },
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
  },
  // These pages never show the Markdown body of their document.
  body: {
    homepage: 'hidden',
    contact: 'hidden',
    faq: 'hidden',
    pricing: 'hidden',
  },

  // Pages the site builds from one file each: none can be added, removed or hidden.
  fixedCollections: ['faq', 'contact', 'pricing'],
  // Pages whose scripts build their DOM: the preview reloads them after an edit.
  reload: ['/landing/home-v2'],
};
