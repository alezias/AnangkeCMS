import type { SiteConfig } from '../../../src/types.ts';

// Fixture: the post pages take only the data of a post as props, and read the posts through a helper that keeps them in
// module state. A shared worker sees them read on its first render and not on the later ones.
export default {
  root: '.',
  regions: {},
  port: 4521,
  renderIsolation: 'shared',
} satisfies SiteConfig;
