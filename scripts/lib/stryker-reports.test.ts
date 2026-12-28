import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findReports,
  loadCounts,
  missingReports,
  partFolder,
  readParts,
  readPlan,
  shardFailures,
  shardFolder,
  writePlan,
} from './stryker-reports.ts';

// Each test gets its own root, as a finished run leaves it: <root>/<group>/mutation/triage-<group>.json.
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'stryker-reports-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeReport(group: string, files: Record<string, string[]>): void {
  const folder = path.join(root, group, 'mutation');
  mkdirSync(folder, { recursive: true });
  const report = {
    files: Object.fromEntries(
      Object.entries(files).map(([file, statuses]) => [
        file,
        { mutants: statuses.map((status) => ({ status })) },
      ]),
    ),
  };
  writeFileSync(
    path.join(folder, `triage-${group}.json`),
    JSON.stringify(report),
  );
}

describe('findReports', () => {
  it('finds the group reports, and nothing else', () => {
    writeReport('serve', {
      'preview-render-server/src/serve/static.ts': ['Killed'],
    });
    writeFileSync(path.join(root, 'summary.json'), '{}');
    mkdirSync(path.join(root, 'serve', 'reports'), { recursive: true });
    writeFileSync(
      path.join(root, 'serve', 'reports', 'stryker-triage-serve.json'),
      '{}',
    );
    expect(findReports(root).map((found) => found.group)).toEqual(['serve']);
  });

  it('finds nothing in a folder that does not exist', () => {
    expect(findReports(path.join(root, 'missing'))).toEqual([]);
  });
});

describe('loadCounts', () => {
  it('merges the counts of every group and names the groups that reported', () => {
    writeReport('serve', {
      'preview-render-server/src/serve/static.ts': ['Killed', 'Survived'],
    });
    writeReport('protocol', {
      'preview-protocol/src/index.ts': ['Killed', 'Timeout'],
    });
    const loaded = loadCounts(root);
    expect(loaded.reported).toEqual(new Set(['protocol', 'serve']));
    expect(loaded.counts.get('preview-protocol/src/index.ts')).toEqual({
      detected: 2,
      valid: 2,
    });
    expect(
      loaded.counts.get('preview-render-server/src/serve/static.ts'),
    ).toEqual({ detected: 1, valid: 2 });
  });

  it('throws when one file is in two group reports', () => {
    writeReport('serve', {
      'preview-render-server/src/serve/static.ts': ['Killed'],
    });
    writeReport('preview', {
      'preview-render-server/src/serve/static.ts': ['Killed'],
    });
    expect(() => loadCounts(root)).toThrow(
      'preview-render-server/src/serve/static.ts is in two group reports',
    );
  });
});

describe('readPlan and writePlan', () => {
  it('reads back the plan that was written', () => {
    const file = writePlan(root, {
      base: 'origin/main',
      mergeBase: 'abc',
      groups: { protocol: ['preview-protocol/src/index.ts'] },
      dropped: ['DOCS/x.md'],
    });
    expect(readPlan(file)).toEqual({
      groups: { protocol: ['preview-protocol/src/index.ts'] },
      dropped: ['DOCS/x.md'],
    });
  });

  it('throws for a file that is not a plan', () => {
    const file = path.join(root, 'plan.json');
    writeFileSync(
      file,
      JSON.stringify({ groups: { protocol: 'index.ts' }, dropped: [] }),
    );
    expect(() => readPlan(file)).toThrow(
      `${file}: group protocol has no file list`,
    );
  });

  it('says to run stryker-changed first when there is no plan', () => {
    expect(() => readPlan(path.join(root, 'plan.json'))).toThrow(
      'run scripts/stryker-changed.ts first',
    );
  });
});

describe('a run in parts', () => {
  const parts = [
    { id: 1, groups: { protocol: ['a.ts'] } },
    { id: 2, groups: { protocol: ['b.ts'], contract: ['c.ts'] } },
  ];

  it('counts the files of one group from two parts', () => {
    for (const [id, file] of [
      [1, 'a.ts'],
      [2, 'b.ts'],
    ] as const) {
      const folder = path.join(partFolder(root, id), 'protocol', 'mutation');
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        path.join(folder, 'triage-protocol.json'),
        JSON.stringify({
          files: { [file]: { mutants: [{ status: 'Killed' }] } },
        }),
      );
    }
    expect([...loadCounts(root).counts.keys()].sort()).toEqual([
      'a.ts',
      'b.ts',
    ]);
    // The report of part 1 does not stand for the group of part 2.
    rmSync(partFolder(root, 2), { recursive: true });
    expect(missingReports(root, parts)).toEqual([
      'no Stryker report for group protocol of part 2: the run did not finish',
      'no Stryker report for group contract of part 2: the run did not finish',
    ]);
  });

  it('reads the parts file, and knows a run without one', () => {
    const file = path.join(root, 'parts.json');
    expect(readParts(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify(parts));
    expect(readParts(file)).toEqual(parts);
  });
});

describe('a split group of a full run', () => {
  const group = 'cms-editor-app';
  const files = ['a.ts', 'b.ts', 'c.ts'];

  // What one shard leaves: the files it was given, and its report.
  function writeShard(shard: number, given: string[], report = true): void {
    const folder = shardFolder(root, group, shard);
    writePlan(folder, {
      base: 'origin/main',
      mergeBase: undefined,
      groups: { [group]: given },
      dropped: [],
    });
    if (!report) return;
    mkdirSync(path.join(folder, group, 'mutation'), { recursive: true });
    writeFileSync(
      path.join(folder, group, 'mutation', `triage-${group}.json`),
      JSON.stringify({ files: {} }),
    );
  }

  it('passes when every shard reported and each file is in one', () => {
    writeShard(1, ['a.ts', 'c.ts']);
    writeShard(2, ['b.ts']);
    expect(shardFailures(root, group, 2, files)).toEqual([]);
  });

  it('fails for a shard with no report', () => {
    writeShard(1, ['a.ts', 'c.ts']);
    writeShard(2, ['b.ts'], false);
    expect(shardFailures(root, group, 2, files)).toEqual([
      'no Stryker report for group cms-editor-app of shard 2: the run did not finish',
    ]);
  });

  it('fails for a shard that left nothing, and for its files', () => {
    writeShard(1, ['a.ts', 'c.ts']);
    expect(shardFailures(root, group, 2, files)).toEqual([
      'no Stryker report for group cms-editor-app of shard 2: the run did not finish',
      'b.ts is in 0 shards of group cms-editor-app, not in 1',
    ]);
  });

  it('fails for a file in two shards, in none, or not of the group', () => {
    writeShard(1, ['a.ts', 'x.ts']);
    writeShard(2, ['a.ts', 'b.ts']);
    expect(shardFailures(root, group, 2, files)).toEqual([
      'a.ts is in 2 shards of group cms-editor-app, not in 1',
      'c.ts is in 0 shards of group cms-editor-app, not in 1',
      'x.ts is in a shard but not in group cms-editor-app',
    ]);
  });
});
