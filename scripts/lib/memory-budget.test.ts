import { describe, expect, it } from 'vitest';
import { judgeMemory, READ_EVERY, SAVES, summaryOf } from './memory-budget.ts';

/** A reading after every READ_EVERY saves, each the value `at` gives for its number of saves. */
function readings(at: (saves: number) => number): Map<number, number> {
  const all = new Map<number, number>();
  for (let saves = READ_EVERY; saves <= SAVES; saves += READ_EVERY)
    all.set(saves, at(saves));
  return all;
}

describe('judgeMemory', () => {
  it('passes a server that has stopped growing, however much it grew before', () => {
    const verdict = judgeMemory(
      readings((saves) => (saves < 60 ? 100 + saves : 155)),
    );
    expect(verdict).toEqual({
      earlyMb: 155,
      lateMb: 155,
      growthMb: 0,
      failures: [],
    });
  });

  it('allows a growth of the limit and fails one above it', () => {
    const grown = (mb: number) =>
      judgeMemory(readings((saves) => (saves === 190 ? 155 + mb : 155)));
    expect(grown(15).failures).toEqual([]);
    expect(grown(15.5).failures).toEqual([
      'commit charge grew 15.5 MB from saves 60 to 100 to saves 160 to 200, over the 15 MB limit',
    ]);
  });

  it('gives the same result when readings of a window drop', () => {
    const leaking = (saves: number) => 100 + saves / 4;
    const whole = judgeMemory(readings(leaking));
    for (const dropped of [
      [60, 70, 80, 90],
      [160, 170, 180, 190],
    ]) {
      const verdict = judgeMemory(
        readings((saves) => (dropped.includes(saves) ? 98 : leaking(saves))),
      );
      expect(verdict).toEqual(whole);
    }
    // The last reading of a window is its highest when memory only grows; a drop there leaves the one before it.
    const lastDropped = judgeMemory(
      readings((saves) => (saves === 200 ? 98 : leaking(saves))),
    );
    expect(lastDropped.failures).toHaveLength(1);
  });

  it('fails a server over the ceiling at the end, also when the last reading dropped', () => {
    const verdict = judgeMemory(
      readings((saves) => (saves === 200 ? 100 : 451)),
    );
    expect(verdict.failures).toEqual([
      'commit charge 451.0 MB at saves 160 to 200 is over the 450 MB ceiling',
    ]);
    expect(judgeMemory(readings(() => 450)).failures).toEqual([]);
  });

  it('refuses a run that lacks a reading of a window', () => {
    const short = readings(() => 100);
    short.delete(80);
    expect(() => judgeMemory(short)).toThrow('no commit charge after 80 saves');
  });
});

describe('summaryOf', () => {
  it('names both windows, their highest readings and the limits', () => {
    expect(
      summaryOf(
        judgeMemory(readings((saves) => (saves < 150 ? 153.1 : 154.8))),
      ),
    ).toBe(
      'highest commit charge: 153.1 MB at saves 60 to 100, 154.8 MB at saves 160 to 200; growth 1.7 MB (limit 15 MB), ceiling 450 MB',
    );
  });
});
