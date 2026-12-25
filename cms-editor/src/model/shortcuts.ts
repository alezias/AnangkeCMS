// How the editor's keyboard shortcuts show: Ctrl or Command with S saves, with a backslash hides or shows the panel.
// Which key press is which is decided in preview-protocol, since the bridge reads the keys typed in the previewed page.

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
