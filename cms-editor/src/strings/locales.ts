// The languages of the editor's own texts, and the registry that loads each one. English is in the entry chunk and is the
// fallback; every other language is a chunk of its own, loaded with a dynamic import when it is chosen. The site's content
// never changes with the language, and text the server wrote stays as the server wrote it (English).
import { en } from './en.ts';
import type { Strings } from './strings.ts';

/** A language of the editor. */
export type Locale = 'en' | 'es';

/** The language the editor falls back to. */
export const DEFAULT_LOCALE: Locale = 'en';

/** The registry: the loader of each language's texts. */
export const locales: Readonly<Record<Locale, () => Promise<Strings>>> = {
  en: () => Promise.resolve(en),
  es: () => import('./es.ts').then((module) => module.es),
};

/** The languages in the order the language select lists them. */
export const LOCALES: readonly Locale[] = ['en', 'es'];

/** Each language's name in that language, as the select lists it: a language's own name is not translated. */
export const localeNames: Readonly<Record<Locale, string>> = {
  en: 'English',
  es: 'Español',
};

/** Whether `value` names a language of the registry. A list lookup, so `constructor` or `__proto__` is not found. */
export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
