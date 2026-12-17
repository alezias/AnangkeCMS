// Builds the own-Astro fixture (test/fixtures/own-astro-site: a site that pins Astro 7.3.1 in its own node_modules, not the
// workspace's) and starts a preview server on it for the e2e run. The fixture's packages are installed when its own
// Astro is missing: a network fetch of about a minute, once. They stay in the fixture's node_modules after that.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import {
  type PreviewServer,
  SERVER_DIR,
  startPreviewServer,
} from '../support/preview-server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    ownAstroBaseUrl: string;
    ownAstroBuildDir: string;
  }
}

const FIXTURE = path.join(SERVER_DIR, 'test/fixtures/own-astro-site');

let preview: PreviewServer | undefined;

// npm runs with --no-package-lock, so the fixture keeps no lock file. --ignore-scripts: Astro needs no install script.
function installFixtureIfMissing(): void {
  if (
    fs.existsSync(path.join(FIXTURE, 'node_modules', 'astro', 'package.json'))
  )
    return;
  const result = spawnSync(
    'npm',
    [
      'install',
      '--no-package-lock',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ],
    { cwd: FIXTURE, encoding: 'utf8', shell: true, timeout: 600_000 },
  );
  if (result.status !== 0) {
    throw new Error(
      `npm install in the own-Astro fixture failed (${result.status}):\n${result.stdout}\n${result.stderr}`,
    );
  }
}

export async function setup(project: TestProject): Promise<void> {
  installFixtureIfMissing();
  preview = await startPreviewServer(
    'test/fixtures/own-astro-site/site.config.ts',
  );
  project.provide('ownAstroBaseUrl', preview.baseUrl);
  project.provide('ownAstroBuildDir', preview.buildDir);
}

export async function teardown(): Promise<void> {
  await preview?.stop();
}
