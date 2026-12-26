// End-to-end: `site:report` on the build of the sample site, its pages rendered in the report's own worker, and the
// settings file it drafts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSettings } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { childEnv, SERVER_DIR } from '../support/preview-server.ts';

let site: string;

beforeAll(() => {
  site = fs.mkdtempSync(path.join(tmpdir(), 'site-report-e2e-'));
  fs.writeFileSync(path.join(site, 'package.json'), '{}');
});

afterAll(() => {
  fs.rmSync(site, { recursive: true, force: true });
});

describe('site:report on the sample site', () => {
  it('reports the levels and the pages, and drafts a settings file the build accepts', () => {
    const run = spawnSync(
      process.execPath,
      [
        path.resolve(SERVER_DIR, '../scripts/site-report.ts'),
        '--bundle',
        path.join(inject('buildDir'), 'sample-site'),
        '--draft',
        site,
        '--strict',
      ],
      { encoding: 'utf8', env: childEnv(), timeout: 120_000 },
    );
    expect(run.status, run.stderr).toBe(0);
    const lines = run.stdout.split('\n');
    expect(lines).toContain(
      'Settings file: anangke.json, as this bundle was built with it.',
    );
    // The level of each collection. The fixture collections are test-only and the settings file does not name them.
    const level = (line: string) => /^ {2}([\w-]+): tier (\d)/.exec(line);
    expect(
      Object.fromEntries(
        lines.flatMap((line) => {
          const [, name, tier] = level(line) ?? [];
          return name === undefined ? [] : [[name, Number(tier)]];
        }),
      ),
    ).toStrictEqual({
      authors: 1,
      blog: 1,
      contact: 1,
      faq: 1,
      fixtures: 3,
      'fixtures-help': 3,
      'fixtures-meta': 3,
      'fixtures-sections': 3,
      'fixtures-strict': 3,
      'fixtures-union': 3,
      homepage: 1,
      landing: 1,
      pages: 1,
      partners: 1,
      pricing: 1,
      stats: 1,
      testimonials: 1,
    });
    // Nothing is listed as missing under a collection at tier 1: the next line is the next collection's.
    const blog = lines.indexOf(
      '  blog: tier 1, built for it; its texts on the pages were not checked (6 of 6 entries have a page of their own)',
    );
    expect(lines[blog + 1]).toMatch(/^ {2}contact: tier 1/);
    expect(lines).toContain('  /blog: blog');
    expect(run.stdout).not.toContain('Not known:');
    expect(run.stdout).not.toContain('The list is not complete');

    const draft = parseSettings(
      fs.readFileSync(path.join(site, 'anangke.json'), 'utf8'),
    );
    expect(draft.warnings).toStrictEqual([]);
    // The fixed pages whose document the editor picks by its name and the page reads by name.
    expect(draft.settings.pages).toStrictEqual({
      '/': 'homepage/-index',
      '/blog': 'blog/-index',
      '/contact': 'contact/-index',
      '/faq': 'faq/-index',
      '/pricing': 'pricing/-index',
    });
    // A paired page is not one with no document (the list has the fixture pages of this build only).
    expect(lines).not.toContain('  /contact');
    expect(draft.settings.collections?.blog).toStrictEqual({ label: 'Blog' });
    expect(draft.settings.collections?.pages).toStrictEqual({
      label: 'Pages',
      permalink: '/{id}',
    });
  });
});
