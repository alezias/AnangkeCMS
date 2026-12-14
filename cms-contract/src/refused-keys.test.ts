import { describe, expect, it } from 'vitest';
import { isRefusedKey } from './refused-keys.ts';

describe('isRefusedKey', () => {
  it('refuses the keys that could change a prototype or call one, and no other', () => {
    expect(
      ['__proto__', 'constructor', 'toString'].map((key) => isRefusedKey(key)),
    ).toStrictEqual([true, true, true]);
    expect(
      ['title', 'valueOf', 'hasOwnProperty', ''].map((key) =>
        isRefusedKey(key),
      ),
    ).toStrictEqual([false, false, false, false]);
  });
});
