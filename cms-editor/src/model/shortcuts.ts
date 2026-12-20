// The editor's keyboard shortcuts: Ctrl or Command with S saves, with a backslash hides or shows the panel.
// Pure: a key event goes in, the shortcut it is (if any) comes out.

export type Shortcut = 'save' | 'panel';

/** The part of a keyboard event the shortcuts read. */
export type ShortcutKey = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
>;

/** The shortcut a key event is: Ctrl or Command alone with the key, no Alt and no Shift. */
export function shortcutOf(event: ShortcutKey): Shortcut | undefined {
  if (event.ctrlKey === event.metaKey || event.altKey || event.shiftKey)
    return undefined;
  if (event.key === 's' || event.key === 'S') return 'save';
  if (event.key === '\\') return 'panel';
  return undefined;
}

/** Whether the platform is an Apple one, where the shortcuts show as Command. */
export function isApplePlatform(platform: string): boolean {
  return /^(Mac|iPhone|iPad|iPod)/.test(platform);
}

/** The Save shortcut as the button shows it. */
export function saveShortcutLabel(apple: boolean): string {
  return apple ? '⌘S' : 'Ctrl+S';
}

/** The panel shortcut as the toolbar's tooltip shows it. */
export function panelShortcutLabel(apple: boolean): string {
  return apple ? '⌘\\' : 'Ctrl+\\';
}

/** The value of `aria-keyshortcuts` for a shortcut's key, for both modifier keys. */
export function keyshortcutsOf(key: string): string {
  return `Control+${key} Meta+${key}`;
}
