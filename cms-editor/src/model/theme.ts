// The editor's light or dark theme. It follows the system unless this browser holds the other choice, kept in
// localStorage on the editor origin. A choice equal to the system's theme is forgotten, so the editor follows the
// system again. The choice is written to `data-theme` on the root element, which the stylesheet reads; theme-boot.js
// sets it before the first draw.
import { type ReadonlySignal, signal } from '@preact/signals';

/** The localStorage key of the chosen theme. theme-boot.js reads the same key. */
export const THEME_KEY = 'avc:v1:theme';

export type Theme = 'light' | 'dark';

/** The part of Storage this setting uses. */
export type ThemeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The system's theme: the part of a `(prefers-color-scheme: dark)` media query this uses. */
export interface DarkQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
}

export interface ThemeSwitch {
  /** The theme the editor is drawn in. */
  readonly current: ReadonlySignal<Theme>;
  /** Changes to the other theme. */
  readonly toggle: () => void;
}

/** The theme this browser kept; none when there is no storage, it cannot be read or it holds another text. */
function readTheme(storage: ThemeStorage | null): Theme | undefined {
  if (storage === null) return undefined;
  try {
    const text = storage.getItem(THEME_KEY);
    return text === 'light' || text === 'dark' ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the choice, or removes it. A failed write leaves the theme as the page holds it. */
function writeTheme(
  storage: ThemeStorage | null,
  choice: Theme | undefined,
): void {
  if (storage === null) return;
  try {
    if (choice === undefined) storage.removeItem(THEME_KEY);
    else storage.setItem(THEME_KEY, choice);
  } catch {
    // The choice still applies in this page.
  }
}

export function createThemeSwitch({
  storage,
  system,
  root,
}: {
  readonly storage: ThemeStorage | null;
  readonly system: DarkQuery;
  readonly root: HTMLElement;
}): ThemeSwitch {
  const systemTheme = (): Theme => (system.matches ? 'dark' : 'light');
  let choice = readTheme(storage);
  const current = signal<Theme>(choice ?? systemTheme());
  const apply = (): void => {
    if (choice === undefined) delete root.dataset.theme;
    else root.dataset.theme = choice;
    current.value = choice ?? systemTheme();
  };
  apply();
  system.addEventListener('change', apply);
  return {
    current,
    toggle() {
      const next: Theme = current.peek() === 'dark' ? 'light' : 'dark';
      choice = next === systemTheme() ? undefined : next;
      writeTheme(storage, choice);
      apply();
    },
  };
}
