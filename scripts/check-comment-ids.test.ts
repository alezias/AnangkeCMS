import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decisionNumbersIn,
  findViolations,
  isScannedPath,
  type TextFile,
  trackedTextFiles,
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

  it('reports every task id on a line, including after a period or slash', () => {
    const text = '// section 3.10h.\n// Tasks 3.10g/3.10h\n';
    expect(findViolations([{ path: 'src/a.ts', text }])).toStrictEqual([
      { path: 'src/a.ts', line: 1, match: '3.10h' },
      { path: 'src/a.ts', line: 2, match: '3.10g' },
      { path: 'src/a.ts', line: 2, match: '3.10h' },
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
      '// Keep the F2 and F12 keyboard shortcuts and (1.5 seconds) and (2.5x) prose.',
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

  it('reads Astro script comments and root Markdown HTML comments', () => {
    expect(
      violationsOf(
        'page.astro',
        '---\nconst a = 1;\n---\n<script>\n// WORKPLAN\n</script>\n<!-- PHASE-2-DESIGN 5.9 -->',
      ),
    ).toStrictEqual(['WORKPLAN', 'PHASE-2-DESIGN']);
    expect(
      violationsOf('page.astro', "<p>Don't</p>\n<!-- WORKPLAN 2.11c -->"),
    ).toStrictEqual(['WORKPLAN', '2.11c']);
    expect(
      violationsOf(
        'page.astro',
        "<p>Don't</p>\n<script>\n// PHASE-2-DESIGN 5.9\n</script>",
      ),
    ).toStrictEqual(['PHASE-2-DESIGN']);
    expect(
      violationsOf('README.md', 'text\n<!-- WORKPLAN -->\n'),
    ).toStrictEqual(['WORKPLAN']);
    expect(
      violationsOf('README.md', '```md\n<!-- WORKPLAN -->\n```\n'),
    ).toStrictEqual([]);
  });

  it('ignores comment delimiters inside CSS strings', () => {
    expect(
      violationsOf(
        'src/a.css',
        '.a { content: "/* WORKPLAN */"; }\n/* PHASE-2-DESIGN 5.9 */',
      ),
    ).toStrictEqual(['PHASE-2-DESIGN']);
  });

  it('ignores hashes inside YAML block scalars and quoted strings', () => {
    expect(
      violationsOf(
        'config.yml',
        'description: |\n  # WORKPLAN\n  line\n# PHASE-2-DESIGN 5.9\n',
      ),
    ).toStrictEqual(['PHASE-2-DESIGN']);
    expect(
      violationsOf(
        'config.yml',
        'url: "https://example.com/#WORKPLAN"\nnote: >\n  # WORKPLAN\n',
      ),
    ).toStrictEqual([]);
    expect(
      violationsOf('ci.yml', 'run: echo a |\n  # WORKPLAN\nnext: 1\n'),
    ).toStrictEqual([]);
    expect(
      violationsOf('ci.yml', 'run: echo a >\n  # WORKPLAN\nnext: 1\n'),
    ).toStrictEqual([]);
  });

  it('scans dotfiles by name at any depth', () => {
    expect(violationsOf('sample-site/.gitignore', '# WORKPLAN')).toStrictEqual([
      'WORKPLAN',
    ]);
    expect(violationsOf('.gitignore', '# WORKPLAN')).toStrictEqual([
      'WORKPLAN',
    ]);
  });

  it('does not open a quote for an apostrophe inside a plain word', () => {
    expect(violationsOf('ci.yml', "a: it's # WORKPLAN")).toStrictEqual([
      'WORKPLAN',
    ]);
    expect(violationsOf('ci.yml', "- name: Don't panic # 3.10h")).toStrictEqual(
      ['3.10h'],
    );
    expect(violationsOf('.env', 'KEY=1 # WORKPLAN')).toStrictEqual([
      'WORKPLAN',
    ]);
  });

  it('ignores comment delimiters inside Astro strings', () => {
    expect(
      violationsOf(
        'page.astro',
        '---\nconst a = \'<!-- WORKPLAN -->\';\n---\n<p>{ "/* WORKPLAN */" }</p>\n<script>\nconst s = "// WORKPLAN";\nconst c = \'<!-- PHASE-2-DESIGN 5.9 -->\';\n</script>',
      ),
    ).toStrictEqual([]);
  });

  it('allows decision labels only for numbered docs/decisions.md entries', () => {
    const allowed = decisionNumbersIn(
      '1. **A decision.**\n14. **Another.**\n99. not a decision\n',
    );
    expect([...allowed]).toStrictEqual([1, 14]);
    expect(
      findViolations([{ path: 'src/a.ts', text: '// D1 and D14' }], allowed),
    ).toStrictEqual([]);
    expect(
      findViolations([{ path: 'src/a.ts', text: '// D14 and D99' }], allowed),
    ).toStrictEqual([{ path: 'src/a.ts', line: 1, match: 'D99' }]);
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

describe('trackedTextFiles', () => {
  it('lists every tracked file when the listing is longer than 1 MB', () => {
    const root = mkdtempSync(join(tmpdir(), 'comment-ids-'));
    try {
      const git = (args: string[], input?: string): string =>
        execFileSync('git', args, { cwd: root, encoding: 'utf8', input });
      git(['init', '-q']);
      writeFileSync(join(root, 'empty'), '');
      const blob = git(['hash-object', '-w', 'empty']).trim();
      // Index entries only: no file is on disk, and trackedTextFiles is given a reader that never reads.
      const index = Array.from(
        { length: 20_000 },
        (_, i) =>
          `100644 ${blob} 0\tsrc/${'x'.repeat(60)}-${String(i).padStart(5, '0')}.ts`,
      );
      git(['update-index', '--index-info'], `${index.join('\n')}\n`);
      expect(trackedTextFiles(root, undefined, () => '')).toHaveLength(20_000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
