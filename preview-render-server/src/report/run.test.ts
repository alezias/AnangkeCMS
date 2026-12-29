import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkerHandle } from '../pool/pool.ts';
import { runReport } from './run.ts';

let dir: string;

/** A worker whose one page, `/`, reads `document` by name. */
const worker = (document = 'blog/a'): WorkerHandle => ({
  load: async () => undefined,
  warm: async () => undefined,
  render: async (job) => ({
    status: 200,
    headers: {},
    body: new TextEncoder().encode(
      JSON.stringify(
        job.url.startsWith('/__preview/addresses')
          ? { addresses: [{ path: '/', render: false }] }
          : { documents: [document], named: [document] },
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

const run = (
  options: {
    draftFolder?: string;
    strict?: boolean;
    ownDocument?: () => string | undefined;
    loadCounter?: () => Promise<never>;
  } = {},
) =>
  runReport({
    bundleDir: dir,
    createWorker: () => worker(),
    ownDocument: (_, documents) => documents[0],
    ...options,
  });

const WRONG = 'anangke.json: collections.x matches no collection';
const HEAD = 'Site report: bundle b1';

describe('runReport', () => {
  it('prints the report and the guesses, and writes nothing', async () => {
    bundle();
    const { lines, exitCode } = await run();
    expect(exitCode).toBe(0);
    expect(lines[0]).toBe(HEAD);
    expect(lines.at(-1)).toBe(
      'Not checked: whether every text on a page can be found or is marked. Click through your pages to see it.',
    );
    expect(lines).not.toContain('Fixed pages with no document of their own');
    expect(existsSync(path.join(dir, 'site', 'anangke.json'))).toBe(false);
  });

  it("pairs a fixed page by the editor's rule when it is given none", async () => {
    bundle();
    const guess = '  pages: `/` may be about `home/index`.';
    const named = await runReport({
      bundleDir: dir,
      createWorker: () => worker('home/index'),
    });
    expect(named.lines).not.toContain(guess);
    const unnamed = await runReport({
      bundleDir: dir,
      createWorker: () => worker('home/index'),
      ownDocument: () => undefined,
    });
    expect(unnamed.lines).toContain(guess);
  });

  it('ends with the guesses, each on its own indented line', async () => {
    bundle();
    // With no match by the editor's rule, the one entry read by name is only a guess.
    const { lines } = await run({ ownDocument: () => undefined });
    expect(lines.slice(-3)).toStrictEqual([
      '',
      'Guesses, not written to any file',
      '  pages: `/` may be about `blog/a`.',
    ]);
  });

  it('has no guesses section when there is no guess', async () => {
    bundle();
    const { lines } = await run();
    expect(lines).not.toContain('Guesses, not written to any file');
  });

  it('is not strict unless asked', async () => {
    bundle([WRONG]);
    expect((await run()).exitCode).toBe(0);
  });

  it('writes the draft into the folder given', async () => {
    bundle();
    const { lines } = await run({ draftFolder: path.join(dir, 'site') });
    const file = path.join(dir, 'site', 'anangke.json');
    expect(lines.slice(-3, -1)).toStrictEqual([
      '',
      `Wrote ${file}. Read it before you commit it.`,
    ]);
    expect(JSON.parse(readFileSync(file, 'utf8')).pages).toStrictEqual({
      '/': 'blog/a',
    });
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

  /** What Node says of a package that is not installed. */
  const missing = (name: string, code = 'ERR_MODULE_NOT_FOUND'): Error =>
    Object.assign(
      new Error(
        `Cannot find package '${name}' imported from C:\\x\\coverage.ts`,
      ),
      { code },
    );
  const NOT_COUNTED =
    'The fields on the sampled pages were not counted: the development packages are not installed.';

  it('prints all but the count when the package that reads the pages is not installed', async () => {
    bundle();
    const whole = await run();
    const { lines, exitCode } = await run({
      loadCounter: () => Promise.reject(missing('happy-dom')),
    });
    expect(exitCode).toBe(0);
    expect(whole.lines).not.toContain(NOT_COUNTED);
    expect(lines).toContain(NOT_COUNTED);
    // The page of this site has no HTML to count, which the whole report says in two lines.
    const isCount = (line: string): boolean =>
      line === NOT_COUNTED || /^Fields on |^ {2}Not counted: /.test(line);
    expect(lines.filter((line) => !isCount(line))).toStrictEqual(
      whole.lines.filter((line) => !isCount(line)),
    );
  });

  it.each([
    ['another package', missing('happy-dom-extra')],
    ['another error of the package', missing('happy-dom', 'ERR_OTHER')],
    [
      'a file',
      Object.assign(new Error("Cannot find module 'C:/happy-dom'"), {
        code: 'ERR_MODULE_NOT_FOUND',
      }),
    ],
  ])('ends with the error for %s', async (_, error) => {
    bundle();
    await expect(
      run({ loadCounter: () => Promise.reject(error) }),
    ).rejects.toBe(error);
  });
});
