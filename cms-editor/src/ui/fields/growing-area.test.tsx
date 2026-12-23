import { describe, expect, it } from 'vitest';
import { scrollAmount, textOf, textValue } from './growing-area.tsx';

describe('scrollAmount', () => {
  it('does not move the form while the caret line is above the limit', () => {
    expect(scrollAmount(599, 600, 22)).toBe(0);
  });

  it('does not move the form when the caret line is exactly at the limit', () => {
    expect(scrollAmount(600, 600, 22)).toBe(0);
  });

  it('moves the form by the growth when the growth is more than the part below the limit', () => {
    expect(scrollAmount(610, 600, 22)).toBe(22);
  });

  it('moves the form by the part below the limit when the field did not grow', () => {
    expect(scrollAmount(640, 600, 0)).toBe(40);
  });

  it('moves the form by the part below the limit when the field shrank', () => {
    expect(scrollAmount(640, 600, -10)).toBe(40);
  });
});

describe('textOf', () => {
  it('returns the text of a string value', () => {
    expect(textOf('Hello')).toBe('Hello');
  });

  it('returns the empty text for a value that is not a string', () => {
    expect(textOf(null)).toBe('');
    expect(textOf(7)).toBe('');
  });
});

describe('textValue', () => {
  it('returns null for an empty text of a nullable field', () => {
    expect(textValue('', true)).toBeNull();
  });

  it('returns the empty text for an empty text of a field that is not nullable', () => {
    expect(textValue('', false)).toBe('');
  });

  it('returns a text that is not empty as it is', () => {
    expect(textValue('Hi', true)).toBe('Hi');
  });
});
