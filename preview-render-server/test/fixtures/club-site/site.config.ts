import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a village club's site under a base, for New page. It has pages built ahead and pages rendered on demand, a kind
// with no entry yet, and a field named `slug`.
export default {
  root: '.',
  regions: {},
  port: 4533,
} satisfies SiteConfig;
