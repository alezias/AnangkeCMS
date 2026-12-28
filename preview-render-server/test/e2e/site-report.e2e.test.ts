// End-to-end: `site:report` on the build of the sample site, its pages rendered in the report's own worker, and the
// settings file it drafts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSettings } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { coverageIn } from '../support/coverage.ts';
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

    // An address made from a tag is not there when the tags are markers.
    expect(coverageIn(run.stdout)).toStrictEqual([
      '/ (1 page): own 101, near 12, unsure 0, page 5, none 10',
      '/[regular] (3 pages): own 137, near 36, unsure 0, page 19, none 48',
      '/blog (1 page): own 65, near 40, unsure 0, page 13, none 10',
      '/blog/[...single] (3 pages): own 159, near 36, unsure 0, page 111, none 42',
      '/blog/page/[slug] (1 page): own 50, near 12, unsure 0, page 44, none 10',
      '/contact (1 page): own 50, near 12, unsure 0, page 6, none 10',
      '/faq (1 page): own 57, near 12, unsure 0, page 6, none 10',
      '/fixtures/[slug] (1 page): own 46, near 12, unsure 0, page 15, none 10',
      '/fixtures/blocks (1 page): own 48, near 14, unsure 0, page 6, none 10',
      '/fixtures/cross-doc (1 page): own 47, near 12, unsure 0, page 18, none 10',
      '/fixtures/empty-string (1 page): own 45, near 12, unsure 0, page 16, none 10',
      '/fixtures/help (1 page): own 45, near 12, unsure 0, page 9, none 10',
      '/fixtures/json-lookup (1 page): own 45, near 12, unsure 0, page 12, none 10',
      '/fixtures/meta (1 page): own 44, near 12, unsure 0, page 6, none 10',
      '/fixtures/post-list (1 page): own 46, near 26, unsure 0, page 26, none 14',
      '/fixtures/price (1 page): own 45, near 12, unsure 0, page 16, none 10',
      '/fixtures/sections (1 page): own 48, near 14, unsure 0, page 6, none 10',
      '/fixtures/sorted (1 page): own 50, near 15, unsure 0, page 8, none 10',
      '/landing/[slug] (3 pages): own 832, near 36, unsure 0, page 1317, none 30',
      '/pricing (1 page): own 76, near 12, unsure 0, page 6, none 10',
      'Not counted: /tags/crafts.',
      'Not counted: /tags/photography.',
      'Not counted: /tags/design/2.',
    ]);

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
  }, 120_000);
});
