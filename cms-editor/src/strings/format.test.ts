import { describe, expect, it } from 'vitest';
import { minuteOf, numberOf, timeOf } from './format.ts';

describe('numberOf', () => {
  it('groups the thousands in the locale form', () => {
    expect(numberOf(1234, 'en')).toBe('1,234');
    expect(numberOf(1234, 'de')).toBe('1.234');
    expect(numberOf(12345, 'es')).toBe('12.345');
  });

  it('keeps zero and fractions as the locale writes them', () => {
    expect(numberOf(0, 'en')).toBe('0');
    expect(numberOf(2.5, 'en')).toBe('2.5');
    expect(numberOf(2.5, 'es')).toBe('2,5');
  });
});

describe('timeOf', () => {
  it('formats an ISO date as hours, minutes and seconds in the given time zone', () => {
    expect(timeOf('2026-12-06T10:05:09Z', 'en', 'UTC')).toBe('10:05:09');
    expect(timeOf('2026-12-06T10:05:09Z', 'en', 'Asia/Tokyo')).toBe('19:05:09');
    expect(timeOf('2026-12-06T22:05:09Z', 'es', 'UTC')).toBe('22:05:09');
  });

  it('uses the time zone of the browser when none is given', () => {
    const iso = '2026-12-06T10:05:09Z';
    const local = new Intl.DateTimeFormat('en', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso));
    expect(timeOf(iso, 'en')).toBe(local);
  });

  it('returns a text that is not a date as it is', () => {
    expect(timeOf('not a date', 'en')).toBe('not a date');
    expect(timeOf('', 'es')).toBe('');
  });
});

describe('minuteOf', () => {
  it('formats an ISO date as hours and minutes in the given time zone', () => {
    expect(minuteOf('2026-12-06T10:05:09Z', 'en', 'UTC')).toBe('10:05');
    expect(minuteOf('2026-12-06T10:05:09Z', 'en', 'Asia/Tokyo')).toBe('19:05');
    expect(minuteOf('2026-12-06T22:05:09Z', 'es', 'UTC')).toBe('22:05');
  });

  it('returns a text that is not a date as it is', () => {
    expect(minuteOf('not a date', 'en')).toBe('not a date');
  });
});
