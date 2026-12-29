// Builds the browser suite's site (site.config.ts) and starts its server; the
// harness page and the iframe's preview both come from these. Two more servers
// run fixtures: one served under a base, and one whose pictures are SVG and TIFF.
import type { TestProject } from 'vitest/node';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';
import { HARNESS_ORIGIN } from './origin.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    baseSiteUrl: string;
    pictureSiteUrl: string;
  }
}

let preview: PreviewServer | undefined;
let baseSite: PreviewServer | undefined;
let pictureSite: PreviewServer | undefined;

export async function setup(project: TestProject) {
  // The harness page is an editor for this node: its origin is the only one the bridge accepts.
  preview = await startPreviewServer(
    'test/browser/site.config.ts',
    {
      PREVIEW_EDITOR_ORIGINS: HARNESS_ORIGIN,
      // This suite tests patching, the landing page included. Reload mode for that page is tested by cms-server's suite,
      // so the site's reload list is switched off here.
      PREVIEW_RELOAD_PATHS: '[]',
    },
    // The browser tests of the sample site's test-only pages need them in this build.
    { fixtures: true },
  );
  project.provide('baseUrl', preview.baseUrl);
  baseSite = await startPreviewServer(
    'test/fixtures/trailing-slash-base-site/site.config.ts',
    { PREVIEW_EDITOR_ORIGINS: HARNESS_ORIGIN },
  );
  project.provide('baseSiteUrl', baseSite.baseUrl);
  pictureSite = await startPreviewServer(
    'test/fixtures/picture-site/site.config.ts',
    { PREVIEW_EDITOR_ORIGINS: HARNESS_ORIGIN },
  );
  project.provide('pictureSiteUrl', pictureSite.baseUrl);
}

export async function teardown() {
  await preview?.stop();
  await baseSite?.stop();
  await pictureSite?.stop();
}
