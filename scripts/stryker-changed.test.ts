import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARDS } from './lib/stryker-parts.ts';
import { GROUP_NAMES, type Plan } from './lib/stryker-plan.ts';
import {
  computePlan,
  parseOptions,
  runGroups,
  strykerArguments,
  TOOL_PATHS,
} from './stryker-changed.ts';

type Planned = Plan & { base: string; mergeBase: string | undefined };

// A plan as runGroups reads it: the groups, plus the base and merge base the plan file records.
function planOf(groups: Record<string, string[]>): Planned {
  return { groups, dropped: [], base: 'origin/main', mergeBase: 'abc1234' };
}

// A runner stub: each call returns the next status (an exhausted list returns 0) and is recorded.
function stubRunner(statuses: (number | null)[]): {
  run: (group: string, files: readonly string[]) => number | null;
  calls: [string, string[]][];
} {
  const calls: [string, string[]][] = [];
  return {
    calls,
    run: (group, files) => {
      calls.push([group, [...files]]);
      const next = statuses.shift();
      return next === undefined ? 0 : next;
    },
  };
}

// A replan stub that returns the given plans in order, and throws when asked for more than the test expects.
function plansInOrder(plans: Planned[]): () => Planned {
  return () => {
    const next = plans.shift();
    if (next === undefined)
      throw new Error('replan was called more often than the test expects');
    return next;
  };
}

describe('strykerArguments', () => {
  it('mutates whole files', () => {
    expect(strykerArguments(['a.ts', 'b.ts'])).toEqual([
      '--mutate',
      'a.ts,b.ts',
    ]);
  });

  it('mutates a divided file once and whole, and gives the lines of the part', () => {
    expect(strykerArguments(['a.ts:1-9', 'a.ts:30-40', 'b.ts'])).toEqual([
      '--mutate',
      'a.ts,b.ts',
      '--part-lines',
      '{"a.ts":[[1,9],[30,40]]}',
    ]);
  });
});

describe('TOOL_PATHS', () => {
  it.each([
    'scripts/lib/stryker-part-ignorer.ts',
    'scripts/lib/stryker-cuts.ts',
    'scripts/lib/stryker-parts.ts',
    'scripts/lib/stryker-join.ts',
    'scripts/stryker-run.mjs',
  ])('has %s, so a change of it makes another reuse key', (file) => {
    expect(
      TOOL_PATHS.some((path) => file === path || file.startsWith(`${path}/`)),
    ).toBe(true);
  });
});

describe('parseOptions', () => {
  it('plans the changed files against origin/main by default', () => {
    expect(parseOptions([])).toEqual({
      base: 'origin/main',
      run: false,
      all: false,
      group: undefined,
      split: false,
      part: undefined,
      shard: undefined,
    });
  });

  it('reads --run, --base, and --all with --group', () => {
    expect(parseOptions(['--run', '--base', 'origin/wave-6'])).toEqual({
      base: 'origin/wave-6',
      run: true,
      all: false,
      group: undefined,
      split: false,
      part: undefined,
      shard: undefined,
    });
    expect(parseOptions(['--all', '--group', 'protocol', '--run'])).toEqual({
      base: 'origin/main',
      run: true,
      all: true,
      group: 'protocol',
      split: false,
      part: undefined,
      shard: undefined,
    });
  });

  it('reads --split, and --part with --run', () => {
    expect(parseOptions(['--split'])).toMatchObject({ split: true });
    expect(parseOptions(['--part', '2', '--run'])).toMatchObject({
      run: true,
      part: 2,
    });
  });

  it('reads --shard with a split group', () => {
    expect(
      parseOptions([
        '--all',
        '--group',
        'cms-editor-app',
        '--shard',
        '4',
        '--run',
      ]),
    ).toMatchObject({ group: 'cms-editor-app', shard: 4, run: true });
  });

  it.each([
    [['--base'], '--base needs a value'],
    [
      ['--shard', '1'],
      '--shard needs --group, one of renderer, cms-server, cms-editor-app',
    ],
    [
      ['--all', '--group', 'protocol', '--shard', '1'],
      '--shard needs --group, one of renderer, cms-server, cms-editor-app',
    ],
    [
      ['--all', '--group', 'cms-editor-app', '--shard', '5'],
      '--shard must be from 1 to 4',
    ],
    [['--shard', '0'], '--shard must be a number from 1'],
    [['--split', '--run'], '--split goes with --base only'],
    [['--part', '2'], '--part needs --run, and no --all'],
    [['--part', '0', '--run'], '--part must be a number from 1'],
    [['--frobnicate'], 'unknown option: --frobnicate'],
    [
      ['--group', 'protocol', '--run'],
      '--group needs --all (a shard covers every file of its group)',
    ],
    [
      ['--all', '--group', 'sample-site'],
      '--group must be one of serve, preview, renderer, protocol, contract, cms-contract, cms-preview, cms-save, cms-documents, cms-git-ops, cms-git, cms-codecs, cms-server, cms-editor, cms-editor-app',
    ],
  ])('rejects %j', (args, message) => {
    expect(() => parseOptions(args)).toThrow(message);
  });
});

