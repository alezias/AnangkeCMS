import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a site whose content config reads CMS_LANGUAGE at build time, and whose `settings` schema comes from a function
// that the config calls. The uiHint overrides the label of one of the function's fields.
export default {
  root: '.',
  regions: {},
  uiHints: { 'settings.site_name': { label: 'Site name (hint)' } },
  port: 4505,
} satisfies SiteConfig;
