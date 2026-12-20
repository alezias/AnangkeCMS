import { describe, expect, it } from 'vitest';
import {
  isApplePlatform,
  keyshortcutsOf,
  panelShortcutLabel,
  type ShortcutKey,
  saveShortcutLabel,
  shortcutOf,
} from './shortcuts.ts';

function key(over: Partial<ShortcutKey>): ShortcutKey {
  return {
    key: 'x',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  };
}

describe('shortcutOf', () => {
  it.each([
    ['s', { ctrlKey: true }, 'save'],
    ['S', { ctrlKey: true }, 'save'],
    ['s', { metaKey: true }, 'save'],
    ['\\', { ctrlKey: true }, 'panel'],
    ['\\', { metaKey: true }, 'panel'],
  ] as const)('reads %j with %j as %s', (name, modifiers, expected) => {
    expect(shortcutOf(key({ key: name, ...modifiers }))).toBe(expected);
  });

  it.each([
    ['s', {}],
    ['\\', {}],
    ['s', { ctrlKey: true, metaKey: true }],
    ['s', { ctrlKey: true, altKey: true }],
    ['s', { ctrlKey: true, shiftKey: true }],
    ['\\', { metaKey: true, altKey: true }],
    ['\\', { metaKey: true, shiftKey: true }],
    ['a', { ctrlKey: true }],
    ['/', { ctrlKey: true }],
    ['Control', { ctrlKey: true }],
  ] as const)('reads %j with %j as nothing', (name, modifiers) => {
    expect(shortcutOf(key({ key: name, ...modifiers }))).toBeUndefined();
  });
});

describe('the shortcut texts', () => {
  it.each([
    ['MacIntel', true],
    ['iPhone', true],
    ['iPad', true],
    ['iPod', true],
    ['Win32', false],
    ['Linux x86_64', false],
    ['', false],
    ['NotMac', false],
  ])('knows that platform %j is Apple: %s', (platform, apple) => {
    expect(isApplePlatform(platform)).toBe(apple);
  });

  it('shows Save as Command S on Apple and Ctrl+S elsewhere', () => {
    expect(saveShortcutLabel(true)).toBe('⌘S');
    expect(saveShortcutLabel(false)).toBe('Ctrl+S');
  });

  it('shows the panel shortcut as Command backslash on Apple and Ctrl+backslash elsewhere', () => {
    expect(panelShortcutLabel(true)).toBe('⌘\\');
    expect(panelShortcutLabel(false)).toBe('Ctrl+\\');
  });

  it('lists both modifier keys for assistive technology', () => {
    expect(keyshortcutsOf('S')).toBe('Control+S Meta+S');
    expect(keyshortcutsOf('\\')).toBe('Control+\\ Meta+\\');
  });
});
