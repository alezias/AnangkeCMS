import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a site whose every address ends in a slash (Astro's trailingSlash: 'always'), with links that have it.
export default {
  root: '.',
  regions: {},
  port: 4530,
} satisfies SiteConfig;
