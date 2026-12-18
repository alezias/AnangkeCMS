import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Locale } from '../strings/locales.ts';
import type { Strings } from '../strings/strings.ts';
import {
  createLocaleSwitch,
  LOCALE_KEY,
  loadLocale,
  readStoredLocale,
  resolveLocale,
  writeStoredLocale,
} from './locale.ts';

/** A storage held in a map, like localStorage. */
function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function failingStorage() {
  return {
    getItem: (): string | null => {
      throw new Error('denied');
    },
    setItem: (): void => {
      throw new Error('denied');
    },
  };
}

describe('resolveLocale', () => {
  it('takes the stored choice first', () => {
    expect(resolveLocale('es', ['en-US'])).toBe('es');
    expect(resolveLocale('en', ['es-ES'])).toBe('en');
  });

  it.each([['fr'], ['ES'], ['es-MX'], [''], ['__proto__'], ['constructor']])(
    'passes over a stored %j that is not a language of the registry',
    (stored) => {
      expect(resolveLocale(stored, ['es'])).toBe('es');
      expect(resolveLocale(stored, [])).toBe('en');
    },
  );

  it('takes the first browser language whose base tag is in the registry', () => {
    expect(resolveLocale(null, ['es-MX', 'en-US'])).toBe('es');
    expect(resolveLocale(null, ['fr-FR', 'de', 'es-419', 'en'])).toBe('es');
    expect(resolveLocale(null, ['ES-es'])).toBe('es');
    expect(resolveLocale(null, ['es'])).toBe('es');
    expect(resolveLocale(null, ['en-GB', 'es'])).toBe('en');
  });

  it('falls back to English when nothing matches', () => {
    expect(resolveLocale(null, [])).toBe('en');
    expect(resolveLocale(null, ['fr-FR', 'pt-BR'])).toBe('en');
    expect(resolveLocale(null, ['', 'esp', 'e', 'constructor'])).toBe('en');
  });
});

describe('the stored language', () => {
  it('reads and writes its own key', () => {
    const storage = memoryStorage({ [LOCALE_KEY]: 'es' });
    expect(LOCALE_KEY).toBe('avc:v1:locale');
    expect(readStoredLocale(storage)).toBe('es');
    writeStoredLocale(storage, 'en');
    expect(storage.map.get(LOCALE_KEY)).toBe('en');
  });

  it('reads no choice without storage, from an empty one, or when the read throws', () => {
    expect(readStoredLocale(null)).toBeNull();
    expect(readStoredLocale(memoryStorage())).toBeNull();
    expect(readStoredLocale(failingStorage())).toBeNull();
  });

  it('writes nothing without storage, and a failed write does not throw', () => {
    expect(() => writeStoredLocale(null, 'es')).not.toThrow();
    expect(() => writeStoredLocale(failingStorage(), 'es')).not.toThrow();
  });
});

describe('loadLocale', () => {
  it('loads the language from the registry by default', async () => {
    expect(await loadLocale('es')).toStrictEqual({ locale: 'es', strings: es });
    expect(await loadLocale('en')).toStrictEqual({ locale: 'en', strings: en });
  });

  it('falls back to English and logs the error once when the language does not load', async () => {
    const error = new Error('chunk missing');
    const log = vi.fn();
    const loaded = await loadLocale('es', () => Promise.reject(error), log);
    expect(loaded).toStrictEqual({ locale: 'en', strings: en });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'cms-editor: the texts of "es" did not load; the editor is in English',
      error,
    );
  });

  it('logs to the console by default', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const error = new Error('offline');
      await loadLocale('es', () => Promise.reject(error));
      expect(spy).toHaveBeenCalledExactlyOnceWith(
        'cms-editor: the texts of "es" did not load; the editor is in English',
        error,
      );
    } finally {
      spy.mockRestore();
    }
  });
});

