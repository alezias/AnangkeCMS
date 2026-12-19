// Whether the editing panel is hidden, kept in localStorage on the editor origin so the choice survives a reload. A missing,
// unreadable or malformed value reads as shown, and a storage failure on write leaves the choice in memory for this page.
import type { SettingStorage } from './click-to-edit.ts';

/** The localStorage key of the panel's hidden state. */
export const PANEL_HIDDEN_KEY = 'avc:v1:panel-hidden';

/** Whether the panel was hidden in this browser; false when there is no storage or the stored value is not a boolean. */
export function readPanelHidden(storage: SettingStorage | null): boolean {
  if (storage === null) return false;
  try {
    return storage.getItem(PANEL_HIDDEN_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Writes the panel's hidden state to storage. A failed write leaves the choice as the page holds it. */
export function writePanelHidden(
  storage: SettingStorage | null,
  hidden: boolean,
): void {
  if (storage === null) return;
  try {
    storage.setItem(PANEL_HIDDEN_KEY, hidden ? 'true' : 'false');
  } catch {
    // The panel still changes in this page; the next write may succeed.
  }
}
