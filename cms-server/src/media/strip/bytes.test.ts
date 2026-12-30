import { describe, expect, it } from 'vitest';
import { counter, hasText, MAX_PARTS, take, Unparsable } from './bytes.ts';

describe('take', () => {
  it('returns the bytes asked for, up to the last one', () => {
    const data = Buffer.from('abcdef');
    expect(take(data, 2, 4).toString()).toBe('cdef');
    expect(take(data, 6, 0).length).toBe(0);
  });

  it('refuses to reach one byte past the end', () => {
    expect(() => take(Buffer.from('abcdef'), 2, 5)).toThrow(Unparsable);
  });
});

describe('hasText', () => {
  it('compares the bytes at the place given', () => {
    const data = Buffer.from('abcdef');
    expect(hasText(data, 2, 'cd')).toBe(true);
    expect(hasText(data, 1, 'cd')).toBe(false);
    expect(hasText(data, 5, 'fg')).toBe(false);
  });
});

describe('counter', () => {
  it('allows the most parts a file may have, and refuses one more', () => {
    const count = counter();
    for (let part = 0; part < MAX_PARTS; part += 1) count();
    expect(count).toThrow(Unparsable);
  });
});
