import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastBundleOf,
  main,
  readSite,
  reportArguments,
  spawnWorkerIn,
  workersForBundle,
} from './site-report.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'site-report-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function config(siteDir = '.'): string {
  const file = path.join(dir, 'cms.config.ts');
  writeFileSync(
    file,
    `export default { site: 'demo', remote: 'https://example.com/a.git', branch: 'main', siteDir: '${siteDir}', previewSiteConfig: 'site.ts', origins: { cms: 'http://cms.localhost:4400', preview: 'http://preview.localhost:4401' } };\n`,
  );
  return file;
}

describe('reportArguments', () => {
  it('reads cms.config.ts of the folder by default', () => {
    expect(reportArguments([], dir)).toStrictEqual({
      config: path.join(dir, 'cms.config.ts'),
      bundle: undefined,
      draft: undefined,
      strict: false,
    });
  });

  it('makes the config, the bundle and the draft folder absolute', () => {
    expect(
      reportArguments(
        ['a.ts', '--bundle', 'b', '--draft', '../site', '--strict'],
        dir,
      ),
    ).toStrictEqual({
      config: path.join(dir, 'a.ts'),
      bundle: path.join(dir, 'b'),
      draft: path.resolve(dir, '../site'),
      strict: true,
    });
  });

  it('refuses a second config and an unknown option', () => {
    expect(() => reportArguments(['a', 'b'], dir)).toThrow(
      new Error('Only one config file can be given: a b'),
    );
    expect(() => reportArguments(['--drafts', 'x'], dir)).toThrow(/--drafts/);
  });
});

describe('readSite', () => {
  it('names the working copy of the site as cms-server does', async () => {
    await expect(readSite(config(), {})).resolves.toStrictEqual({
      name: 'demo',
      cmsFolder: path.join(dir, '.cms'),
      siteFolder: path.join(dir, '.cms', 'demo', 'repo'),
    });
  });

  it('takes the siteDir of the config inside the working copy', async () => {
    await expect(readSite(config('apps/site'), {})).resolves.toStrictEqual({
      name: 'demo',
      cmsFolder: path.join(dir, '.cms'),
      siteFolder: path.join(dir, '.cms', 'demo', 'repo', 'apps', 'site'),
    });
  });
});

describe('lastBundleOf', () => {
  it('gives the folder of the bundle the state names', async () => {
    const site = await readSite(config(), {});
    mkdirSync(path.join(dir, '.cms', 'demo'), { recursive: true });
    writeFileSync(
      path.join(dir, '.cms', 'demo', 'state.json'),
      JSON.stringify({
        current: { bundleId: 'b7', baseCommit: 'c' },
        lastGood: null,
        protocolAttempts: {},
      }),
    );
    expect(lastBundleOf(site)).toBe(
      path.join(dir, '.cms', 'demo', 'bundles', 'b7'),
    );
  });

  it('says how to get one when there is none', async () => {
    const site = await readSite(config(), {});
    expect(() => lastBundleOf(site)).toThrow(
      new Error(
        'The CMS has no built bundle for "demo" yet. Start it once (npm start), or pass --bundle <folder>.',
      ),
    );
  });
});

describe('spawnWorkerIn', () => {
  it("starts the worker in the site folder, so a relative path reads the site's file", async () => {
    const site = path.join(dir, 'site');
    mkdirSync(site);
    writeFileSync(path.join(site, 'note.txt'), 'Read from the site folder\n');
    // In the report's own folder there is no note.txt: a worker started there fails.
    const probe = path.join(dir, 'probe.mjs');
    writeFileSync(
      probe,
      "import { readFileSync } from 'node:fs';\nprocess.send({ cwd: process.cwd(), note: readFileSync('note.txt', 'utf8').trim() }, () => process.disconnect());\n",
    );
    const child = spawnWorkerIn(site)(pathToFileURL(probe), [], {});
    const messages: { cwd: string; note: string }[] = [];
    child.on('message', (message) =>
      messages.push(message as { cwd: string; note: string }),
    );
    // A worker that cannot read the file exits with 1, so the exit code shows why it failed.
    const code = await new Promise((resolve) => child.on('exit', resolve));
    expect(code).toBe(0);
    // The temporary folder can be behind a link, so both paths are compared resolved.
    expect(
      messages.map(({ cwd, note }) => ({
        cwd: realpathSync.native(cwd),
        note,
      })),
    ).toStrictEqual([
      { cwd: realpathSync.native(site), note: 'Read from the site folder' },
    ]);
  });
});

describe('workersForBundle', () => {
  it('runs the workers in the working copy when the config and the folder are there', async () => {
    config();
    mkdirSync(path.join(dir, '.cms', 'demo', 'repo'), { recursive: true });
    await expect(workersForBundle(config(), {}, dir)).resolves.toStrictEqual({
      folder: path.join(dir, '.cms', 'demo', 'repo'),
    });
  });

  it('runs them in the folder the command is run from when there is no config', async () => {
    await expect(
      workersForBundle(path.join(dir, 'cms.config.ts'), {}, dir),
    ).resolves.toStrictEqual({
      folder: dir,
      note: `No config file at ${path.join(dir, 'cms.config.ts')}: the render workers run in ${dir}, not in the site's working copy.`,
    });
  });

  it('runs them in the folder the command is run from when the working copy is not there', async () => {
    await expect(workersForBundle(config(), {}, dir)).resolves.toStrictEqual({
      folder: dir,
      note: `The site's working copy ${path.join(dir, '.cms', 'demo', 'repo')} is not there: the render workers run in ${dir}.`,
    });
  });

  it('stops on a config that exists and cannot be read', async () => {
    const file = path.join(dir, 'cms.config.ts');
    writeFileSync(
      file,
      "export default {};\nthrow new Error('the config is broken');\n",
    );
    await expect(workersForBundle(file, {}, dir)).rejects.toThrow(
      new Error('the config is broken'),
    );
  });
});

describe('main', () => {
  it('prints why it cannot report and answers 1', async () => {
    config();
    mkdirSync(path.join(dir, '.cms', 'demo', 'repo'), { recursive: true });
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(main(['--bundle', 'none'], dir)).resolves.toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      `${path.join(dir, 'none')} is not a built preview bundle: bundle.json, documents.json and routes.json are needed. Build the preview first.`,
    );
  });

  it('says in one line on stderr where the workers run when there is no config, then why it cannot report', async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(main(['--bundle', 'none'], dir)).resolves.toBe(1);
    expect(error.mock.calls).toStrictEqual([
      [
        `No config file at ${path.join(dir, 'cms.config.ts')}: the render workers run in ${dir}, not in the site's working copy.`,
      ],
      [
        `${path.join(dir, 'none')} is not a built preview bundle: bundle.json, documents.json and routes.json are needed. Build the preview first.`,
      ],
    ]);
  });

  it('says what to do when the site has no working copy yet', async () => {
    config();
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(main([], dir)).resolves.toBe(1);
    expect(error).toHaveBeenCalledWith(
      `The site's folder ${path.join(dir, '.cms', 'demo', 'repo')} is not there. Start the CMS once (npm start): it makes the working copy the report runs in.`,
    );
  });
});
