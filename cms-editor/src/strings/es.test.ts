import { describe, expect, it } from 'vitest';
import { en } from './en.ts';
import { es } from './es.ts';
import type { Strings } from './strings.ts';

/** The keys of a language, with each nested table's keys as `table.key`, sorted. */
function keysOf(strings: Strings): string[] {
  return Object.entries(strings)
    .flatMap(([key, value]) =>
      typeof value === 'object' && value !== null
        ? Object.keys(value).map((inner) => `${key}.${inner}`)
        : [key],
    )
    .sort();
}

/** The kind of each key: a text, a function (with its number of arguments) or a table. */
function kindsOf(strings: Strings): Record<string, string> {
  return Object.fromEntries(
    Object.entries(strings).map(([key, value]) => [
      key,
      typeof value === 'function' ? `function/${value.length}` : typeof value,
    ]),
  );
}

describe('es, against en', () => {
  it('has every key of en, and no key en does not have', () => {
    const english = keysOf(en);
    const spanish = keysOf(es);
    expect(english.filter((key) => !spanish.includes(key))).toStrictEqual([]);
    expect(spanish.filter((key) => !english.includes(key))).toStrictEqual([]);
    expect(spanish).toStrictEqual(english);
  });

  it('has the same kind of value for each key, and a function takes the same arguments', () => {
    expect(kindsOf(es)).toStrictEqual(kindsOf(en));
  });

  it('has a Spanish text for every plain key, none of them empty', () => {
    for (const [key, value] of Object.entries(es)) {
      if (typeof value === 'string')
        expect([key, value.length > 0]).toStrictEqual([key, true]);
    }
  });
});

describe('es', () => {
  it('says the number of matches with the singular for one, in the Spanish number form', () => {
    expect(es.contentMatches(1)).toBe('1 documento coincide.');
    expect(es.contentMatches(2)).toBe('2 documentos coinciden.');
    expect(es.contentMatches(12345)).toBe('12.345 documentos coinciden.');
  });

  it('says the number of saved changes, with its own text for none', () => {
    expect(es.savedChanges(0)).toBe('Ningún documento cambiado');
    expect(es.savedChanges(1)).toBe('1 documento cambiado');
    expect(es.savedChanges(2)).toBe('2 documentos cambiados');
    expect(es.savedChanges(10000)).toBe('10.000 documentos cambiados');
  });

  it('formats the render time and the sync time with its own tag', () => {
    expect(es.rendered('/blog', 12345)).toBe(
      'Página /blog renderizada en 12.345 ms',
    );
    expect(es.synced('2026-12-06T22:05:09Z', 'UTC')).toBe(
      'Sincronizado a las 22:05:09',
    );
    expect(es.synced('not a date')).toBe('Sincronizado a las not a date');
  });

  it('puts a name passed in after a fixed noun and a colon', () => {
    expect(es.readsWholeCollection('post')).toBe(
      'Esta página lee todos los documentos de la colección: post.',
    );
    expect(es.contentLoadFailed('post')).toBe(
      'No se pudieron cargar los documentos de la colección: post.',
    );
    expect(es.addBlock('hero')).toBe('Añadir bloque: hero');
    expect(es.blockType('hero')).toBe('Bloque: hero');
  });

  it('joins the documents that refer to another one', () => {
    expect(es.referencedBySave('blog/a', ['blog/b', 'blog/c'])).toBe(
      'blog/a se usa en blog/b, blog/c. Quita esas referencias y vuelve a guardar.',
    );
  });

  it('names the language select and "Open its page"', () => {
    expect(es.languageLabel).toBe('Idioma');
    expect(es.openItsPage).toBe('Abrir su página');
    expect(es.openItsPageOf('blog/a')).toBe('Abrir su página: blog/a');
  });
});
