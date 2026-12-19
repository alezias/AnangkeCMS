import { describe, expect, it } from 'vitest';
import type { SettingStorage } from './click-to-edit.ts';
import {
  DEFAULT_PREVIEW_SETTINGS,
  PREVIEW_FIT_KEY,
  PREVIEW_PIXELS,
  PREVIEW_SIZES,
  PREVIEW_WIDTH_KEY,
  previewSizeOf,
  readPreviewSettings,
  writePreviewSettings,
} from './preview-width.ts';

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

const FAILING: SettingStorage = {
  getItem: () => {
    throw new Error('storage blocked');
  },
  setItem: () => {
    throw new Error('quota');
  },
};

describe('the preview width setting', () => {
  it('names the three widths in order, with the desktop width the frame always had', () => {
    expect(PREVIEW_WIDTH_KEY).toBe('avc:v1:preview-width');
    expect(PREVIEW_FIT_KEY).toBe('avc:v1:preview-fit');
    expect([...PREVIEW_SIZES]).toStrictEqual(['desktop', 'tablet', 'mobile']);
    expect(PREVIEW_PIXELS).toStrictEqual({
      desktop: 1024,
      tablet: 768,
      mobile: 390,
    });
    expect(DEFAULT_PREVIEW_SETTINGS).toStrictEqual({
      size: 'desktop',
      fit: true,
    });
  });

  it.each(PREVIEW_SIZES)('knows %s by its name', (size) => {
    expect(previewSizeOf(size)).toBe(size);
  });

  it.each([
    null,
    '',
    'Desktop',
    'desktop ',
    '1024',
    'constructor',
    '__proto__',
    'toString',
  ])('knows no size for %j', (text) => {
    expect(previewSizeOf(text)).toBeUndefined();
  });

  it('reads the defaults when nothing is stored, and without storage', () => {
    expect(readPreviewSettings(memoryStorage().storage)).toStrictEqual({
      size: 'desktop',
      fit: true,
    });
    expect(readPreviewSettings(null)).toStrictEqual({
      size: 'desktop',
      fit: true,
    });
  });

  it.each(PREVIEW_SIZES)(
    'writes %s and Fit off, and reads them back',
    (size) => {
      const { items, storage } = memoryStorage();
      writePreviewSettings(storage, { size, fit: false });
      expect(items.get(PREVIEW_WIDTH_KEY)).toBe(size);
      expect(items.get(PREVIEW_FIT_KEY)).toBe('false');
      expect(readPreviewSettings(storage)).toStrictEqual({ size, fit: false });
      writePreviewSettings(storage, { size, fit: true });
      expect(items.get(PREVIEW_FIT_KEY)).toBe('true');
      expect(readPreviewSettings(storage)).toStrictEqual({ size, fit: true });
    },
  );

  it('reads each setting on its own: a bad width keeps Fit, a bad Fit keeps the width', () => {
    expect(
      readPreviewSettings(
        memoryStorage({
          [PREVIEW_WIDTH_KEY]: 'huge',
          [PREVIEW_FIT_KEY]: 'false',
        }).storage,
      ),
    ).toStrictEqual({ size: 'desktop', fit: false });
    expect(
      readPreviewSettings(
        memoryStorage({
          [PREVIEW_WIDTH_KEY]: 'mobile',
          [PREVIEW_FIT_KEY]: 'maybe',
        }).storage,
      ),
    ).toStrictEqual({ size: 'mobile', fit: true });
  });

  it('reads a prototype key as the default width', () => {
    const { storage } = memoryStorage({ [PREVIEW_WIDTH_KEY]: 'constructor' });
    expect(readPreviewSettings(storage).size).toBe('desktop');
  });

  it('writes nothing without storage, and keeps working when storage throws', () => {
    expect(readPreviewSettings(FAILING)).toStrictEqual({
      size: 'desktop',
      fit: true,
    });
    expect(() =>
      writePreviewSettings(FAILING, { size: 'tablet', fit: false }),
    ).not.toThrow();
    expect(() =>
      writePreviewSettings(null, { size: 'tablet', fit: false }),
    ).not.toThrow();
  });
});
