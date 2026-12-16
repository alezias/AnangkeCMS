import type { SiteConfig } from '../../../src/types.ts';

// A site whose client script imports a JSON file under src/, once directly and once through a module that re-exports it.
export default {
  root: '.',
  regions: {},
  port: 4431,
} satisfies SiteConfig;
