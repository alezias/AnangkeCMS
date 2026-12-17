import { describe, expect, it } from 'vitest';
import { megabytes, timingEnabled, timingLine } from './timing.ts';

describe('timingEnabled', () => {
  it('is on only when PREVIEW_DEV is exactly 1', () => {
    expect(timingEnabled({ PREVIEW_DEV: '1' })).toBe(true);
  });

  it.each([
    ['no PREVIEW_DEV', {}],
    ['0', { PREVIEW_DEV: '0' }],
    ['true', { PREVIEW_DEV: 'true' }],
    ['an empty value', { PREVIEW_DEV: '' }],
  ])('is off for %s', (_name, env) => {
    expect(timingEnabled(env)).toBe(false);
  });
});

describe('timingLine', () => {
  it('writes the step, its time in ms, then the fields that have a value, in order', () => {
    expect(
      timingLine('load', 412, {
        rss: 112,
        free: 3021,
        pid: undefined,
        mode: 'fresh',
        importMs: 380,
      }),
    ).toBe('[timing] load 412ms rss=112 free=3021 mode=fresh importMs=380');
  });

  it('writes only the step and its time when no field has a value', () => {
    expect(timingLine('bundle', 0, {})).toBe('[timing] bundle 0ms');
  });
});

describe('megabytes', () => {
  it.each([
    [0, 0],
    [1_048_576, 1],
    [1_572_863, 1],
    [1_572_864, 2],
  ])('turns %i bytes into %i MB, rounded', (bytes, mb) => {
    expect(megabytes(bytes)).toBe(mb);
  });
});
