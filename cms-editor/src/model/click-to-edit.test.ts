import { describe, expect, it } from 'vitest';
import {
  CLICK_TO_EDIT_KEY,
  readClickToEdit,
  type SettingStorage,
  writeClickToEdit,
} from './click-to-edit.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage: SettingStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
  return { items, storage };
}

describe('the Click to edit setting', () => {
  it('is off when no value is stored, and reads an on value back', () => {
    const { items, storage } = memoryStorage();
    expect(readClickToEdit(storage)).toBe(false);
    expect(readClickToEdit(null)).toBe(false);
    writeClickToEdit(storage, true);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('true');
    expect(readClickToEdit(storage)).toBe(true);
    writeClickToEdit(storage, false);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('false');
    expect(readClickToEdit(storage)).toBe(false);
  });

  it.each(['1', 'on', 'yes', 'TRUE', '', 'other'])(
    'reads %j as off',
    (stored) => {
      const { storage } = memoryStorage({ [CLICK_TO_EDIT_KEY]: stored });
      expect(readClickToEdit(storage)).toBe(false);
    },
  );

  it('keeps working in memory when reading or writing storage throws', () => {
    const failing: SettingStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readClickToEdit(failing)).toBe(false);
    expect(() => writeClickToEdit(failing, true)).not.toThrow();
    expect(() => writeClickToEdit(null, true)).not.toThrow();
  });
});
