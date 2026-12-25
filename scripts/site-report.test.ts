import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastBundle, main, reportArguments } from './site-report.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'site-report-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function config(): string {
  const file = path.join(dir, 'cms.config.ts');
  writeFileSync(
    file,
    `export default { site: 'demo', remote: 'https://example.com/a.git', branch: 'main', siteDir: '.', previewSiteConfig: 'site.ts', origins: { cms: 'http://cms.localhost:4400', preview: 'http://preview.localhost:4401' } };\n`,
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

describe('lastBundle', () => {
  it('gives the folder of the bundle the state names', async () => {
    const file = config();
    mkdirSync(path.join(dir, '.cms', 'demo'), { recursive: true });
    writeFileSync(
      path.join(dir, '.cms', 'demo', 'state.json'),
      JSON.stringify({
        current: { bundleId: 'b7', baseCommit: 'c' },
        lastGood: null,
        protocolAttempts: {},
      }),
    );
    await expect(lastBundle(file, {})).resolves.toBe(
      path.join(dir, '.cms', 'demo', 'bundles', 'b7'),
    );
  });

  it('says how to get one when there is none', async () => {
    await expect(lastBundle(config(), {})).rejects.toThrow(
      new Error(
        'The CMS has no built bundle for "demo" yet. Start it once (npm start), or pass --bundle <folder>.',
      ),
    );
  });
});

describe('main', () => {
  it('prints why it cannot report and answers 1', async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(main(['--bundle', 'none'], dir)).resolves.toBe(1);
    expect(error).toHaveBeenCalledWith(
      `${path.join(dir, 'none')} is not a built preview bundle: bundle.json, documents.json and routes.json are needed. Build the preview first.`,
    );
  });
});
