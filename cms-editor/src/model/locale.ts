// The editor's language: which one to start in, its loading, and a switch while the page runs. The choice is kept in
// localStorage on the editor origin; a missing, unreadable or unknown value is no choice. Only the editor's own texts change:
// the site's content, and text the server wrote, stay as they are.
import { batch, type ReadonlySignal, signal } from '@preact/signals';
import { en } from '../strings/en.ts';
import {
  DEFAULT_LOCALE,
  isLocale,
  type Locale,
  locales,
} from '../strings/locales.ts';
import type { Strings } from '../strings/strings.ts';
import type { SettingStorage } from './click-to-edit.ts';

/** The localStorage key of the chosen language. */
export const LOCALE_KEY = 'avc:v1:locale';

/** The stored language, or null when there is none or the storage cannot be read. */
export function readStoredLocale(
  storage: SettingStorage | null,
): string | null {
  if (storage === null) return null;
  try {
    return storage.getItem(LOCALE_KEY);
  } catch {
    return null;
  }
}

/** Keeps the chosen language. A failed write leaves the choice to this page. */
export function writeStoredLocale(
  storage: SettingStorage | null,
  locale: Locale,
): void {
  if (storage === null) return;
  try {
    storage.setItem(LOCALE_KEY, locale);
  } catch {
    // The page still shows the chosen language; the next write may succeed.
  }
}

/**
 * The language to start in: the stored choice when it is a language of the registry, then the first of the browser's
 * languages (`navigator.languages`) whose base tag is one (`es-MX` is `es`), then English.
 */
export function resolveLocale(
  stored: string | null,
  languages: readonly string[],
): Locale {
  if (stored !== null && isLocale(stored)) return stored;
  for (const tag of languages) {
    const base = tag.split('-', 1)[0]?.toLowerCase() ?? '';
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/** A language and its texts. */
export interface LoadedLocale {
  readonly locale: Locale;
  readonly strings: Strings;
}

/** Loads the texts of a language. Defaults to the registry's loader. */
type LoadStrings = (locale: Locale) => Promise<Strings>;

/** Reports a language that did not load, with the loader's error. */
type LogFailure = (message: string, error: unknown) => void;

const loadFromRegistry: LoadStrings = (locale) => locales[locale]();

function failureLine(locale: Locale): string {
  return `cms-editor: the texts of "${locale}" did not load`;
}

/** The texts of `locale`. When they do not load, English, and the error is logged once. */
export async function loadLocale(
  locale: Locale,
  load: LoadStrings = loadFromRegistry,
  log: LogFailure = console.error,
): Promise<LoadedLocale> {
  try {
    return { locale, strings: await load(locale) };
  } catch (error) {
    log(`${failureLine(locale)}; the editor is in English`, error);
    return { locale: DEFAULT_LOCALE, strings: en };
  }
}

export interface LocaleSwitchDeps {
  /** The language the page started in, loaded. */
  readonly initial: LoadedLocale;
  readonly storage: SettingStorage | null;
  /** Sets the page's language (`document.documentElement.lang`). */
  readonly setLang: (locale: Locale) => void;
  /** Rewrites the texts made before the switch (the status bar), in the same update as the switch. */
  readonly relabel?: () => void;
  /** Tells the user that a chosen language did not load (a status message); the editor stays in the language shown. */
  readonly failed?: () => void;
  readonly load?: LoadStrings;
  readonly log?: LogFailure;
}

export interface LocaleSwitch {
  /** The language shown and its texts. Every view reads its texts from here, so one change of it changes them all. */
  readonly current: ReadonlySignal<LoadedLocale>;
  /** Loads `locale`, then shows it in one update, keeps the choice and sets the page's language. When only an older choice's
   *  load ends after a newer one, the older is dropped. When the load fails, the language stays, the error is logged and
   *  `failed` is called. */
  choose(locale: Locale): Promise<void>;
}

export function createLocaleSwitch(deps: LocaleSwitchDeps): LocaleSwitch {
  const load = deps.load ?? loadFromRegistry;
  const log = deps.log ?? console.error;
  const current = signal(deps.initial);
  let seq = 0;
  return {
    current,
    async choose(locale) {
      seq += 1;
      const mine = seq;
      let strings: Strings;
      try {
        strings = await load(locale);
      } catch (error) {
        log(failureLine(locale), error);
        if (mine !== seq) return;
        // A new object, so a select that shows the failed choice goes back to the language shown.
        current.value = { ...current.peek() };
        deps.failed?.();
        return;
      }
      if (mine !== seq) return;
      batch(() => {
        current.value = { locale, strings };
        deps.relabel?.();
      });
      writeStoredLocale(deps.storage, locale);
      deps.setLang(locale);
    },
  };
}
