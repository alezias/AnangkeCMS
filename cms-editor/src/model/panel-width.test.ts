import { describe, expect, it } from 'vitest';
import type { SettingStorage } from './click-to-edit.ts';
import {
  clampPanelWidth,
  DEFAULT_PANEL_WIDTH,
  MIN_PANEL_WIDTH,
  maxPanelWidth,
  PANEL_WIDTH_KEY,
  readPanelWidth,
  writePanelWidth,
} from './panel-width.ts';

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

describe('the panel width limits', () => {
  it('allows at most half the window and at least the minimum', () => {
    expect(maxPanelWidth(1440)).toBe(720);
    expect(maxPanelWidth(1025)).toBe(512);
    expect(maxPanelWidth(500)).toBe(MIN_PANEL_WIDTH);
    expect(clampPanelWidth(100, 1440)).toBe(MIN_PANEL_WIDTH);
    expect(clampPanelWidth(900, 1440)).toBe(720);
    expect(clampPanelWidth(400.4, 1440)).toBe(400);
    expect(clampPanelWidth(900, 500)).toBe(MIN_PANEL_WIDTH);
  });
});

describe('the panel width setting', () => {
  it('is the default when nothing is stored, and reads a written width back', () => {
    const { items, storage } = memoryStorage();
    expect(PANEL_WIDTH_KEY).toBe('avc:v1:panel-width');
    expect(readPanelWidth(storage)).toBe(DEFAULT_PANEL_WIDTH);
    expect(readPanelWidth(null)).toBe(DEFAULT_PANEL_WIDTH);
    writePanelWidth(storage, 480.4);
    expect(items.get(PANEL_WIDTH_KEY)).toBe('480');
    expect(readPanelWidth(storage)).toBe(480);
  });

  it.each(['', 'wide', '-5', '12.5', '1e3', '123456'])(
    'reads %j as the default',
    (value) => {
      const { storage } = memoryStorage({ [PANEL_WIDTH_KEY]: value });
      expect(readPanelWidth(storage)).toBe(DEFAULT_PANEL_WIDTH);
    },
  );

  it('survives a storage that throws', () => {
    const storage: SettingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(readPanelWidth(storage)).toBe(DEFAULT_PANEL_WIDTH);
    expect(() => writePanelWidth(storage, 400)).not.toThrow();
    expect(() => writePanelWidth(null, 400)).not.toThrow();
  });
});
