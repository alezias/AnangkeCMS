import { describe, expect, it } from 'vitest';
import {
  collectionName,
  collectionOfKey,
  documentName,
} from './display-name.ts';

describe('documentName', () => {
  it.each<[string, unknown, string]>([
    ['the title', { title: 'Ana', name: 'Other' }, 'Ana'],
    ['the name when there is no title', { name: 'Kofi', body: 'hi' }, 'Kofi'],
    [
      'the first string field when there is neither',
      { count: 3, label: 'Shelf', body: 'x' },
      'Shelf',
    ],
    ['the title only if it is a string', { title: 3, name: 'Ana' }, 'Ana'],
    [
      'the next rule when the title is empty',
      { title: '', name: 'Ana' },
      'Ana',
    ],
    [
      'the next rule when the title is blank',
      { title: '   ', name: 'Ana' },
      'Ana',
    ],
    ['the value as it is, untrimmed', { title: ' Ana ' }, ' Ana '],
    [
      'the first string field, skipping an empty one',
      { note: '', label: 'Shelf' },
      'Shelf',
    ],
  ])('uses %s', (_name, value, expected) => {
    expect(documentName('c/id', value)).toBe(expected);
  });

  it.each<[string, unknown]>([
    ['no string field', { count: 3, flag: true }],
    ['an empty object', {}],
    ['a null', null],
    ['a string', 'Ana'],
    ['an array of strings', ['Ana']],
    ['no value at all', undefined],
  ])('falls back to the id for %s', (_name, value) => {
    expect(documentName('authors/ana', value)).toBe('ana');
  });

  it('takes the id from the first slash only, so a nested id stays whole', () => {
    expect(documentName('blog/2025/first', undefined)).toBe('2025/first');
  });

  it('uses the whole key as the id when it has no slash', () => {
    expect(documentName('home', undefined)).toBe('home');
  });

  it('reads a hostile key as data: a __proto__ or constructor field is a field', () => {
    expect(documentName('c/id', JSON.parse('{"__proto__": "Ana"}'))).toBe(
      'Ana',
    );
    expect(documentName('c/id', JSON.parse('{"constructor": "Kofi"}'))).toBe(
      'Kofi',
    );
  });

  it('does not read a title or name inherited from the prototype', () => {
    const inherited = Object.create({
      title: 'Inherited',
      name: 'Inherited',
    }) as Record<string, unknown>;
    expect(documentName('c/id', inherited)).toBe('id');
  });

  it.each<[string, string]>([
    ['data:src/config/menu.json', 'Menu'],
    ['data:src/config/site-info.json', 'Site info'],
    ['data:src/config/social_links.yaml', 'Social links'],
    ['data:menu.json', 'Menu'],
    ['data:src\\config\\theme.json', 'Theme'],
    ['data:src/config/.env', '.env'],
    ['data:src/config/', 'Data'],
    ['data:', 'Data'],
  ])('names the data document %s by its file name: %s', (key, expected) => {
    expect(documentName(key, undefined)).toBe(expected);
  });

  it('never names a data document by its values', () => {
    expect(
      documentName('data:src/config/menu.json', {
        title: 'Not this',
        name: 'Nor this',
      }),
    ).toBe('Menu');
  });

  it('does not take a key that only contains "data:" for a data document', () => {
    expect(documentName('notes/data:x', { title: 'Real' })).toBe('Real');
  });
});

describe('collectionName', () => {
  it('uses the label when the config gives one', () => {
    expect(collectionName('homepage', 'The home')).toBe('The home');
  });

  it.each<[string, string | undefined]>([
    ['homepage', undefined],
    ['homepage', ''],
    ['homepage', '   '],
  ])('makes the slug readable for %s with the label %j', (name, label) => {
    expect(collectionName(name, label)).toBe('Homepage');
  });

  it.each<[string, string]>([
    ['homepage', 'Homepage'],
    ['blog-posts', 'Blog posts'],
    ['team_members', 'Team members'],
    ['data:src/config', 'Config'],
    ['data:src/site-info', 'Site info'],
    ['data:', 'Data'],
    ['---', '---'],
    ['Already', 'Already'],
  ])('reads the slug %s as %s', (name, expected) => {
    expect(collectionName(name)).toBe(expected);
  });

  it('keeps the label as written, untrimmed', () => {
    expect(collectionName('x', ' Spaced ')).toBe(' Spaced ');
  });
});

describe('collectionOfKey', () => {
  it.each<[string, string | undefined]>([
    ['blog/first', 'blog'],
    ['blog/2025/first', 'blog'],
    ['homepage', undefined],
    ['data:src/config/menu.json', 'data:src/config'],
    ['data:src/a/b/menu.json', 'data:src/a/b'],
    ['data:menu.json', 'data:'],
    ['data:src\\config\\menu.json', 'data:src/config'],
  ])('puts %s in %s', (key, expected) => {
    expect(collectionOfKey(key)).toBe(expected);
  });
});
