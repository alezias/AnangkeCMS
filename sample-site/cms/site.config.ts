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
    'landing.blocks[].title': { label: 'Heading' },
  },
  // The homepage's page never shows the Markdown body of its document.
  body: { homepage: 'hidden' },

  // Pages the site builds from one file each: none can be added, removed or hidden.
  fixedCollections: ['faq', 'contact', 'pricing'],
  // Pages whose scripts build their DOM: the preview reloads them after an edit.
  reload: ['/landing/home-v2'],
};
