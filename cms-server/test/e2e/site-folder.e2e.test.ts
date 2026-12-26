// End-to-end: the preview node and its render workers run in the site's folder, as the build does, so a page that reads a
// file by a relative path renders in the preview.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSupervisor,
  type Supervisor,
} from '../../src/preview/supervisor.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');
const SITE = path.join(RENDERER_DIR, 'test/fixtures/site-file-site');
const SITE_CONFIG = path.join(SITE, 'site.config.ts');
// Astro goes to its background mode when it sees an AI agent; children get the markers cleared.
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];

/** A port that is free right now on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

describe('the preview node of a site that reads its own files', () => {
  const secrets = {
    previewTokenSecret: randomBytes(32).toString('hex'),
    previewInternalSecret: randomBytes(32).toString('hex'),
  };
  let workDir = '';
  let supervisor: Supervisor | undefined;

  beforeAll(() => {
    fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
    workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'site-folder-e2e-'));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of AGENT_VARS) delete env[name];
    // The build runs in the site's folder, as cms-server runs it.
    const build = spawnSync(
      process.execPath,
      [
        path.join(RENDERER_DIR, 'src/build.ts'),
        SITE_CONFIG,
        '--out',
        path.join(workDir, 'bundle'),
        '--bundle-id',
        'site-folder',
      ],
      { cwd: SITE, env, encoding: 'utf8', timeout: 180_000 },
    );
    if (build.status !== 0) {
      throw new Error(`The build failed:\n${build.stdout}\n${build.stderr}`);
    }
  });

  afterAll(async () => {
    await supervisor?.stop();
    fs.rmSync(workDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  });

  it('renders a page that reads a file by a path relative to the site folder', async () => {
    const port = await freePort();
    supervisor = createSupervisor({
      port,
      site: 'site-file-site',
      editorOrigin: 'https://cms.example',
      secrets,
      siteConfig: SITE_CONFIG,
      siteFolder: SITE,
      readyTimeoutMs: 60_000,
    });
    expect(
      await supervisor.start({
        bundleId: 'site-folder',
        dir: path.join(workDir, 'bundle'),
      }),
    ).toEqual({ ok: true });
    const response = await fetch(
      `http://127.0.0.1:${port}/__preview/render?path=%2F`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secrets.previewInternalSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ documents: {} }),
      },
    );
    const text = await response.text();
    expect([response.status, text]).toEqual([
      200,
      expect.stringContaining('Read from the site folder') as string,
    ]);
  });
});
