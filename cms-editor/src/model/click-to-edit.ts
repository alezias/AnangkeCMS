// The browser's Click to edit setting, kept in localStorage on the editor origin. A missing, unreadable or malformed
// value reads as off, and a storage failure on write leaves the setting in memory for this page.

/** The localStorage key of the preview's Click to edit toggle. */
export const CLICK_TO_EDIT_KEY = 'avc:v1:click-to-edit';

/** The part of Storage this setting uses. */
export type SettingStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether Click to edit is on in this browser; false when there is no storage or the stored value is not a boolean. */
export function readClickToEdit(storage: SettingStorage | null): boolean {
  if (storage === null) return false;
  try {
    return storage.getItem(CLICK_TO_EDIT_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Writes Click to edit to storage. A failed write leaves the setting as the page holds it. */
export function writeClickToEdit(
  storage: SettingStorage | null,
  on: boolean,
): void {
  if (storage === null) return;
  try {
    storage.setItem(CLICK_TO_EDIT_KEY, on ? 'true' : 'false');
  } catch {
    // The toggle still changes in this page; the next write may succeed.
  }
}
