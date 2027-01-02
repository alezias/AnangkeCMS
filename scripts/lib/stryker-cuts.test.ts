import { describe, expect, it } from 'vitest';
import { lineCountOf, type Mutant, shareLines } from './stryker-cuts.ts';

const mutant = (start: number, end = start): Mutant => ({
  mutatorName: 'BlockStatement',
  replacement: '{}',
  location: {
    start: { line: start, column: 1 },
    end: { line: end, column: 2 },
  },
});

describe('lineCountOf', () => {
  it.each([
    ['a\nb\n', 2],
    ['a\nb', 2],
    ['a\n\n', 2],
  ])('counts the lines of %j', (source, lines) => {
    expect(lineCountOf(source)).toBe(lines);
  });
});

describe('shareLines', () => {
  it('has no block for a file with no mutant', () => {
    expect(shareLines([], 10, 3)).toEqual([]);
  });

  it('gives about as many mutants to each block, and covers every line', () => {
    const mutants = [2, 3, 5, 6, 8, 9].map((line) => mutant(line));
    expect(shareLines(mutants, 10, 3)).toEqual([
      { from: 1, to: 4, mutants: 2 },
      { from: 5, to: 7, mutants: 2 },
      { from: 8, to: 10, mutants: 2 },
    ]);
  });

  it('counts a mutant that crosses a cut in each block it touches', () => {
    // The first one is the body of a function over the whole file.
    expect(
      shareLines([mutant(1, 10), mutant(2), mutant(6), mutant(7)], 10, 2),
    ).toEqual([
      { from: 1, to: 5, mutants: 2 },
      { from: 6, to: 10, mutants: 3 },
    ]);
  });

  it('makes fewer blocks when many mutants start on one line, and none without a mutant', () => {
    const mutants = [mutant(4), mutant(4), mutant(4), mutant(4), mutant(9)];
    expect(shareLines(mutants, 10, 4)).toEqual([
      { from: 1, to: 10, mutants: 5 },
    ]);
    expect(shareLines([mutant(4), mutant(9), mutant(9)], 10, 3)).toEqual([
      { from: 1, to: 8, mutants: 1 },
      { from: 9, to: 10, mutants: 2 },
    ]);
  });
});
