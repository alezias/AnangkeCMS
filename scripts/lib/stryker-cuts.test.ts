import { describe, expect, it } from 'vitest';
import {
  cutBlocks,
  lineCountOf,
  mutantSpans,
  type Span,
} from './stryker-cuts.ts';

const span = (start: number, end = start): Span => ({ start, end });

describe('lineCountOf', () => {
  it.each([
    ['a\nb\n', 2],
    ['a\nb', 2],
    ['a\n\n', 2],
  ])('counts the lines of %j', (source, lines) => {
    expect(lineCountOf(source)).toBe(lines);
  });
});

describe('cutBlocks', () => {
  it('has no block for a file with no mutant', () => {
    expect(cutBlocks([], 10)).toEqual([]);
  });

  it('cuts before each mutant that no earlier one reaches, and covers every line', () => {
    expect(cutBlocks([span(7), span(2), span(2)], 10)).toEqual([
      { from: 1, to: 7, mutants: 2 },
      { from: 8, to: 10, mutants: 1 },
    ]);
  });

  it('never cuts through a mutant', () => {
    // The first one holds the two inside it and ends on line 6 (from 0), where the next begins.
    expect(
      cutBlocks([span(1, 6), span(2), span(4), span(6, 8), span(9)], 12),
    ).toEqual([
      { from: 1, to: 9, mutants: 4 },
      { from: 10, to: 12, mutants: 1 },
    ]);
  });
});

// The instrumenter takes some seconds to load.
describe('mutantSpans', { timeout: 60_000 }, () => {
  const source = [
    'export function one(a: number): number {',
    '  if (a > 1) {',
    '    return a + 1;',
    '  }',
    '  return a - 1;',
    '}',
    '',
    'export function two(b: boolean): string {',
    "  return b ? 'yes' : 'no';",
    '}',
    '',
  ].join('\n');

  const sorted = (spans: readonly Span[]): string[] =>
    spans.map(({ start, end }) => `${start}-${end}`).sort();

  it('has in the ranges of the blocks exactly the mutants of the whole file', async () => {
    const whole = await mutantSpans('a.ts', source);
    const blocks = cutBlocks(whole, lineCountOf(source));
    expect(blocks.map(({ from, to }) => [from, to])).toEqual([
      [1, 7],
      [8, 10],
    ]);
    const parts = await Promise.all(
      blocks.map((block) => mutantSpans('a.ts', source, [block])),
    );
    expect(parts.map((part) => part.length)).toEqual(
      blocks.map((block) => block.mutants),
    );
    expect(sorted(parts.flat())).toEqual(sorted(whole));
  });

  it('loses the mutant of a function body that a cut goes through', async () => {
    const whole = await mutantSpans('a.ts', source);
    const halves = await Promise.all(
      [
        { from: 1, to: 3 },
        { from: 4, to: 10 },
      ].map((range) => mutantSpans('a.ts', source, [range])),
    );
    const kept = sorted(halves.flat());
    expect(kept.length).toBeLessThan(whole.length);
    expect(kept).not.toContain('0-5');
    expect(sorted(whole)).toContain('0-5');
  });
});
