import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkerHandle } from '../pool/pool.ts';
import { runReport } from './run.ts';

let dir: string;

const worker = (): WorkerHandle => ({
  load: async () => undefined,
  warm: async () => undefined,
  render: async (job) => ({
    status: 200,
    headers: {},
    body: new TextEncoder().encode(
      JSON.stringify(
        job.url.startsWith('/__preview/addresses')
          ? { addresses: [{ path: '/', render: false }] }
          : { documents: ['blog/a'], named: ['blog/a'] },
      ),
    ),
  }),
  terminate: async () => undefined,
  exited: new Promise<void>(() => undefined),
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'report-run-'));
  mkdirSync(path.join(dir, 'manifest'));
  mkdirSync(path.join(dir, 'site'));
  writeFileSync(path.join(dir, 'site', 'package.json'), '{}');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function bundle(warnings?: string[]): void {
  const write = (name: string, value: unknown) =>
    writeFileSync(path.join(dir, 'manifest', name), JSON.stringify(value));
  write('bundle.json', {
    bundleId: 'b1',
    siteCommit: null,
    protocolVersion: 4,
    astroVersion: '7.4.0',
    builtAt: '2026-01-01T00:00:00.000Z',
  });
  write('documents.json', []);
  write('routes.json', [
    {
      pattern: '/',
      component: 'i.astro',
      type: 'page',
      dynamic: false,
      params: [],
      restParams: [],
      hasStaticPaths: false,
    },
  ]);
  if (warnings) write('settings.json', { settings: {}, warnings });
}

const run = (options: { draftFolder?: string; strict?: boolean } = {}) =>
  runReport({ bundleDir: dir, createWorker: worker, ...options });

const WRONG = 'anangke.json: collections.x matches no collection';
const HEAD = 'Site report: bundle b1';

describe('runReport', () => {
  it('prints the report and the guesses, and writes nothing', async () => {
    bundle();
    const { lines, exitCode } = await run();
    expect(exitCode).toBe(0);
    expect(lines[0]).toBe(HEAD);
    expect(lines.slice(-4)).toStrictEqual([
      'Not checked: whether every text on a page can be found or is marked. Click through your pages to see it.',
      '',
      'Guesses, not written to any file',
      '  pages: `/` may be about `blog/a`.',
    ]);
    expect(existsSync(path.join(dir, 'site', 'anangke.json'))).toBe(false);
  });

  it('writes the draft into the folder given', async () => {
    bundle();
    const { lines } = await run({ draftFolder: path.join(dir, 'site') });
    const file = path.join(dir, 'site', 'anangke.json');
    expect(lines.slice(-2)).toStrictEqual([
      '',
      `Wrote ${file}. Read it before you commit it.`,
    ]);
    expect(existsSync(file)).toBe(true);
  });

  it('fails under --strict on a name that matches nothing', async () => {
    bundle([WRONG]);
    const { lines, exitCode } = await run({ strict: true });
    expect(exitCode).toBe(1);
    expect(lines.slice(-2)).toStrictEqual([
      '',
      '--strict: 1 name(s) in anangke.json match nothing.',
    ]);
  });

  it.each([
    ['without --strict', [WRONG], false],
    ['with --strict and only another warning', ['anangke.json: w'], true],
  ])('passes %s', async (_, warnings, strict) => {
    bundle(warnings);
    const { lines, exitCode } = await run({ strict });
    expect(exitCode).toBe(0);
    expect(lines.some((line) => line.startsWith('--strict'))).toBe(false);
  });
});
