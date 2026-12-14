import { describe, expect, it } from 'vitest';
import { foldText } from './fold-text.ts';

describe('foldText', () => {
  it.each([
    ['Ábaco', 'abaco'],
    ['abaco', 'abaco'],
    ['ÉCOLE', 'ecole'],
    ['Señor', 'senor'],
    ['Crème brûlée', 'creme brulee'],
    ['', ''],
  ])('folds %j to %j', (text, folded) => {
    expect(foldText(text)).toBe(folded);
  });

  it('folds a decomposed accent the same as the precomposed letter', () => {
    expect(foldText('á')).toBe('a');
    expect(foldText('á')).toBe('a');
  });

  it('keeps a letter that has no accent-free form', () => {
    expect(foldText('Straße')).toBe('straße');
  });
});
