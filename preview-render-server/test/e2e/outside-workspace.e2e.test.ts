// A clone of the site and its bundle outside the workspace: both find the packages through a node_modules link in a
// folder above them, and the bundle serves. The folder sits beside the checkout, not in the OS temp folder, because
// Astro fails a build whose packages share no parent folder with the site, such as /app and /data on Linux.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  childEnv,
  SERVER_DIR,
  startBuiltNode,
} from '../support/preview-server.ts';

const WORKSPACE = path.resolve(SERVER_DIR, '..');
const BESIDE = path.dirname(WORKSPACE);
const NOT_SOURCE = new Set(['node_modules', 'dist', '.astro']);

// A checkout in a folder at the top of the disk has nothing beside it that shares a parent folder with it.
describe.skipIf(BESIDE === path.parse(BESIDE).root)(
  'a clone and a bundle outside the workspace',
  () => {
    it('builds and serves', async () => {
      const outside = fs.mkdtempSync(path.join(BESIDE, 'cms-outside-'));
      const link = path.join(outside, 'node_modules');
      let node: { stop(): Promise<void> } | undefined;
      try {
        // A junction on Windows, which needs no extra rights; elsewhere the type is ignored.
        fs.symlinkSync(path.join(WORKSPACE, 'node_modules'), link, 'junction');
        const site = path.join(outside, 'site');
        fs.cpSync(path.join(WORKSPACE, 'sample-site'), site, {
          recursive: true,
          filter: (source) => !NOT_SOURCE.has(path.basename(source)),
        });
        const bundle = path.join(outside, 'bundle');

        const build = spawnSync(
          process.execPath,
          [
            'src/build.ts',
            'sites/sample-site.config.ts',
            '--root',
            site,
            '--out',
            bundle,
          ],
          {
            cwd: SERVER_DIR,
            env: childEnv(),
            encoding: 'utf8',
            timeout: 180_000,
          },
        );
        expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);

        const started = await startBuiltNode(bundle, { PREVIEW_INSECURE: '1' });
        node = started;
        for (const route of ['/__preview/config', '/', '/blog']) {
          const response = await fetch(`${started.baseUrl}${route}`);
          expect([route, response.status]).toEqual([route, 200]);
        }
      } finally {
        await node?.stop();
        // The link goes first, so that nothing below can reach the workspace's packages through it.
        fs.rmSync(link, { force: true, recursive: false });
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }, 240_000);
  },
);
