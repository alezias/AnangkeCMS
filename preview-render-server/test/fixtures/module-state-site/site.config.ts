import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a site whose helper keeps the posts in module state (src/lib/posts.ts reads the collection once), with its own
// Astro (7.3.1), installed in its own node_modules. The render mode is `fresh`: each render is a new worker.
export default {
  root: '.',
  regions: {},
  port: 4520,
  renderIsolation: 'fresh',
} satisfies SiteConfig;