describe('computePlan of a split group', () => {
  it.each([...SHARDS])(
    'gives each file of %s to exactly one shard',
    (group, shards) => {
      const filesOf = (args: string[]): string[] =>
        computePlan(parseOptions(['--all', '--group', group, ...args])).groups[
          group
        ] ?? [];
      const perShard = Array.from({ length: shards }, (_, index) =>
        filesOf(['--shard', String(index + 1)]),
      );
      for (const files of perShard) expect(files.length).toBeGreaterThan(0);
      // Sorted, not de-duplicated: a file in two shards makes the lists differ.
      expect(perShard.flat().sort()).toEqual(filesOf([]).sort());
    },
    // Each plan lists and reads every source file of the repository.
    60_000,
  );
});

describe('the matrix of mutation-full.yml', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/mutation-full.yml', import.meta.url),
    'utf8',
  );

  it('has one job per shard of each split group', () => {
    const listed = [
      ...workflow.matchAll(/- \{ group: ([\w-]+), shard: (\d+), of: (\d+) \}/g),
    ].map(([, group, shard, of]) => `${group} ${shard} of ${of}`);
    const expected = [...SHARDS].flatMap(([group, shards]) =>
      Array.from(
        { length: shards },
        (_, index) => `${group} ${index + 1} of ${shards}`,
      ),
    );
    expect(listed.sort()).toEqual(expected.sort());
  });

  it('runs every other group as one job, and no split group as one', () => {
    const list = /group:\s*\[([^\]]*)\]/.exec(workflow)?.[1] ?? '';
    const whole = list
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    expect(whole.sort()).toEqual(
      GROUP_NAMES.filter((name) => !SHARDS.has(name)).sort(),
    );
  });
});

