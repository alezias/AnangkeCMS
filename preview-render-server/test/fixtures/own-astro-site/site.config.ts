import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a site that pins its own Astro (7.3.1), installed in its own node_modules rather than the workspace's.
// Its posts have an image field, which makes Astro's content plugin emit the `astro/assets/image-asset` import.
export default {
  root: '.',
  regions: {},
  port: 4441,
} satisfies SiteConfig;
