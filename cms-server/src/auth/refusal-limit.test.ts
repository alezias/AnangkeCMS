import { describe, expect, it } from 'vitest';
import { createRefusalLimit } from './refusal-limit.ts';

describe('createRefusalLimit', () => {
  it('allows so many a minute, and as many again in the next one', () => {
    const clock = { time: 0 };
    const limit = createRefusalLimit(() => clock.time, 2);
    const three = () => [limit.allow(), limit.allow(), limit.allow()];
    expect(three()).toEqual([true, true, false]);
    clock.time = 59_999;
    expect(limit.allow()).toBe(false);
    clock.time = 60_000;
    expect(three()).toEqual([true, true, false]);
  });

  it('allows 30 by default, on the real clock', () => {
    const limit = createRefusalLimit();
    const allowed = Array.from({ length: 31 }, () => limit.allow());
    expect(allowed.filter(Boolean)).toHaveLength(30);
    expect(allowed.at(-1)).toBe(false);
  });
});
