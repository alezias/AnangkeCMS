// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createThemeSwitch, THEME_KEY, type ThemeStorage } from './theme.ts';

function storageOf(stored?: string) {
  const items = new Map<string, string>(
    stored === undefined ? [] : [[THEME_KEY, stored]],
  );
  const storage: ThemeStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
  return { items, storage };
}

function systemOf(dark: boolean) {
  const listeners: (() => void)[] = [];
  const query = {
    matches: dark,
    addEventListener: (_type: 'change', listener: () => void) =>
      void listeners.push(listener),
  };
  return {
    query,
    change(next: boolean) {
      query.matches = next;
      for (const listener of listeners) listener();
    },
  };
}

function start(dark: boolean, storage: ThemeStorage | null) {
  const root = document.createElement('html');
  const system = systemOf(dark);
  const theme = createThemeSwitch({ storage, system: system.query, root });
  return { root, system, theme };
}

const throwing: ThemeStorage = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('denied');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('createThemeSwitch', () => {
  it.each([
    ['light', false],
    ['dark', true],
  ])('follows a %s system without a choice', (expected, dark) => {
    const { root, theme } = start(dark, storageOf().storage);
    expect(theme.current.value).toBe(expected);
    expect(root.dataset.theme).toBeUndefined();
  });

  it.each([
    ['dark', false],
    ['light', true],
  ])('takes a kept %s choice over the system', (stored, dark) => {
    const { root, theme } = start(dark, storageOf(stored).storage);
    expect(theme.current.value).toBe(stored);
    expect(root.dataset.theme).toBe(stored);
  });

  it.each(['Dark', 'blue', '', 'constructor'])(
    'ignores the stored text %j',
    (stored) => {
      const { root, theme } = start(false, storageOf(stored).storage);
      expect(theme.current.value).toBe('light');
      expect(root.dataset.theme).toBeUndefined();
    },
  );

  it.each([
    ['dark', false],
    ['light', true],
  ])(
    'keeps a press to %s, and forgets the press back to the system',
    (other, dark) => {
      const { items, storage } = storageOf();
      const { root, theme } = start(dark, storage);
      theme.toggle();
      expect(theme.current.value).toBe(other);
      expect(root.dataset.theme).toBe(other);
      expect([...items]).toEqual([[THEME_KEY, other]]);
      theme.toggle();
      expect(theme.current.value).toBe(dark ? 'dark' : 'light');
      expect(root.dataset.theme).toBeUndefined();
      expect([...items]).toEqual([]);
    },
  );

  it('follows a change of the system only without a choice', () => {
    const { system, theme } = start(false, storageOf().storage);
    system.change(true);
    expect(theme.current.value).toBe('dark');
    system.change(false);
    theme.toggle();
    system.change(true);
    system.change(false);
    expect(theme.current.value).toBe('dark');
  });

  it.each([
    ['no storage', null],
    ['unreadable storage', throwing],
  ])('follows the system and still switches with %s', (_what, storage) => {
    const { root, theme } = start(true, storage);
    expect(theme.current.value).toBe('dark');
    theme.toggle();
    expect(theme.current.value).toBe('light');
    expect(root.dataset.theme).toBe('light');
  });
});

describe('theme-boot.js', () => {
  const source = readFileSync(
    join(import.meta.dirname, '../theme-boot.js'),
    'utf8',
  );

  function boot(storage: Pick<Storage, 'getItem'>) {
    const root = document.createElement('html');
    new Function('localStorage', 'document', source)(storage, {
      documentElement: root,
    });
    return root.dataset.theme;
  }

  it.each(['light', 'dark'])('sets a kept %s theme', (theme) => {
    expect(boot(storageOf(theme).storage)).toBe(theme);
  });

  it.each([
    ['nothing kept', storageOf().storage],
    ['another text', storageOf('blue').storage],
    ['unreadable storage', throwing],
  ])('sets none with %s', (_what, storage) => {
    expect(boot(storage)).toBeUndefined();
  });
});
