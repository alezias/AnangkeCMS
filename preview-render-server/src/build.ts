// Builds a site for preview: the site's own astro.config plus the Node adapter
// and the preview integration, written to .build/<site>. The site's files and
// its normal build stay untouched.
import { pathToFileURL } from 'node:url';
import node from '@astrojs/node';
import type * as AstroModule from 'astro';
import { newBundleId } from './bundle.ts';
import { parseCliOptions } from './cli-options.ts';
import previewRenderServer from './integration.ts';
import {
  resolveSiteAstro,
  type SiteAstro,
  SiteAstroError,
} from './site-astro.ts';
import { assertOutDirIsSafe, loadSiteConfig } from './site-config.ts';

// --dev (or PREVIEW_DEV=1) adds the dev-only route /__dev/memory.
// --root and --out override the site config's root and output folder (see
// resolveSiteConfig). --port belongs to start.ts and is ignored here.
// --bundle-id sets the id in bundle.json (tests); otherwise each build gets a
// fresh one.
const options = parseCliOptions(process.argv.slice(2));
if (options.dev) process.env.PREVIEW_DEV = '1';

const site = await loadSiteConfig(options.configPath, undefined, {
  root: options.root,
  out: options.out,
});
// Refuses an output folder the build would clear, before anything is deleted.
assertOutDirIsSafe(site);

// The site's own Astro builds the site, never this workspace's copy. A site with no Astro in reach, or one outside the
// supported range, stops here with the reason, before anything is built.
let siteAstro: SiteAstro;
try {
  siteAstro = resolveSiteAstro(site.root);
} catch (error) {
  if (!(error instanceof SiteAstroError)) throw error;
  // The `Name: message` form is the one cms-server reads as the build's reason.
  console.error(`${error.name}: ${error.message}`);
  process.exit(1);
}
const astro: typeof AstroModule = await import(
  pathToFileURL(siteAstro.entry).href
);

await astro.build({
  root: site.root,
  outDir: site.outDir,
  adapter: node({ mode: 'middleware' }),
  integrations: [
    previewRenderServer(site, siteAstro, options.bundleId ?? newBundleId()),
  ],
});

console.log(`\nPreview build written to ${site.outDir}`);
