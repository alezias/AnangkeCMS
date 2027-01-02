import { describe, expect, it } from 'vitest';
import { languageOf, WORDS } from './words.ts';

describe('languageOf', () => {
  it.each([
    [undefined, 'en'],
    ['', 'en'],
    ['es', 'es'],
    ['es-MX,es;q=0.9,en;q=0.8', 'es'],
    ['ES-419', 'es'],
    ['en-US,en;q=0.9,es;q=0.8', 'en'],
    ['en;q=0.5, es;q=0.7', 'es'],
    ['fr,es;q=0.3', 'es'],
    ['fr,de', 'en'],
    ['es;q=0', 'en'],
    ['es;q=x', 'en'],
    ['est,eng', 'en'],
    ['en,es', 'en'],
  ])('reads %j as %s', (header, language) => {
    expect(languageOf(header)).toBe(language);
  });
});

describe('WORDS', () => {
  it('names the owner in both languages', () => {
    expect(WORDS.en.signInAs('Ana')).toBe('Sign in as Ana');
    expect(WORDS.es.signInAs('Ana')).toBe('Ingresar como Ana');
  });

  it('has every word in both languages, and none left in English', () => {
    const say = (words: typeof WORDS.en) =>
      Object.entries(words).map(([name, text]) => [
        name,
        typeof text === 'function' ? text('X') : text,
      ]);
    const [en, es] = [say(WORDS.en), say(WORDS.es)];
    expect(es.map(([name]) => name)).toEqual(en.map(([name]) => name));
    for (const [index, entry] of es.entries())
      expect(entry[1]).not.toEqual(en[index]?.[1]);
  });

  it('never says "Entrar" in Spanish', () => {
    const texts = Object.values(WORDS.es).map((text) =>
      typeof text === 'function' ? text('X') : text,
    );
    expect(JSON.stringify(texts)).not.toMatch(/entrar/i);
  });
});
