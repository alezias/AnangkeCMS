import type { FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { formTextOf } from './form-text.ts';

const words = { yes: 'Yes', no: 'No' };

function node(kind: string, extra: object = {}): FieldNode {
  return { key: 'f', label: 'F', kind, ...extra } as unknown as FieldNode;
}

describe('formTextOf', () => {
  it.each(['list', 'group', 'union'])('has no line for a %s', (kind) => {
    expect(formTextOf(node(kind), 'x', words)).toBeUndefined();
    expect(formTextOf(node(kind), undefined, words)).toBeUndefined();
  });

  it.each([undefined, null, ''])('reads %j as empty', (value) => {
    expect(formTextOf(node('string'), value, words)).toBe('');
  });

  it('reads a switch with the given words', () => {
    expect(formTextOf(node('boolean'), true, words)).toBe('Yes');
    expect(formTextOf(node('boolean'), false, words)).toBe('No');
  });

  it('reads a reference by its name, by its id while the name is unknown, and not at all without an id', () => {
    const reference = node('reference', { collection: 'authors' });
    const nameOf = (key: string): string | undefined =>
      key === 'authors/ada' ? 'Ada Byron' : undefined;
    expect(formTextOf(reference, 'ada', words, nameOf)).toBe('Ada Byron');
    expect(formTextOf(reference, 'gone', words, nameOf)).toBe('gone');
    expect(formTextOf(reference, 'ada', words)).toBe('ada');
    expect(formTextOf(reference, 3, words)).toBeUndefined();
  });

  it('reads JSON as its text, and no other object', () => {
    expect(formTextOf(node('json'), { a: 1 }, words)).toBe('{"a":1}');
    expect(formTextOf(node('string'), { a: 1 }, words)).toBeUndefined();
  });

  it('reads a date as its input shows it, and keeps a text the input cannot show', () => {
    expect(formTextOf(node('date'), '2026-02-03', words)).toBe('2026-02-03');
    expect(formTextOf(node('date'), 'soon', words)).toBe('soon');
    expect(formTextOf(node('string'), 'soon', words)).toBe('soon');
    expect(formTextOf(node('number'), 0, words)).toBe('0');
  });

  it('names an image by its file', () => {
    expect(formTextOf(node('image'), '../images/a.png', words)).toBe('a.png');
    expect(
      formTextOf(node('string', { publicImage: true }), '/i/b.png', words),
    ).toBe('b.png');
    expect(formTextOf(node('string'), '/i/b.png', words)).toBe('/i/b.png');
  });
});
