import type { SiteConfig } from '../../../src/types.ts';

// A one-page site whose integration keeps a timer open (see astro.config.mjs). Its build must still end by itself.
export default {
  root: '.',
  regions: {},
  port: 4530,
} satisfies SiteConfig;
