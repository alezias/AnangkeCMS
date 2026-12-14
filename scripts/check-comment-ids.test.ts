import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findViolations,
  isScannedPath,
  type TextFile,
} from './check-comment-ids.ts';

function violationsOf(path: string, text: string): string[] {
  return findViolations([{ path, text }]).map((v) => v.match);
}

describe('findViolations', () => {
  it('finds task ids and document references in comments', () => {
    const text = [
      '// A note (3.10d) and another (WORKPLAN 2.1k).',
      '/* PHASE-2-DESIGN 5.9 */',
      '// See Designs/plan.md and Handoffs.',
      '// (review amendment) and Architect ruling.',
      '// user decision 2026-11-02 and SYSTEM-DESIGN.md D3.',
      '// D12 and R8 and U1 and F6 and A18.',
    ].join('\n');
    expect(violationsOf('src/example.ts', text)).toStrictEqual(
      expect.arrayContaining([
        '3.10d',
        'WORKPLAN',
        'PHASE-2-DESIGN',
        'Designs/',
        'Handoffs',
        'review amendment',
        'Architect ruling',
        'user decision 2026-11-02',
        'SYSTEM-DESIGN.md',
        'D3',
        'D12',
        'R8',
        'U1',
        'F6',
        'A18',
      ]),
    );
  });

  it('reports the line of each finding', () => {
    const text = '// fine\n// bad (2.10f)\n// fine\n';
    expect(findViolations([{ path: 'src/a.ts', text }])).toStrictEqual([
      { path: 'src/a.ts', line: 2, match: '2.10f' },
    ]);
  });

  it('ignores references in code and strings', () => {
    const text = [
      "const label = 'WORKPLAN 3.10d (PHASE-2-DESIGN 5.9)';",
      'const value = "D3 and 2.10f"; // a clean comment',
      'const path = /\\(3\\.10d\\)/;',
    ].join('\n');
    expect(violationsOf('src/a.ts', text)).toStrictEqual([]);
  });

  it('ignores versions, IP addresses, ratios, units and prose numbers', () => {
    const text = [
      '// Version 4.0.2 and 0.1.0 and v7.0.1 are versions.',
      '// Host 127.0.0.1 and HTTP/1.1 and RFC 9112 section 3.2.',
      '// Contrast 2.5:1 and 7.6:1.',
      '// The sample is 1.06 MiB, so 4 MiB leaves 3.8x headroom.',
      '// Apache-2.0 and picomatch 4.0.7 and 7.4.4-beta.0.',
      '// Steps 1 and 2 of the order, then step 3.',
      '// Keep the F2 keyboard shortcut.',
    ].join('\n');
    expect(violationsOf('src/a.ts', text)).toStrictEqual([]);
  });

  it('ignores tests, fixtures, docs and sample-site content', () => {
    const comment = '// WORKPLAN 3.10d (D3)\n';
    const files: TextFile[] = [
      { path: 'docs/design.md', text: comment },
      { path: 'cms-server/src/a.test.ts', text: comment },
      { path: 'cms-server/test/e2e/start.ts', text: comment },
      { path: 'cms-server/test/fixtures/thing.ts', text: comment },
      { path: 'sample-site/src/content/blog/post.md', text: comment },
      { path: 'src/fixtures/data.jsonc', text: comment },
      { path: 'internal/notes.ts', text: comment },
    ];
    expect(findViolations(files)).toStrictEqual([]);
  });

  it('reads comments in CSS, YAML, JSON with comments, shell and Astro', () => {
    expect(violationsOf('src/a.css', '/* WORKPLAN */')).toStrictEqual([
      'WORKPLAN',
    ]);
    expect(violationsOf('ci.yml', '# WORKPLAN')).toStrictEqual(['WORKPLAN']);
    expect(
      violationsOf('tsconfig.json', '// WORKPLAN\n{"a": 1}'),
    ).toStrictEqual(['WORKPLAN']);
    expect(
      violationsOf('.githooks/pre-commit', '#!/bin/sh\n# WORKPLAN'),
    ).toStrictEqual(['WORKPLAN']);
    expect(
      violationsOf('.env', 'KEY=1\n# WORKPLAN\nOTHER="x # not a comment"'),
    ).toStrictEqual(['WORKPLAN']);
    expect(
      violationsOf(
        'page.astro',
        '---\n// WORKPLAN\nconst a = 1;\n---\n<!-- PHASE-2-DESIGN 5.9 -->',
      ),
    ).toStrictEqual(['WORKPLAN', 'PHASE-2-DESIGN']);
  });

  it('ignores a hash inside a quoted string', () => {
    expect(
      violationsOf('config.yml', 'url: "https://example.com/#WORKPLAN"'),
    ).toStrictEqual([]);
  });

  it('does not flag its own source file', () => {
    const text = readFileSync(
      new URL('./check-comment-ids.ts', import.meta.url),
      'utf8',
    );
    expect(violationsOf('scripts/check-comment-ids.ts', text)).toStrictEqual(
      [],
    );
  });
});

describe('isScannedPath', () => {
  it('excludes the paths that are not source comments', () => {
    expect(isScannedPath('docs/a.md')).toBe(false);
    expect(isScannedPath('cms-server/test/browser/rig.ts')).toBe(false);
    expect(isScannedPath('cms-server/src/foo.test.ts')).toBe(false);
    expect(isScannedPath('preview-render-server/test/fixtures/a.ts')).toBe(
      false,
    );
    expect(isScannedPath('sample-site/src/content/a.md')).toBe(false);
    expect(isScannedPath('sample-site/src/pages/index.astro')).toBe(true);
    expect(isScannedPath('cms-server/src/save/body.ts')).toBe(true);
  });
});
