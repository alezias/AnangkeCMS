// End-to-end: `site:report` on a build of AstroWind, the upstream template at commit 14e1a691 (2026-12-25), and the settings
// file it drafts. The template is a third party's repository, so the test does not clone it: it runs only when both are
// named. ASTROWIND_SITE is the template's folder, with its own packages installed (its own Astro is what builds it), and
// ASTROWIND_BUNDLE is the folder of a preview build of that folder (`src/build.ts <config> --out <folder>`, run with the
// template's folder as the working folder, since the template reads src/config.yaml from there). Otherwise it is skipped.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSettings } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { coverageIn } from '../support/coverage.ts';
import { childEnv, SERVER_DIR } from '../support/preview-server.ts';

const SITE = process.env.ASTROWIND_SITE ?? '';
const BUNDLE = process.env.ASTROWIND_BUNDLE ?? '';
const NAMED = SITE !== '' && BUNDLE !== '';

let draft = '';

beforeAll(() => {
  if (!NAMED) return;
  draft = fs.mkdtempSync(path.join(tmpdir(), 'site-report-astrowind-'));
  fs.writeFileSync(path.join(draft, 'package.json'), '{}');
});

afterAll(() => {
  if (draft !== '') fs.rmSync(draft, { recursive: true, force: true });
});

describe.skipIf(!NAMED)('site:report on AstroWind', () => {
  it('reports the level and the pages, and drafts a settings file the build accepts', () => {
    const run = spawnSync(
      process.execPath,
      [
        path.resolve(SERVER_DIR, '../scripts/site-report.ts'),
        '--bundle',
        BUNDLE,
        '--draft',
        draft,
      ],
      // The template reads src/config.yaml from the working folder, so the report runs from there.
      { cwd: SITE, encoding: 'utf8', env: childEnv(), timeout: 300_000 },
    );
    expect(run.status, run.stderr).toBe(0);
    const lines = run.stdout.split('\n');
    expect(lines).toContain('Settings file: none (anangke.json).');
    expect(lines).toContain(
      '  post: tier 3, as it comes (7 of 7 entries have a page of their own)',
    );
    // Its posts are kept in a module, so their pages were found by the parameter alone.
    expect(lines).toContain(
      '  `post`: the permalink may be `/{id}` (7 of 7 entries found by a parameter alone).',
    );
    expect(lines).toContain('  38 addresses listed.');
    // A post's page reads no document on a later render, but has one of its own, so it is not said to have nothing.
    expect(lines).not.toContain('  /build-websites-with-ai');
    expect(run.stdout).not.toContain('Not known:');

    // An address made from a tag is not there when the tags are markers.
    expect(coverageIn(run.stdout)).toStrictEqual([
      '/ (1 page): own 12, near 24, unsure 0, page 0, none 25',
      '/[...blog] (3 pages): own 44, near 46, unsure 14, page 2, none 77',
      '/[...blog]/[...page] (1 page): own 48, near 13, unsure 0, page 0, none 0',
      '/homes/personal (1 page): own 12, near 24, unsure 0, page 0, none 25',
      '/homes/saas (1 page): own 12, near 24, unsure 0, page 0, none 25',
      'Not counted: /category/tutorials.',
      'Not counted: /category/resources.',
      'Not counted: /category/documentation.',
      'Not counted: /tag/astro.',
      'Not counted: /tag/front-end.',
      'Not counted: /tag/blog.',
    ]);

    const drafted = parseSettings(
      fs.readFileSync(path.join(draft, 'anangke.json'), 'utf8'),
    );
    expect(drafted.warnings).toStrictEqual([]);
    expect(drafted.settings.collections).toStrictEqual({
      post: { label: 'Post' },
    });
  }, 300_000);
});
