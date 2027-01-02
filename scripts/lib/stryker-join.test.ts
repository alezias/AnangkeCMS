import { describe, expect, it } from 'vitest';
import type { Mutant } from './stryker-cuts.ts';
import {
  isMutant,
  joinMutants,
  type PartResult,
  type Reported,
} from './stryker-join.ts';
import { DIVISION_REASON } from './stryker-part-ignorer.ts';

const mutant = (line: number, replacement = '{}'): Mutant => ({
  mutatorName: 'BlockStatement',
  replacement,
  location: {
    start: { line, column: 1 },
    end: { line, column: 2 },
  },
});

const result = (
  of: Mutant,
  status: string,
  statusReason?: string,
): Reported => ({
  ...of,
  status,
  ...(statusReason === undefined ? {} : { statusReason }),
});

const left = (of: Mutant): Reported => result(of, 'Ignored', DIVISION_REASON);

// A planned mutant on line 1 and one on line 20, and two parts: lines 1 to 10 and 11 to 30.
const first = mutant(1);
const second = mutant(20);
const planned = [first, second];
const parts = (one: Reported[], two: Reported[]): PartResult[] => [
  { part: 1, ranges: [{ from: 1, to: 10 }], mutants: one },
  { part: 2, ranges: [{ from: 11, to: 30 }], mutants: two },
];
const join = (one: Reported[], two: Reported[]) =>
  joinMutants('a.ts', planned, parts(one, two));

describe('joinMutants', () => {
  it('takes the result of each mutant from the part that ran it', () => {
    expect(
      join(
        [result(first, 'Killed'), left(second)],
        [left(first), result(second, 'Survived')],
      ),
    ).toEqual({ counts: { detected: 1, valid: 2 }, failures: [] });
  });

  it.each([
    ['Killed', 'Survived', 1],
    ['Survived', 'Timeout', 1],
    ['NoCoverage', 'Survived', 0],
    ['CompileError', 'Killed', 1],
  ])('joins %s and %s of one mutant', (one, two, detected) => {
    expect(
      joinMutants(
        'a.ts',
        [mutant(10)],
        [
          {
            part: 1,
            ranges: [{ from: 1, to: 10 }],
            mutants: [result(mutant(10), one)],
          },
          {
            part: 2,
            ranges: [{ from: 10, to: 20 }],
            mutants: [result(mutant(10), two)],
          },
        ],
      ).counts,
    ).toEqual({ detected, valid: 1 });
  });

  it('fails for a mutant that every part left to another', () => {
    expect(
      join([result(first, 'Killed'), left(second)], [left(first), left(second)])
        .failures,
    ).toEqual([
      'a.ts: 1 of its 2 mutants have no result in any part, such as BlockStatement on line 20',
    ]);
  });

  it('fails for a report that misses a mutant of its part', () => {
    expect(
      join([result(first, 'Killed'), left(second)], [left(first)]).failures,
    ).toEqual([
      'a.ts: 1 of its 2 mutants have no result in any part, such as BlockStatement on line 20',
    ]);
  });

  it('takes no result from a pending mutant', () => {
    expect(
      join([result(first, 'Pending')], [result(second, 'Killed')]).failures,
    ).toHaveLength(1);
  });

  it('has a result in a mutant ignored for another reason, and does not count it', () => {
    const disabled = result(second, 'Ignored', 'Disabled by a comment');
    expect(
      join([result(first, 'Killed'), disabled], [left(first), disabled]),
    ).toEqual({ counts: { detected: 1, valid: 1 }, failures: [] });
  });

  it('fails for a part that ran what lies outside its lines', () => {
    expect(
      join(
        [result(first, 'Killed'), result(second, 'Killed')],
        [left(first), result(second, 'Killed')],
      ).failures,
    ).toEqual([
      'part 1 ran 1 mutant(s) of a.ts outside its lines: its share was not applied',
    ]);
  });

  it('does not count a mutant that the whole file does not have', () => {
    expect(
      join(
        [result(first, 'Killed'), result(mutant(2, ';'), 'Survived')],
        [result(second, 'Killed')],
      ),
    ).toEqual({ counts: { detected: 2, valid: 2 }, failures: [] });
  });

  it('tells two mutants that are alike apart by their order', () => {
    const twice = joinMutants(
      'a.ts',
      [first, first],
      [
        {
          part: 1,
          ranges: [{ from: 1, to: 10 }],
          mutants: [result(first, 'Killed')],
        },
      ],
    );
    expect(twice.failures).toHaveLength(1);
  });
});

describe('isMutant', () => {
  it('takes a mutator with its lines and columns', () => {
    expect(isMutant(first)).toBe(true);
  });

  it.each([
    null,
    'x',
    {},
    { mutatorName: 'a' },
    { mutatorName: 'a', location: null },
    { mutatorName: 'a', location: { start: { line: 1, column: 1 } } },
    { mutatorName: 'a', location: { start: {}, end: {} } },
  ])('refuses %j', (value) => {
    expect(isMutant(value)).toBe(false);
  });
});
