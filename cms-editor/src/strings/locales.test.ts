import { describe, expect, it } from 'vitest';
import { en } from './en.ts';
import { es } from './es.ts';
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALES,
  localeNames,
  locales,
} from './locales.ts';

describe('the language registry', () => {
  it('lists the languages of the registry, English first, each with its own name', () => {
    expect(LOCALES).toStrictEqual(['en', 'es']);
    expect(Object.keys(locales)).toStrictEqual([...LOCALES]);
    expect(localeNames).toStrictEqual({ en: 'English', es: 'Español' });
    expect(DEFAULT_LOCALE).toBe('en');
  });

  it('loads the texts of each language', async () => {
    await expect(locales.en()).resolves.toBe(en);
    await expect(locales.es()).resolves.toBe(es);
  });
});

describe('isLocale', () => {
  it.each(['en', 'es'])('knows %s', (value) => {
    expect(isLocale(value)).toBe(true);
  });

  it.each([
    'EN',
    'es-MX',
    'e',
    'fr',
    '',
    '__proto__',
    'constructor',
    'toString',
  ])('does not know %s', (value) => {
    expect(isLocale(value)).toBe(false);
  });
});
