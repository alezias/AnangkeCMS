import type { SiteConfig } from '../../../src/types.ts';

// Fixture: a garden's page with a picture of each sort that image() accepts beside the common photo formats. Its
// entries, one in a subfolder, and its data file name SVGs; one SVG is named by nothing, and the sprite that the data
// file names is one Astro cannot measure.
export default {
  root: '.',
  regions: {},
  port: 4540,
} satisfies SiteConfig;