/** A loader whose answers the test releases one by one. */
function heldLoader() {
  const pending: {
    locale: Locale;
    resolve: (strings: Strings) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const load = (locale: Locale) =>
    new Promise<Strings>((resolve, reject) => {
      pending.push({ locale, resolve, reject });
    });
  return { pending, load };
}

describe('createLocaleSwitch', () => {
  it('swaps the texts in one update after the load, then keeps the choice and sets the page language', async () => {
    const storage = memoryStorage();
    const setLang = vi.fn();
    const held = heldLoader();
    const seen: string[] = [];
    const languages = createLocaleSwitch({
      initial: { locale: 'en', strings: en },
      storage,
      setLang,
      relabel: () => seen.push(`relabel:${languages.current.peek().locale}`),
      load: held.load,
    });
    const stop = effect(() => {
      seen.push(`update:${languages.current.value.locale}`);
    });
    const done = languages.choose('es');
    expect(languages.current.value.locale).toBe('en');
    expect(storage.map.size).toBe(0);
    expect(setLang).not.toHaveBeenCalled();
    held.pending[0]?.resolve(es);
    await done;
    stop();
    expect(languages.current.value).toStrictEqual({
      locale: 'es',
      strings: es,
    });
    expect(seen).toStrictEqual(['update:en', 'relabel:es', 'update:es']);
    expect(storage.map.get(LOCALE_KEY)).toBe('es');
    expect(setLang).toHaveBeenCalledExactlyOnceWith('es');
  });

  it('loads from the registry by default, and needs no relabel', async () => {
    const setLang = vi.fn();
    const languages = createLocaleSwitch({
      initial: { locale: 'en', strings: en },
      storage: null,
      setLang,
    });
    await languages.choose('es');
    expect(languages.current.value.strings).toBe(es);
    await languages.choose('en');
    expect(languages.current.value).toStrictEqual({
      locale: 'en',
      strings: en,
    });
    expect(setLang.mock.calls).toStrictEqual([['es'], ['en']]);
  });

  it('drops an older choice whose load ends after a newer one', async () => {
    const storage = memoryStorage();
    const setLang = vi.fn();
    const held = heldLoader();
    const languages = createLocaleSwitch({
      initial: { locale: 'en', strings: en },
      storage,
      setLang,
      load: held.load,
    });
    const first = languages.choose('es');
    const second = languages.choose('en');
    held.pending[1]?.resolve(en);
    await second;
    held.pending[0]?.resolve(es);
    await first;
    expect(languages.current.value.locale).toBe('en');
    expect(storage.map.get(LOCALE_KEY)).toBe('en');
    expect(setLang).toHaveBeenCalledExactlyOnceWith('en');
  });

  it('keeps the language when the load fails, logs it, tells the user, and renders the select again', async () => {
    const storage = memoryStorage();
    const setLang = vi.fn();
    const log = vi.fn();
    const failed = vi.fn();
    const error = new Error('chunk missing');
    const initial = { locale: 'en' as const, strings: en };
    const languages = createLocaleSwitch({
      initial,
      storage,
      setLang,
      load: () => Promise.reject(error),
      log,
      failed,
    });
    const updates: unknown[] = [];
    const stop = effect(() => {
      updates.push(languages.current.value);
    });
    await languages.choose('es');
    stop();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'cms-editor: the texts of "es" did not load',
      error,
    );
    expect(updates).toHaveLength(2);
    expect(updates[1]).not.toBe(initial);
    expect(updates[1]).toStrictEqual(initial);
    expect(storage.map.size).toBe(0);
    expect(setLang).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledOnce();
  });

  it('does not touch the language when a failed load is older than a newer choice', async () => {
    const held = heldLoader();
    const log = vi.fn();
    const failed = vi.fn();
    const languages = createLocaleSwitch({
      initial: { locale: 'en', strings: en },
      storage: null,
      setLang: vi.fn(),
      load: held.load,
      log,
      failed,
    });
    const first = languages.choose('es');
    const second = languages.choose('es');
    held.pending[1]?.resolve(es);
    await second;
    const shown = languages.current.value;
    held.pending[0]?.reject(new Error('late'));
    await first;
    expect(languages.current.value).toBe(shown);
    expect(log).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });
});
