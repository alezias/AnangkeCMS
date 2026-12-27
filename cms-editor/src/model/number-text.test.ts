import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import {
  arrowNumber,
  heldWords,
  numberText,
  readNumber,
  steppedNumber,
  valueRead,
} from './number-text.ts';

describe('readNumber', () => {
  it.each<[string, number]>([
    ['0', 0],
    ['1250', 1250],
    [' 12 ', 12],
    ['007', 7],
    ['-3', -3],
    ['12,50', 12.5],
    ['12.50', 12.5],
    ['12.', 12],
    ['12,', 12],
    [',5', 0.5],
    ['.5', 0.5],
    ['-,5', -0.5],
    ['0.250', 0.25],
    ['0,250', 0.25],
    ['1250.000', 1250],
    ['1.2500', 1.25],
    ['1.25', 1.25],
    ['1.250,', 1250],
    ['1,250.', 1250],
    ['1.250,00', 1250],
    ['1,250.00', 1250],
    ['-1.250.000,5', -1250000.5],
    ['12,500,000.25', 12500000.25],
    ['1.250.000', 1250000],
    ['1,250,000', 1250000],
    ['-12.500.000', -12500000],
    ['1.250.000,', 1250000],
    ['1e3', 1000],
    ['1,5E-2', 0.015],
  ])('reads %j as %d', (text, value) => {
    expect(readNumber(text, false)).toEqual({ kind: 'number', value });
  });

  it.each<[string, number, number]>([
    ['1.250', 1250, 1.25],
    ['1,250', 1250, 1.25],
    ['12,500', 12500, 12.5],
    ['-125.000', -125000, -125],
  ])('reads %s two ways, and a whole number one way', (text, whole, part) => {
    expect(readNumber(text, false)).toEqual({
      kind: 'two',
      choices: [whole, part],
    });
    expect(readNumber(text, true)).toEqual({ kind: 'number', value: whole });
  });

  it.each(['', '  '])('reads %j as nothing typed', (text) => {
    expect(readNumber(text, false)).toEqual({ kind: 'empty' });
  });

  it.each([
    '-',
    '.',
    ',',
    '-.',
    '1e',
    '1,5e+',
    '2e-',
    '1.250.',
    '1.250.0',
    '1.250.00',
    '1,250,',
    '1,250,0',
    '1,250,00',
    '-12.500.000.',
  ])('waits for the rest of %j', (text) => {
    expect(readNumber(text, false)).toEqual({ kind: 'partial' });
  });

  it.each([
    'abc',
    '1.2.3',
    '1.250.0000',
    '1.2500.000',
    '0.250.000',
    '1.250,000,000',
    '1.250..',
    '1250.000.',
    '0.250.',
    '1.25.',
    '0.250,00',
    '1250.000,00',
    '1.25,00',
    '1.250,00,0',
    '1 250',
    '+5',
    '--1',
    '5-',
    '1.250 €',
    '0x10',
    'Infinity',
    'NaN',
    '1e400',
    'e5',
  ])('takes %j for no number', (text) => {
    expect(readNumber(text, false)).toEqual({ kind: 'none' });
    expect(valueRead(text, false)).toBeUndefined();
  });

  it('gives the value of a text that reads one way only', () => {
    expect(valueRead('1,5', false)).toBe(1.5);
    expect(valueRead('1.250', false)).toBeUndefined();
    expect(valueRead('1.250', true)).toBe(1250);
  });
});

describe('numberText and steppedNumber', () => {
  it('writes a number with the sign of the language and no thousands marks', () => {
    expect(numberText(1250.5, ',')).toBe('1250,5');
    expect(numberText(1250.5, '.')).toBe('1250.5');
  });

  it.each<[number, number, number]>([
    [0.1, 0.2, 0.3],
    [0.3, -0.1, 0.2],
    [2, -1, 1],
    [1.25, 1, 2.25],
    [1234567890123456, 1, 1234567890123457],
    [1000000000000000, 1, 1000000000000001],
    [1e-7, 1e-7, 2e-7],
    [1.5e-7, 1, 1.00000015],
    [1e21, 1, 1e21],
  ])('moves %d by %d to %d', (value, by, next) => {
    expect(steppedNumber(value, by)).toBe(next);
  });
});

describe('arrowNumber', () => {
  it.each<[number, number, object, number | undefined]>([
    [5, 1, {}, 6],
    [9, 1, { maximum: 10 }, 10],
    [9.5, 1, { maximum: 10 }, 10],
    [10, 1, { maximum: 10 }, undefined],
    [12, 1, { maximum: 10 }, undefined],
    [12, -1, { maximum: 10 }, 10],
    [1, -1, { minimum: 1 }, undefined],
    [1.5, -1, { minimum: 1 }, 1],
    [0, 1, { minimum: 5 }, 5],
    [1, -1, { exclusiveMinimum: 0 }, undefined],
    [2, -1, { exclusiveMinimum: 0 }, 1],
    [9, 1, { exclusiveMaximum: 10 }, undefined],
    [8, 1, { exclusiveMaximum: 10 }, 9],
  ])('from %d by %d within %j gives %s', (value, by, limits, next) => {
    expect(arrowNumber(value, by, limits)).toBe(next);
  });
});

describe('heldWords', () => {
  it('asks which number, or says there is none', () => {
    expect(heldWords('1.250', en)).toBe('Which one? 1250 · 1.25');
    expect(heldWords('1.250', es)).toBe('¿Cuál es? 1250 · 1,25');
    expect(heldWords('abc', en)).toBe('not a number');
    expect(heldWords('-', es)).toBe('no es un número');
  });
});
