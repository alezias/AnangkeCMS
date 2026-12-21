import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { addItemLabelOf, lowerInitial } from './item-add-label.ts';

describe('lowerInitial', () => {
  it.each([
    ['Feature', 'feature'],
    ['feature', 'feature'],
    ['Característica', 'característica'],
    ['Ñandú', 'ñandú'],
    ['A', 'a'],
    ['', ''],
    ['Meta title', 'meta title'],
  ])('lowers the first letter of %j to %j', (text, lowered) => {
    expect(lowerInitial(text)).toBe(lowered);
  });

  it.each(['FAQ', 'FAQ item', 'URL'])(
    'keeps the acronym %j as it is',
    (text) => {
      expect(lowerInitial(text)).toBe(text);
    },
  );

  it('keeps a single capital after a lower-case letter, as in "iOS"', () => {
    expect(lowerInitial('iOS')).toBe('iOS');
  });
});

describe('addItemLabelOf', () => {
  it('names an item with its own label: "Add" and the label in sentence case', () => {
    expect(addItemLabelOf(en, 'Features', 'Feature')).toBe('Add feature');
    expect(addItemLabelOf(es, 'Características', 'Característica')).toBe(
      'Añadir característica',
    );
    expect(addItemLabelOf(en, 'Questions', 'FAQ')).toBe('Add FAQ');
  });

  it('names an item without one after its list: "Add to" the list label', () => {
    expect(addItemLabelOf(en, 'Features', undefined)).toBe('Add to Features');
    expect(addItemLabelOf(es, 'Características', undefined)).toBe(
      'Añadir a Características',
    );
  });

  it('never makes a singular: the list label is used as it is', () => {
    expect(addItemLabelOf(en, 'Entries', undefined)).toBe('Add to Entries');
  });
});
