// Builds sample-site once into a folder inside the workspace (the built server resolves
// its packages from node_modules), for the supervisor's end-to-end tests. The build runs
// as a child process of preview-render-server, as its own end-to-end setup does. An unchanged
// input reuses the last build (scripts/lib/build-cache.ts); NO_BUNDLE_CACHE=1 builds every time.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The built bundle folder of sample-site; its manifest/bundle.json names the bundleId. */
    bundleDir: string;
  }
}

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(CMS_DIR, '..');
const RENDERER_DIR = path.resolve(REPO_DIR, 'preview-render-server');
const SITE_CONFIG = 'sites/sample-site.config.ts';
// Astro goes to its background mode when it sees an AI agent; children get the markers cleared.
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];

let workDir: string | undefined;

export async function setup(project: TestProject) {
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'supervisor-e2e-'));
  const bundleDir = path.join(workDir, 'bundle');
  // The browser and end-to-end suites use the sample site's test-only pages, so this build includes them.
  const env: NodeJS.ProcessEnv = { ...process.env, SAMPLE_SITE_FIXTURES: '1' };
  for (const name of AGENT_VARS) delete env[name];
  await buildThroughCache({
    cacheRoot: path.join(CMS_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(
      REPO_DIR,
      SITE_CONFIG,
      '1',
      env.PREVIEW_DEV ?? '',
      env.CMS_LANGUAGE ?? '',
    ),
    target: bundleDir,
    build: (dir) => {
      const build = spawnSync(
        process.execPath,
        ['src/build.ts', SITE_CONFIG, '--out', dir, '--bundle-id', 'e2e-first'],
        { cwd: RENDERER_DIR, env, encoding: 'utf8', timeout: 240_000 },
      );
      if (build.status !== 0) {
        throw new Error(
          `The sample-site build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
      }
    },
  });
  project.provide('bundleDir', bundleDir);
}

export async function teardown() {
  if (workDir !== undefined)
    fs.rmSync(workDir, { recursive: true, force: true });
}
