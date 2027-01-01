import type { SiteConfig } from '../../../src/types.ts';

// Fixture: one view injected at two addresses, whose getStaticPaths reads routePattern.
export default {
  root: '.',
  regions: {},
  port: 4532,
} satisfies SiteConfig;
