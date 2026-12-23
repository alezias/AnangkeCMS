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

describe('the Edit or Browse setting', () => {
  it('is Edit when no value is stored, and reads a stored choice back', () => {
    const { items, storage } = memoryStorage();
    expect(readClickToEdit(storage)).toBe(true);
    expect(readClickToEdit(null)).toBe(true);
    writeClickToEdit(storage, false);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('false');
    expect(readClickToEdit(storage)).toBe(false);
    writeClickToEdit(storage, true);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('true');
    expect(readClickToEdit(storage)).toBe(true);
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('reads the stored %j as Edit %s', (stored, edit) => {
    const { storage } = memoryStorage({ [CLICK_TO_EDIT_KEY]: stored });
    expect(readClickToEdit(storage)).toBe(edit);
  });

  it.each(['1', 'on', 'yes', 'TRUE', 'FALSE', '', 'other'])(
    'reads the malformed value %j as Edit',
    (stored) => {
      const { storage } = memoryStorage({ [CLICK_TO_EDIT_KEY]: stored });
      expect(readClickToEdit(storage)).toBe(true);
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
    expect(readClickToEdit(failing)).toBe(true);
    expect(() => writeClickToEdit(failing, true)).not.toThrow();
    expect(() => writeClickToEdit(null, true)).not.toThrow();
  });
});
