import { describe, expect, it } from 'vitest';
import {
  isApplePlatform,
  keyshortcutsOf,
  panelShortcutLabel,
  saveShortcutLabel,
} from './shortcuts.ts';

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
