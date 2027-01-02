import type { SiteConfig } from '../../../src/types.ts';

// Fixture: the content config takes its schema from a helper in src/lib/ that imports `astro:content`, as shared
// schemas often do. The pages read the posts through another module.
export default {
  root: '.',
  regions: {},
  port: 4524,
} satisfies SiteConfig;
