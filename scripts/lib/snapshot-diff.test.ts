import { describe, expect, it } from 'vitest';
import {
  compareSnapshots,
  describeChange,
  type Snapshot,
} from './snapshot-diff.ts';

// A fresh snapshot for each case, with the given fields replaced.
function snapshotOf(overrides: Snapshot = {}): Snapshot {
  return {
    branch: 'main',
    head: 'aaa',
    refs: 'refs/heads/main aaa',
    hooksPath: '',
    localConfig: 'core.bare=false',
    nodeModules: 'astro',
    ...overrides,
  };
}

describe('compareSnapshots', () => {
  it('finds nothing when nothing changed', () => {
    expect(compareSnapshots(snapshotOf(), snapshotOf())).toEqual({
      fatal: [],
      notes: [],
    });
  });

  it('treats a ref that was added as a note, not a failure', () => {
    const after = snapshotOf({
      refs: 'refs/heads/main aaa\nrefs/heads/task/1 bbb',
    });
    expect(compareSnapshots(snapshotOf(), after)).toEqual({
      fatal: [],
      notes: ['refs: added refs/heads/task/1 bbb'],
    });
  });

  it('treats a ref that was removed as a note, not a failure', () => {
    const before = snapshotOf({
      refs: 'refs/heads/main aaa\nrefs/heads/old ccc',
    });
    expect(compareSnapshots(before, snapshotOf())).toEqual({
      fatal: [],
      notes: ['refs: removed refs/heads/old ccc'],
    });
  });

  it('treats a ref that moved to another commit as a note', () => {
    const after = snapshotOf({ refs: 'refs/heads/main bbb' });
    expect(compareSnapshots(snapshotOf(), after)).toEqual({
      fatal: [],
      notes: ['refs: refs/heads/main aaa -> refs/heads/main bbb'],
    });
  });

  it.each([
    ['branch', 'dev', 'branch: main -> dev'],
    ['head', 'bbb', 'head: aaa -> bbb'],
    ['hooksPath', '.githooks', 'hooksPath: (empty) -> .githooks'],
    [
      'localConfig',
      'core.bare=false\ncore.hooksPath=x',
      'localConfig: added core.hooksPath=x',
    ],
    ['nodeModules', '', 'nodeModules: astro -> (empty)'],
  ])('treats a change of %s as fatal and names it', (field, value, message) => {
    const after = snapshotOf({ [field]: value });
    expect(compareSnapshots(snapshotOf(), after)).toEqual({
      fatal: [message],
      notes: [],
    });
  });

  it('keeps checking after a note, so a fatal change later in the snapshot is still reported', () => {
    const after = snapshotOf({
      refs: 'refs/heads/main aaa\nrefs/heads/x ccc',
      nodeModules: '',
    });
    expect(compareSnapshots(snapshotOf(), after)).toEqual({
      fatal: ['nodeModules: astro -> (empty)'],
      notes: ['refs: added refs/heads/x ccc'],
    });
  });

  it('treats a field the after snapshot lacks as an empty value', () => {
    const after: Snapshot = {
      head: 'aaa',
      refs: 'refs/heads/main aaa',
      hooksPath: '',
      localConfig: 'core.bare=false',
      nodeModules: 'astro',
    };
    expect(compareSnapshots(snapshotOf(), after)).toEqual({
      fatal: ['branch: main -> (empty)'],
      notes: [],
    });
  });
});

describe('describeChange', () => {
  it('shows the old and the new value of a single line', () => {
    expect(describeChange('branch', 'main', 'dev')).toBe('branch: main -> dev');
  });

  it.each([
    ['', 'new', 'x: (empty) -> new'],
    ['old', '', 'x: old -> (empty)'],
  ])(
    'shows (empty) for an empty single value: %j to %j',
    (before, after, message) => {
      expect(describeChange('x', before, after)).toBe(message);
    },
  );

  it('lists the added lines, then the removed lines', () => {
    expect(describeChange('refs', 'a\nb', 'b\nc')).toBe(
      'refs: added c, removed a',
    );
  });

  it('lists only the added lines when no line was removed', () => {
    expect(describeChange('x', 'a', 'a\nb')).toBe('x: added b');
  });

  it('lists only the removed lines when no line was added', () => {
    expect(describeChange('x', 'a\nb', 'a')).toBe('x: removed b');
  });

  it('reads an empty side of a list as no lines', () => {
    expect(describeChange('nodeModules', '', 'a\nb')).toBe(
      'nodeModules: added a; b',
    );
  });

  it('shows both kinds of change when a list loses lines and gains one', () => {
    expect(describeChange('x', 'a\nb', 'c')).toBe('x: added c, removed a; b');
  });

  it('shows up to three lines of a change and counts the rest', () => {
    expect(describeChange('refs', 'a\nb', 'b\nc\nd\ne\nf')).toBe(
      'refs: added c; d; e; and 1 more, removed a',
    );
  });

  it.each([
    [3, 'x: added b1; b2; b3'],
    [4, 'x: added b1; b2; b3; and 1 more'],
    [5, 'x: added b1; b2; b3; and 2 more'],
  ])('shows %i added lines as three and a count', (count, message) => {
    const added = Array.from({ length: count }, (_, index) => `b${index + 1}`);
    expect(describeChange('x', 'a', ['a', ...added].join('\n'))).toBe(message);
  });

  it('says a list that only changed its order was reordered', () => {
    expect(describeChange('localConfig', 'a\nb', 'b\na')).toBe(
      'localConfig: reordered',
    );
  });
});
