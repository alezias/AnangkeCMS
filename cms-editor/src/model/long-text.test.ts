import { describe, expect, it } from 'vitest';
import { LONG_TEXT_OVER, oneLine, textShapeOf } from './long-text.ts';

describe('textShapeOf', () => {
  it('keeps an input for a short, empty or missing value', () => {
    expect(textShapeOf('x'.repeat(LONG_TEXT_OVER))).toBe('line');
    expect(textShapeOf('')).toBe('line');
    expect(textShapeOf(undefined)).toBe('line');
    expect(textShapeOf(null)).toBe('line');
    expect(textShapeOf(7)).toBe('line');
  });

  it('takes a one-line area for a value over 60 characters with no line break', () => {
    expect(LONG_TEXT_OVER).toBe(60);
    expect(textShapeOf('x'.repeat(61))).toBe('area-one-line');
  });

  it('takes an area that keeps line breaks for a value with any line break', () => {
    expect(textShapeOf('a\nb')).toBe('area');
    expect(textShapeOf('a\rb')).toBe('area');
    expect(textShapeOf(`${'x'.repeat(80)}\n`)).toBe('area');
  });
});

describe('oneLine', () => {
  it('turns each line break into one space, a CR LF pair into one', () => {
    expect(oneLine('a\nb\rc\r\nd')).toBe('a b c d');
    expect(oneLine('a\n\nb')).toBe('a  b');
    expect(oneLine('plain')).toBe('plain');
    expect(oneLine('')).toBe('');
  });
});
