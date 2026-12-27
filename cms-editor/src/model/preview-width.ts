// The preview's width and Fit settings, kept in localStorage on the editor origin so they survive a reload. A missing,
// unreadable or malformed value reads as the default (Desktop, Fit on), and a storage failure on write leaves the choice in
// memory for this page.
import { type ReadonlySignal, signal } from '@preact/signals';
import type { Strings } from '../strings/strings.ts';
import type { SettingStorage } from './click-to-edit.ts';

/** The localStorage keys of the preview's width and Fit settings. */
export const PREVIEW_WIDTH_KEY = 'avc:v1:preview-width';
export const PREVIEW_FIT_KEY = 'avc:v1:preview-fit';

/** The widths the frame can show, in the order the select lists them. */
export const PREVIEW_SIZES = ['desktop', 'tablet', 'mobile'] as const;

export type PreviewSize = (typeof PREVIEW_SIZES)[number];

/** The width of the frame, in CSS pixels, for each size. Desktop is the width the frame always had. */
export const PREVIEW_PIXELS: Readonly<Record<PreviewSize, number>> = {
  desktop: 1024,
  tablet: 768,
  mobile: 390,
};

export interface PreviewSettings {
  readonly size: PreviewSize;
  /** Whether a frame wider than its pane is scaled down to fit it, instead of scrolling sideways. */
  readonly fit: boolean;
}

export const DEFAULT_PREVIEW_SETTINGS: PreviewSettings = {
  size: 'desktop',
  fit: true,
};

/** The preview's width and Fit settings that the toolbar shows, and their one way to change. */
export interface PreviewControl {
  readonly settings: ReadonlySignal<PreviewSettings>;
  readonly change: (settings: PreviewSettings) => void;
  /** Shows the page at a size that nobody chose, and keeps nothing. */
  readonly tryOn: (size: PreviewSize) => void;
  /** Goes back to the size that was chosen last. */
  readonly back: () => void;
  /** Takes the size that shows now as the chosen one. */
  readonly take: () => void;
}

/** The control that starts at `initial` and gives each new choice to `keep`. */
export function createPreviewControl(
  initial: PreviewSettings = DEFAULT_PREVIEW_SETTINGS,
  keep?: (settings: PreviewSettings) => void,
): PreviewControl {
  const settings = signal(initial);
  let chosen = initial.size;
  const tryOn = (size: PreviewSize): void => {
    settings.value = { ...settings.peek(), size };
  };
  const choose = (next: PreviewSettings): void => {
    settings.value = next;
    keep?.({ ...next, size: chosen });
  };
  return {
    settings,
    change(next) {
      // Another Fit while a size is tried does not choose that size.
      if (next.size !== settings.peek().size) chosen = next.size;
      choose(next);
    },
    tryOn,
    back: () => tryOn(chosen),
    take() {
      chosen = settings.peek().size;
      choose(settings.peek());
    },
  };
}

/** The name of a size, as the toolbar's menu has it. */
export function sizeNameOf(
  size: PreviewSize,
  strings: Pick<
    Strings,
    'previewWidthDesktop' | 'previewWidthTablet' | 'previewWidthMobile'
  >,
): string {
  return {
    desktop: strings.previewWidthDesktop,
    tablet: strings.previewWidthTablet,
    mobile: strings.previewWidthMobile,
  }[size];
}

/** The size a stored or chosen text names, or undefined for any other text. A list search, so a key such as `constructor` is no size. */
export function previewSizeOf(text: string | null): PreviewSize | undefined {
  return PREVIEW_SIZES.find((size) => size === text);
}

/** The settings of this browser; the defaults for what is missing, unreadable or not one of the values. */
export function readPreviewSettings(
  storage: SettingStorage | null,
): PreviewSettings {
  if (storage === null) return DEFAULT_PREVIEW_SETTINGS;
  try {
    return {
      size:
        previewSizeOf(storage.getItem(PREVIEW_WIDTH_KEY)) ??
        DEFAULT_PREVIEW_SETTINGS.size,
      fit: storage.getItem(PREVIEW_FIT_KEY) !== 'false',
    };
  } catch {
    return DEFAULT_PREVIEW_SETTINGS;
  }
}

/** Writes the settings to storage. A failed write leaves the choice as the page holds it. */
export function writePreviewSettings(
  storage: SettingStorage | null,
  settings: PreviewSettings,
): void {
  if (storage === null) return;
  try {
    storage.setItem(PREVIEW_WIDTH_KEY, settings.size);
    storage.setItem(PREVIEW_FIT_KEY, settings.fit ? 'true' : 'false');
  } catch {
    // The choice still applies in this page; the next write may succeed.
  }
}
