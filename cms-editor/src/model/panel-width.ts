// The width of the editing panel, kept in localStorage on the editor origin so it survives a reload. A missing, unreadable or
// malformed value reads as the default, and a storage failure on write leaves the width in memory for this page.
import type { SettingStorage } from './click-to-edit.ts';

/** The localStorage key of the panel's width. */
export const PANEL_WIDTH_KEY = 'avc:v1:panel-width';

/** The panel's width in CSS pixels before anyone resizes it: the width it always had. */
export const DEFAULT_PANEL_WIDTH = 416;

/** The narrowest the panel can be, in CSS pixels. */
export const MIN_PANEL_WIDTH = 320;

/** What one arrow key press moves the separator by, in CSS pixels. */
export const PANEL_WIDTH_STEP = 16;

/** The widest the panel can be in a window of this width: half of it, and never under the minimum. */
export function maxPanelWidth(windowWidth: number): number {
  return Math.max(MIN_PANEL_WIDTH, Math.floor(windowWidth / 2));
}

/** The width held between the minimum and the maximum for this window, as a whole number of pixels. */
export function clampPanelWidth(width: number, windowWidth: number): number {
  return Math.min(
    maxPanelWidth(windowWidth),
    Math.max(MIN_PANEL_WIDTH, Math.round(width)),
  );
}

/** The width this browser kept; the default when there is none or it is not a whole positive number. */
export function readPanelWidth(storage: SettingStorage | null): number {
  if (storage === null) return DEFAULT_PANEL_WIDTH;
  try {
    const text = storage.getItem(PANEL_WIDTH_KEY);
    if (text === null || !/^\d{1,5}$/.test(text)) return DEFAULT_PANEL_WIDTH;
    return Number(text);
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

/** Writes the width to storage. A failed write leaves the width as the page holds it. */
export function writePanelWidth(
  storage: SettingStorage | null,
  width: number,
): void {
  if (storage === null) return;
  try {
    storage.setItem(PANEL_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // The width still applies in this page; the next write may succeed.
  }
}
