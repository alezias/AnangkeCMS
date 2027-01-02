// Builds a site for preview: the site's own astro.config plus the Node adapter
// and the preview integration, written to .build/<site>. The site's files and
// its normal build stay untouched.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as AstroModule from 'astro';
import { SettingsError, type SettingsManifest } from 'preview-contract';
import { newBundleId } from './bundle.ts';
import { parseCliOptions } from './cli-options.ts';
import previewRenderServer from './integration.ts';
import { packageVersionWarnings } from './package-versions.ts';
import { ContentConfigError } from './schema/config-bundle.ts';
import {
  resolveAstroFromSite,
  resolveSiteAstro,
  type SiteAstro,
  SiteAstroError,
} from './site-astro.ts';
import { assertOutDirIsSafe, loadSiteConfig } from './site-config.ts';
import { readSiteSettings } from './site-settings.ts';

// --dev (or PREVIEW_DEV=1) adds the dev-only routes /__dev/memory and /__dev/astro.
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

// The site's settings file is checked before anything is built, so a mistake in it stops here and names the key.
let siteSettings: SettingsManifest | undefined;
try {
  siteSettings = readSiteSettings(site.root);
} catch (error) {
  if (!(error instanceof SettingsError)) throw error;
  console.error(`${error.name}: ${error.message}`);
  process.exit(1);
}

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
// A bundle that does not reach the site's own packages takes the shared ones (vite, shiki, zod, unstorage) from this
// workspace, and other versions can build or render differently, so the build says so in one line.
for (const line of packageVersionWarnings(
  site.root,
  path.dirname(site.outDir),
)) {
  console.warn(`Warning: ${line}`);
}
const astro: typeof AstroModule = await import(
  pathToFileURL(siteAstro.entry).href
);

// The Node adapter's build-time code runs in this process and imports `astro/...` from its own folder, which is this
// workspace's copy. Those imports are routed to the site's Astro before the adapter is loaded.
const adapterDir = path.dirname(
  createRequire(import.meta.url).resolve('@astrojs/node/package.json'),
);
resolveAstroFromSite(site.root, adapterDir);
const { default: node } = await import('@astrojs/node');

try {
  await astro.build({
    root: site.root,
    outDir: site.outDir,
    adapter: node({ mode: 'middleware' }),
    integrations: [
      previewRenderServer(
        site,
        siteAstro,
        options.bundleId ?? newBundleId(),
        siteSettings,
      ),
    ],
  });
} catch (error) {
  if (!(error instanceof ContentConfigError)) throw error;
  console.error(`${error.name}: ${error.message}`);
  process.exit(1);
}

console.log(`\nPreview build written to ${site.outDir}`);

// An integration can leave a timer or a file watcher open after the output is written. Node then never exits, and the
// server waits for its build limit. The output is complete at this point, so the process ends after a grace period.
// A healthy build exits on its own before the timer fires. The timer is unref()ed, so it does not keep the process alive.
const STAYED_OPEN_MS = 5_000;
const STAYED_OPEN_LINE =
  'Output complete: something in the build of this site stayed open, so the build process was ended.';
const stayedOpen = setTimeout(() => {
  // No exit code given: one that an integration set stays, and it is 0 otherwise.
  process.stdout.write(`${STAYED_OPEN_LINE}\n`, () => process.exit());
}, STAYED_OPEN_MS);
stayedOpen.unref();
