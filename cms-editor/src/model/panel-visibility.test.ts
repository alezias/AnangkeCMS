import { describe, expect, it } from 'vitest';
import type { SettingStorage } from './click-to-edit.ts';
import {
  PANEL_HIDDEN_KEY,
  readPanelHidden,
  writePanelHidden,
} from './panel-visibility.ts';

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

describe('the panel visibility setting', () => {
  it('is shown when nothing is stored, and reads a written choice back', () => {
    const { items, storage } = memoryStorage();
    expect(PANEL_HIDDEN_KEY).toBe('avc:v1:panel-hidden');
    expect(readPanelHidden(storage)).toBe(false);
    expect(readPanelHidden(null)).toBe(false);
    writePanelHidden(storage, true);
    expect(items.get(PANEL_HIDDEN_KEY)).toBe('true');
    expect(readPanelHidden(storage)).toBe(true);
    writePanelHidden(storage, false);
    expect(items.get(PANEL_HIDDEN_KEY)).toBe('false');
    expect(readPanelHidden(storage)).toBe(false);
  });

  it.each(['1', 'on', 'yes', 'TRUE', '', 'other'])(
    'reads %j as shown',
    (stored) => {
      const { storage } = memoryStorage({ [PANEL_HIDDEN_KEY]: stored });
      expect(readPanelHidden(storage)).toBe(false);
    },
  );

  it('writes nothing without storage, and keeps working when storage throws', () => {
    const failing: SettingStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readPanelHidden(failing)).toBe(false);
    expect(() => writePanelHidden(failing, true)).not.toThrow();
    expect(() => writePanelHidden(null, true)).not.toThrow();
  });
});
