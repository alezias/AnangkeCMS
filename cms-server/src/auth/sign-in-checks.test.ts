import { describe, expect, it } from 'vitest';
import { CHECKS_MS, createChecksKeeper } from './sign-in-checks.ts';

const checksOf = (letter: string) => ({
  state: letter.repeat(43),
  nonce: 'n'.repeat(43),
  verifier: 'v'.repeat(43),
});

describe('createChecksKeeper', () => {
  it('opens its own cookie once', () => {
    const keeper = createChecksKeeper(() => 1000);
    const cookie = keeper.seal(checksOf('a'));
    expect(cookie).toBe(
      `601000.${'a'.repeat(43)}.${'n'.repeat(43)}.${'v'.repeat(43)}`,
    );
    expect(keeper.open(cookie)).toEqual(checksOf('a'));
    expect(keeper.open(cookie)).toBeUndefined();
    expect(keeper.open(keeper.seal(checksOf('b')))).toEqual(checksOf('b'));
  });

  it('opens one for 10 minutes', () => {
    const clock = { time: Date.parse('2026-03-01T00:00:00.000Z') };
    const keeper = createChecksKeeper(() => clock.time);
    const [early, late] = ['a', 'b'].map((text) => keeper.seal(checksOf(text)));
    clock.time += CHECKS_MS - 1;
    expect(CHECKS_MS).toBe(600_000);
    expect(keeper.open(early)).toEqual(checksOf('a'));
    clock.time += 1;
    expect(keeper.open(late)).toBeUndefined();
  });

  it('uses the real time', () => {
    const keeper = createChecksKeeper();
    const before = Date.now();
    const cookie = keeper.seal(checksOf('a'));
    const expires = Number(cookie.split('.')[0]);
    expect(expires).toBeGreaterThanOrEqual(before + CHECKS_MS);
    expect(expires).toBeLessThanOrEqual(Date.now() + CHECKS_MS);
    expect(keeper.open(cookie)).toEqual(checksOf('a'));
  });

  const [s, n, v] = ['s', 'n', 'v'].map((text) => text.repeat(43));
  it.each([
    undefined,
    '',
    'made-up',
    `9999.${s}.${n}`,
    `x9999.${s}.${n}.${v}`,
    `.${s}.${n}.${v}`,
    `9999.${s}x.${n}.${v}`,
    `9999.${s}.${n}x.${v}`,
    `9999.${s}.${n}.${v}x`,
    `9999.${s}.${n}.+${'v'.repeat(42)}`,
    `9999999999999999.${s}.${n}.${v}`,
  ])('opens nothing for %j', (cookie) => {
    expect(createChecksKeeper(() => 0).open(cookie)).toBeUndefined();
  });

  it('remembers the newest used ones only', () => {
    const keeper = createChecksKeeper(() => 0, 2);
    const cookies = ['a', 'b', 'c'].map((text) => keeper.seal(checksOf(text)));
    for (const cookie of cookies) expect(keeper.open(cookie)).toBeDefined();
    const [a, b, c] = cookies;
    expect(keeper.open(c)).toBeUndefined();
    expect(keeper.open(b)).toBeUndefined();
    expect(keeper.open(a)).toEqual(checksOf('a'));
  });
});
