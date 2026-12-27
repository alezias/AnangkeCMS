import type { FieldNode } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import { standsAloneOf, tagTextOf } from './field-tag.ts';

/** A field node of the given kind, with the flags the test sets. */
function node(part: Record<string, unknown> & { kind: FieldNode['kind'] }) {
  return { path: 'x', label: 'Ancla', hidden: false, ...part } as FieldNode;
}

const WORDS = { yes: 'Sí', no: 'No' };

describe('tagTextOf', () => {
  it('shows the label alone for an empty value', () => {
    expect(tagTextOf(node({ kind: 'string' }), '', WORDS)).toBe('Ancla');
  });

  it('shows the label, a colon and the value', () => {
    expect(tagTextOf(node({ kind: 'string' }), 'por-que', WORDS)).toBe(
      'Ancla: por-que',
    );
  });

  it('keeps a label whole, however long it is', () => {
    const label = 'a'.repeat(60);
    expect(tagTextOf(node({ kind: 'string', label }), '', WORDS)).toBe(label);
  });

  it('keeps a value of exactly 40 characters whole, and cuts one of 41 to 40 with an ellipsis', () => {
    const value = 'b'.repeat(40);
    expect(tagTextOf(node({ kind: 'string' }), value, WORDS)).toBe(
      `Ancla: ${value}`,
    );
    expect(tagTextOf(node({ kind: 'string' }), `${value}c`, WORDS)).toBe(
      `Ancla: ${value}…`,
    );
  });

  it('counts characters, so a cut never splits a pair of UTF-16 units', () => {
    const value = `${'a'.repeat(39)}😀b`;
    expect(tagTextOf(node({ kind: 'string' }), value, WORDS)).toBe(
      `Ancla: ${'a'.repeat(39)}😀…`,
    );
  });
});

describe('the value of a tag', () => {
  it('reads a switch as yes or no, in lower case', () => {
    expect(tagTextOf(node({ kind: 'boolean' }), true, WORDS)).toBe('Ancla: sí');
    expect(tagTextOf(node({ kind: 'boolean' }), false, WORDS)).toBe(
      'Ancla: no',
    );
  });

  it('reads a switch that is not on as no, and an unset one too', () => {
    expect(tagTextOf(node({ kind: 'boolean' }), undefined, WORDS)).toBe(
      'Ancla: no',
    );
    expect(tagTextOf(node({ kind: 'boolean' }), 'x', WORDS)).toBe('Ancla: no');
  });

  it('reads a nullable switch with no value as nothing, so the label stands alone', () => {
    const nullable = node({ kind: 'boolean', nullable: true });
    expect(tagTextOf(nullable, null, WORDS)).toBe('Ancla');
    expect(tagTextOf(nullable, undefined, WORDS)).toBe('Ancla');
    expect(tagTextOf(nullable, true, WORDS)).toBe('Ancla: sí');
    expect(tagTextOf(nullable, false, WORDS)).toBe('Ancla: no');
  });

  it('reads a choice, a text and a number as their text', () => {
    expect(tagTextOf(node({ kind: 'enum', options: ['a'] }), 'a', WORDS)).toBe(
      'Ancla: a',
    );
    expect(tagTextOf(node({ kind: 'number' }), 3, WORDS)).toBe('Ancla: 3');
    expect(tagTextOf(node({ kind: 'number' }), '', WORDS)).toBe('Ancla');
  });

  it('reads a value that is not text as nothing', () => {
    expect(tagTextOf(node({ kind: 'enum', options: [] }), true, WORDS)).toBe(
      'Ancla',
    );
    expect(tagTextOf(node({ kind: 'json' }), { a: 1 }, WORDS)).toBe('Ancla');
  });

  it('reads a reference by the name of its document, keyed by its collection and id', () => {
    const nameOf = vi.fn((key: string) =>
      key === 'pages/one' ? 'Uno' : undefined,
    );
    const reference = node({ kind: 'reference', collection: 'pages' });
    expect(tagTextOf(reference, 'one', WORDS, nameOf)).toBe('Ancla: Uno');
    expect(nameOf).toHaveBeenCalledWith('pages/one');
  });

  it('reads a reference by its id while its name is not known, or when there is no name source', () => {
    const reference = node({ kind: 'reference', collection: 'pages' });
    expect(tagTextOf(reference, 'two', WORDS, () => undefined)).toBe(
      'Ancla: two',
    );
    expect(tagTextOf(reference, 'two', WORDS)).toBe('Ancla: two');
    expect(tagTextOf(reference, { id: 'two' }, WORDS)).toBe('Ancla: two');
  });

  it('reads a reference with no id as nothing', () => {
    const reference = node({ kind: 'reference', collection: 'pages' });
    expect(tagTextOf(reference, '', WORDS, () => 'x')).toBe('Ancla');
    expect(tagTextOf(reference, null, WORDS, () => 'x')).toBe('Ancla');
  });
});

describe('standsAloneOf', () => {
  it.each([
    'string',
    'text',
    'number',
    'boolean',
    'date',
    'enum',
    'reference',
    'json',
  ] as const)(
    'lets a %s field stand alone on the corner of the preview',
    (kind) => {
      expect(standsAloneOf(node({ kind }))).toBe(true);
    },
  );

  it('keeps an image, a body and a public image off the corner, and a plain string on it', () => {
    expect(standsAloneOf(node({ kind: 'image' }))).toBe(false);
    expect(standsAloneOf(node({ kind: 'markdown' }))).toBe(false);
    expect(standsAloneOf(node({ kind: 'string', publicImage: true }))).toBe(
      false,
    );
    expect(standsAloneOf(node({ kind: 'string', publicImage: false }))).toBe(
      true,
    );
    expect(standsAloneOf(node({ kind: 'string' }))).toBe(true);
  });
});

describe('tagTextOf: a key the document leaves out shows what its widget shows', () => {
  it.each<[string, FieldNode, string]>([
    [
      'a switch with a true default',
      node({ kind: 'boolean', default: true }),
      'Ancla: sí',
    ],
    [
      'a switch with a false default',
      node({ kind: 'boolean', default: false }),
      'Ancla: no',
    ],
    ['a switch with no default', node({ kind: 'boolean' }), 'Ancla: no'],
    [
      'a nullable switch with a true default',
      node({ kind: 'boolean', nullable: true, default: true }),
      'Ancla: sí',
    ],
    [
      'a nullable switch with no default',
      node({ kind: 'boolean', nullable: true }),
      'Ancla',
    ],
    [
      'a choice with an option as its default',
      node({ kind: 'enum', options: ['wide', 'narrow'], default: 'narrow' }),
      'Ancla: narrow',
    ],
    [
      'a choice with no default',
      node({ kind: 'enum', options: ['wide'] }),
      'Ancla',
    ],
  ])('shows the tag for %s', (_name, field, text) => {
    expect(tagTextOf(field, undefined, WORDS)).toBe(text);
  });
});
