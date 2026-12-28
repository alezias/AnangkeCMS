// A build whose integration keeps a timer open after the output is written. The build must end by itself with exit
// code 0 within the limit, print the line that says so, and leave the output complete. Helpers as in
// side-by-side.e2e.test.ts.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { childEnv, SERVER_DIR } from '../support/preview-server.ts';

const SITE_CONFIG = 'test/fixtures/build-exit-site/site.config.ts';
// The server gives a build 10 minutes. A healthy build of this site ends in well under a minute; the build ends 5
// seconds after its output is written when a timer stays open. The limit leaves room for a slow machine.
const LIMIT_MS = 180_000;

describe('a build whose integration keeps a timer open', () => {
  it(
    'ends by itself with exit code 0 and the line that says so',
    async () => {
      fs.mkdirSync(path.join(SERVER_DIR, '.build'), { recursive: true });
      const outDir = fs.mkdtempSync(
        path.join(SERVER_DIR, '.build', 'build-exit-'),
      );
      const child = spawn(
        process.execPath,
        ['src/build.ts', SITE_CONFIG, '--out', outDir],
        {
          cwd: SERVER_DIR,
          env: childEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let output = '';
      child.stdout?.on('data', (chunk) => (output += chunk));
      child.stderr?.on('data', (chunk) => (output += chunk));
      // Kills the build if it has not ended by the limit, so a failing run leaves no process behind.
      const limit = setTimeout(() => child.kill('SIGKILL'), LIMIT_MS);
      try {
        const [code, signal] = await once(child, 'close');
        expect([code, signal], output).toEqual([0, null]);
        expect(output.split(/\r?\n/)).toContain(
          'Output complete: something in the build of this site stayed open, so the build process was ended.',
        );
        expect(
          fs.existsSync(path.join(outDir, 'manifest', 'routes.json')),
        ).toBe(true);
      } finally {
        clearTimeout(limit);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    },
    LIMIT_MS + 60_000,
  );
});
