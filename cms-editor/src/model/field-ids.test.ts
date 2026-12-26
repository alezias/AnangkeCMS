import { describe, expect, it } from 'vitest';
import {
  idOf,
  idOfBlockDescription,
  idOfChild,
  idOfDescription,
  idOfItemDescription,
  idOfPath,
  idOfRow,
  idOfRowBody,
} from './field-ids.ts';

describe('the ids of the form', () => {
  it('builds the id of a top-level key, a row and a child', () => {
    expect(idOf('title')).toBe('field-title');
    expect(idOfRow('field-blocks', 2)).toBe('field-blocks-2');
    expect(idOfChild('field-meta', 'name')).toBe('field-meta-name');
  });

  it('encodes a hyphen and a dot in a key, so no two keys share an id', () => {
    expect(idOf('a-b')).toBe('field-a%2Db');
    expect(idOfChild(idOf('a'), 'b-c')).toBe('field-a-b%2Dc');
    expect(idOfChild(idOf('a'), 'b-c')).not.toBe(idOfChild(idOf('a-b'), 'c'));
    expect(idOf('a.b')).toBe('field-a.b');
    expect(idOf('a b')).toBe('field-a%20b');
  });

  it('gives the id of a segment path the way the form builds it', () => {
    const built = idOfChild(
      idOfChild(idOfRow(idOf('blocks'), 0), 'meta'),
      'x-y',
    );
    expect(idOfPath(['blocks', 0, 'meta', 'x-y'])).toBe(built);
    expect(built).toBe('field-blocks-0-meta-x%2Dy');
  });

  it('gives a row body an id that no field has', () => {
    const row = idOfRow(idOf('blocks'), 3);
    expect(idOfRowBody(row)).toBe('field-blocks-3%body');
    for (const key of ['body', '%body', '%25body', 'bo', '~body', '0%body'])
      expect(idOfChild(row, key)).not.toBe(idOfRowBody(row));
    expect(idOfRowBody(idOfChild(row, 'meta'))).not.toBe(idOfRowBody(row));
  });

  it.each([
    [['a.b', 'c'], 'field-a.b-c'],
    [['a', 'b.c'], 'field-a-b.c'],
    [['constructor', 'label'], 'field-constructor-label'],
    [['__proto__'], 'field-__proto__'],
    [['toString', 0], 'field-toString-0'],
    [[], 'field-'],
  ] as const)('gives the id of the path %j', (path, id) => {
    expect(idOfPath(path)).toBe(id);
  });
});

describe('the ids of the help text', () => {
  it('builds the id of a field`s help text and of a block`s, from the field`s id', () => {
    expect(idOfDescription('field-greeting')).toBe('field-greeting%help');
    expect(idOfBlockDescription('field-blocks-0')).toBe('field-blocks-0%block');
  });

  it('builds the id of the help text a list of simple values draws once for its items', () => {
    expect(idOfItemDescription('field-tags')).toBe('field-tags%item');
  });

  it('never meets the id of another control, whatever the key', () => {
    const ids = new Set<string>();
    for (const key of ['help', 'a', 'a%help', 'block', 'a-b']) {
      const field = idOf(key);
      for (const id of [
        field,
        idOfDescription(field),
        idOfBlockDescription(field),
        idOfRowBody(field),
      ])
        ids.add(id);
    }
    expect(ids.size).toBe(20);
  });
});
