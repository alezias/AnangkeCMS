// The preview's Edit or Browse choice, kept in localStorage on the editor origin. Edit is the default: a missing,
// unreadable or malformed value reads as Edit, and only the stored 'false' reads as Browse. A storage failure on write
// leaves the choice in memory for this page.

/** The localStorage key of the preview's Edit or Browse choice. The stored values are 'true' (Edit) and 'false' (Browse). */
export const CLICK_TO_EDIT_KEY = 'avc:v1:click-to-edit';

/** The part of Storage this setting uses. */
export type SettingStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether the preview is in Edit (a click on the page opens its field) rather than Browse; true when there is no storage. */
export function readClickToEdit(storage: SettingStorage | null): boolean {
  if (storage === null) return true;
  try {
    return storage.getItem(CLICK_TO_EDIT_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** Writes the Edit or Browse choice to storage. A failed write leaves the choice as the page holds it. */
export function writeClickToEdit(
  storage: SettingStorage | null,
  on: boolean,
): void {
  if (storage === null) return;
  try {
    storage.setItem(CLICK_TO_EDIT_KEY, on ? 'true' : 'false');
  } catch {
    // The choice still changes in this page; the next write may succeed.
  }
}
