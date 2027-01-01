import { describe, expect, it } from 'vitest';
import {
  isDocs,
  keyFiles,
  MAX_PARTS,
  type Part,
  parseParts,
  reuseKey,
  SHARDS,
  splitPlan,
  splitShards,
} from './stryker-parts.ts';

const KB = 1024;

/** A plan and the size of each of its files, in KB. */
function split(
  groups: Record<string, Record<string, number>>,
  fixed?: number,
): Part[] {
  const sizes = new Map(Object.values(groups).flatMap(Object.entries));
  return splitPlan(
    {
      groups: Object.fromEntries(
        Object.entries(groups).map(([name, files]) => [
          name,
          Object.keys(files),
        ]),
      ),
      dropped: [],
    },
    (file) => (sizes.get(file) ?? 0) * KB,
    fixed,
  );
}

const filesOf = (parts: readonly Part[]): string[] =>
  parts.flatMap((part) => Object.values(part.groups).flat()).sort();

describe('splitPlan', () => {
  it('makes no part of an empty plan', () => {
    expect(split({})).toEqual([]);
  });

  it('keeps a small change in one part, all its groups together', () => {
    expect(split({ protocol: { a: 4 }, contract: { b: 4, c: 2 } })).toEqual([
      { id: 1, groups: { protocol: ['a'], contract: ['b', 'c'] } },
    ]);
  });

  it('gives a slow file its own part and shares the rest', () => {
    const parts = split({
      'cms-git-ops': { ops: 37 },
      'cms-save': { undo: 18, guard: 11 },
    });
    expect(parts.map((part) => part.groups)).toContainEqual({
      'cms-git-ops': ['ops'],
    });
    expect(filesOf(parts)).toEqual(['guard', 'ops', 'undo']);
  });

  it('splits one large group by file, and has each file once', () => {
    const files = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [`f${index}`, 10]),
    );
    const parts = split({ 'cms-server': files });
    expect(parts).toHaveLength(MAX_PARTS);
    expect(parts.map((part) => part.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(filesOf(parts)).toEqual(Object.keys(files).sort());
    for (const part of parts)
      expect(part.groups['cms-server']?.length).toBeLessThanOrEqual(7);
  });

  it('never makes more parts than files', () => {
    expect(split({ 'cms-git': { huge: 500 } })).toHaveLength(1);
    expect(split({ 'cms-git': { huge: 500 } }, 4)).toHaveLength(1);
  });

  it('makes the number of parts asked for, balanced by size', () => {
    const sizes = { a: 50, b: 40, c: 30, d: 20, e: 10, f: 10 };
    expect(
      split({ 'cms-editor-app': sizes }, 4).map((part) => part.groups),
    ).toEqual([
      { 'cms-editor-app': ['a'] },
      { 'cms-editor-app': ['b'] },
      { 'cms-editor-app': ['c', 'f'] },
      { 'cms-editor-app': ['d', 'e'] },
    ]);
  });
});