describe('runGroups', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'stryker-changed-'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('runs each group once, in plan order, and writes the plan file', () => {
    const first = planOf({ a: ['x.ts'], b: ['y.ts'] });
    const runner = stubRunner([0, 0]);
    const clear = vi.fn();
    const replan = vi.fn(() => planOf({}));
    const result = runGroups(first, { root, clear, replan }, runner.run);
    expect(result.code).toBe(0);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['b', ['y.ts']],
    ]);
    expect(replan).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'))).toEqual(
      first,
    );
  });

  it('runs the group that exited 75 once more when the plan is the same', () => {
    const first = planOf({ a: ['x.ts'], b: ['y.ts'] });
    const runner = stubRunner([75, 0, 0]);
    const clear = vi.fn();
    const replan = vi.fn(() => planOf({ a: ['x.ts'], b: ['y.ts'] }));
    const result = runGroups(first, { root, clear, replan }, runner.run);
    expect(result.code).toBe(0);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['a', ['x.ts']],
      ['b', ['y.ts']],
    ]);
    expect(replan).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(
      'stryker-changed: the plan is the same, so group a runs once more',
    );
  });

  it('runs the new plan from the start, and writes its plan file, when the plan changed', () => {
    const first = planOf({ a: ['x.ts'], b: ['y.ts'] });
    const next = planOf({ a: ['x.ts', 'z.ts'], b: ['y.ts'] });
    const runner = stubRunner([75, 0, 0]);
    const clear = vi.fn();
    const result = runGroups(
      first,
      { root, clear, replan: plansInOrder([next]) },
      runner.run,
    );
    expect(result.code).toBe(0);
    expect(result.plan).toEqual(next);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['a', ['x.ts', 'z.ts']],
      ['b', ['y.ts']],
    ]);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'))).toEqual(
      next,
    );
    expect(console.log).toHaveBeenCalledWith(
      'stryker-changed: changes: a: added z.ts',
    );
  });

  it('does not run a group that the new plan no longer has', () => {
    const first = planOf({ a: ['x.ts'], b: ['y.ts'] });
    const next = planOf({ a: ['x.ts'] });
    const runner = stubRunner([0, 75, 0]);
    const result = runGroups(
      first,
      { root, clear: vi.fn(), replan: plansInOrder([next]) },
      runner.run,
    );
    expect(result.code).toBe(0);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['b', ['y.ts']],
      ['a', ['x.ts']],
    ]);
    expect(JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'))).toEqual(
      next,
    );
    expect(console.log).toHaveBeenCalledWith(
      'stryker-changed: changes: b: removed y.ts',
    );
  });

  it('runs a group that the new plan adds', () => {
    const first = planOf({ a: ['x.ts'] });
    const next = planOf({ a: ['x.ts'], c: ['w.ts'] });
    const runner = stubRunner([75, 0, 0]);
    const result = runGroups(
      first,
      { root, clear: vi.fn(), replan: plansInOrder([next]) },
      runner.run,
    );
    expect(result.code).toBe(0);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['a', ['x.ts']],
      ['c', ['w.ts']],
    ]);
  });

  it('stops when a second 75 comes and the plan is the same', () => {
    const first = planOf({ a: ['x.ts'] });
    const runner = stubRunner([75, 75]);
    const replan = vi.fn(() => planOf({ a: ['x.ts'] }));
    const result = runGroups(
      first,
      { root, clear: vi.fn(), replan },
      runner.run,
    );
    expect(result.code).toBe(75);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['a', ['x.ts']],
    ]);
    expect(console.error).toHaveBeenCalledWith(
      'stryker-changed: the main checkout changed a second time, during group a; the run stops (the plan is the same)',
    );
  });

  it('names what changed when a second 75 comes after a changed plan', () => {
    const first = planOf({ a: ['x.ts'] });
    const second = planOf({ a: ['x.ts'], c: ['q.ts'] });
    const third = planOf({ a: ['x.ts'], c: ['q.ts', 'r.ts'] });
    const runner = stubRunner([75, 0, 75]);
    const result = runGroups(
      first,
      { root, clear: vi.fn(), replan: plansInOrder([second, third]) },
      runner.run,
    );
    expect(result.code).toBe(75);
    expect(runner.calls).toEqual([
      ['a', ['x.ts']],
      ['a', ['x.ts']],
      ['c', ['q.ts']],
    ]);
    expect(console.error).toHaveBeenCalledWith(
      'stryker-changed: the main checkout changed a second time, during group c; the run stops (the plan changed: c: added r.ts)',
    );
  });

  it('runs nothing and exits 0 when the new plan has no groups', () => {
    const first = planOf({ a: ['x.ts'] });
    const next = planOf({});
    const runner = stubRunner([75]);
    const result = runGroups(
      first,
      { root, clear: vi.fn(), replan: plansInOrder([next]) },
      runner.run,
    );
    expect(result.code).toBe(0);
    expect(result.plan).toEqual(next);
    expect(runner.calls).toEqual([['a', ['x.ts']]]);
  });

  it.each([
    { status: 1, reason: 'exit 1', code: 1 },
    { status: 2, reason: 'exit 2', code: 2 },
    { status: null, reason: 'exit signal', code: 1 },
  ])('does not retry a failure with $reason', ({ status, reason, code }) => {
    const first = planOf({ a: ['x.ts'], b: ['y.ts'] });
    const runner = stubRunner([status]);
    const clear = vi.fn();
    const replan = vi.fn(() => planOf({}));
    const result = runGroups(first, { root, clear, replan }, runner.run);
    expect(result.code).toBe(code);
    expect(runner.calls).toEqual([['a', ['x.ts']]]);
    expect(replan).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      `stryker-changed: group a failed (${reason})`,
    );
  });

  it('exits with the failure of the real runner for a group with no Stryker config', () => {
    const result = runGroups(
      planOf({ nope: ['scripts/lib/stryker-plan.ts'] }),
      {
        root,
        clear: vi.fn(),
        replan: vi.fn(() => planOf({})),
      },
    );
    expect(result.code).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      'stryker-changed: group nope failed (exit 1)',
    );
  });
});
