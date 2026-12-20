// The cache keys of the two builds that tests need: the sample-site preview bundle and the editor bundle. Each lists
// every folder and value the build reads, so a change to any of them gives another key (see build-cache.ts).
import { dirname, join } from 'node:path';
import { cacheKey } from './build-cache.ts';

/** The workspace packages whose source both bundles compile in. */
const SHARED_SOURCE = [
  'preview-protocol/src',
  'preview-contract/src',
  'cms-contract/src',
];

/** What the build runs on: native binaries (the bundler, the image library) differ by OS and CPU, so an output is not shared across them. */
function runtimeValues(): Record<string, string> {
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  };
}

/**
 * The key of a preview bundle of the sample site. `siteConfig` is the config the build is given, relative to the
 * preview-render-server folder, `fixtures` is the value of SAMPLE_SITE_FIXTURES for that build ('' when it is unset),
 * `dev` the value of PREVIEW_DEV ('' when unset) and `language` the value of CMS_LANGUAGE ('' when unset). A site's
 * content config may read CMS_LANGUAGE at build time, so it is an input like the other two.
 */
export function previewBundleKey(
  root: string,
  siteConfig: string,
  fixtures: string,
  dev: string,
  language: string,
): string {
  return cacheKey({
    root,
    paths: [
      'preview-render-server/src',
      'preview-render-server/sites',
      join('preview-render-server', siteConfig),
      // The config's own folder: a fixture site keeps its pages, content and Astro config next to it.
      dirname(join('preview-render-server', siteConfig)),
      'sample-site',
      ...SHARED_SOURCE,
      'package-lock.json',
    ].map((path) => join(root, path)),
    values: {
      ...runtimeValues(),
      SAMPLE_SITE_FIXTURES: fixtures,
      PREVIEW_DEV: dev,
      CMS_LANGUAGE: language,
    },
  });
}

/** The key of the editor bundle: the editor's source and build script, what it compiles in, and the version it embeds. */
export function editorBundleKey(root: string): string {
  return cacheKey({
    root,
    paths: [
      'cms-editor/src',
      'cms-editor/tsconfig.json',
      'cms-editor/package.json',
      'cms-editor/scripts/build.ts',
      ...SHARED_SOURCE,
      'package.json',
      'package-lock.json',
    ].map((path) => join(root, path)),
    values: runtimeValues(),
  });
}