describe('splitShards', () => {
  const shardsOf = (
    group: string,
    sizes: Record<string, number>,
  ): (string[] | undefined)[] =>
    splitShards(
      { groups: { [group]: Object.keys(sizes) }, dropped: [] },
      group,
      (file) => (sizes[file] ?? 0) * KB,
    ).map((part) => part.groups[group]);

  it('keeps the three slowest files of cms-server apart, whatever their size', () => {
    const slow = [
      'cms-server/src/fs/read-inside.ts',
      'cms-server/src/http/app.ts',
      'cms-server/src/run.ts',
    ];
    const shards = shardsOf('cms-server', {
      ...Object.fromEntries(slow.map((file) => [file, 1])),
      'cms-server/src/large-a.ts': 40,
      'cms-server/src/large-b.ts': 40,
      'cms-server/src/large-c.ts': 40,
    });
    expect(shards).toHaveLength(SHARDS.get('cms-server') ?? 0);
    for (const file of slow)
      expect(
        shards
          .filter((files) => files?.includes(file))
          .map((files) => files?.filter((name) => slow.includes(name))),
      ).toEqual([[file]]);
  });

  it('counts a cms-server file with no measured time by its size', () => {
    // 100 KB at 6 seconds is less than the 1116 seconds measured for app.ts, and 200 KB is more.
    const app = 'cms-server/src/http/app.ts';
    expect(shardsOf('cms-server', { [app]: 1, a: 100, b: 90 })).toEqual([
      [app],
      ['a'],
      ['b'],
    ]);
    expect(shardsOf('cms-server', { [app]: 1, a: 200, b: 90 })).toEqual([
      ['a'],
      [app],
      ['b'],
    ]);
  });

  it('gives the renderer two shards, its slowest file against the rest', () => {
    const probe = 'preview-render-server/src/client/probe.ts';
    expect(shardsOf('renderer', { [probe]: 1, a: 300, b: 200 })).toEqual([
      [probe],
      ['a', 'b'],
    ]);
  });

  it('puts the slowest file of the editor in a shard of its own', () => {
    const form = 'cms-editor/src/ui/document-form.tsx';
    const shards = shardsOf('cms-editor-app', {
      [form]: 1,
      a: 100,
      b: 100,
      c: 100,
      d: 100,
      e: 100,
      f: 100,
    });
    expect(shards).toContainEqual([form]);
  });

  it('balances files with no measured time by size', () => {
    expect(
      shardsOf('cms-editor-app', { a: 50, b: 40, c: 30, d: 20, e: 10, f: 10 }),
    ).toEqual([['a'], ['b'], ['c', 'f'], ['d', 'e']]);
  });
});

describe('parseParts', () => {
  it('reads what splitPlan made', () => {
    const parts = split({ protocol: { a: 4 } });
    expect(parseParts(JSON.parse(JSON.stringify(parts)))).toEqual(parts);
  });

  it.each([[{}], [[1]], [[{ id: 1 }]], [[{ id: 1, groups: { a: 'b' } }]]])(
    'refuses %j',
    (value) => {
      expect(() => parseParts(value)).toThrow();
    },
  );
});

describe('reuseKey', () => {
  const tools = [{ path: 'tooling', object: 't1' }];
  const change = [
    { path: 'cms-server/src/a.ts', object: '1' },
    { path: 'cms-server/src/a.test.ts', object: '2' },
  ];
  const key = reuseKey(change, tools);

  it('is the same for the same files in another order, and after a change of docs', () => {
    expect(
      reuseKey(
        [...change, { path: 'docs/a.md', object: '3' }].reverse(),
        tools,
      ),
    ).toBe(key);
  });

  it.each([
    ['a file changed', [{ ...change[0], object: '9' }, change[1]], tools],
    ['a file was added', [...change, { path: 'x.ts', object: '1' }], tools],
    ['a file left the change', [change[0]], tools],
    ['a tool changed', change, [{ path: 'tooling', object: 't2' }]],
  ])('changes when %s', (_, changed, used) => {
    expect(reuseKey(changed as typeof change, used)).not.toBe(key);
  });

  it('takes Markdown that a test or a site reads for code', () => {
    const content = [
      'a.ts',
      'cms-server/test/fixtures/markdown/blog/blog-1.md',
      'sample-site/src/content/blog/blog-1.md',
      'cms-server/src/README.md',
    ];
    expect(content.filter(isDocs)).toEqual([]);
  });

  it('knows documentation by its place', () => {
    const docs = [
      'docs/x.png',
      'internal/a/b.md',
      'README.md',
      'cms-server/README.md',
    ];
    expect(docs.filter(isDocs)).toEqual(docs);
  });
});

describe('keyFiles', () => {
  it('adds the source that a change of a test alone mutates', () => {
    expect(keyFiles(['a/src/b.test.ts'], ['a/src/b.ts'])).toEqual([
      'a/src/b.test.ts',
      'a/src/b.ts',
    ]);
  });

  it('adds the test next to a changed source', () => {
    expect(keyFiles(['a/src/b.tsx', 'c.json'], ['a/src/b.tsx'])).toEqual([
      'a/src/b.tsx',
      'c.json',
      'a/src/b.test.tsx',
    ]);
  });
});
