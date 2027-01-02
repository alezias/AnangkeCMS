import { describe, expect, it } from 'vitest';
import { emailOf } from './email.ts';

describe('emailOf', () => {
  it.each([
    ['ana@example.org', 'ana@example.org'],
    ['  Ana.Maria+cms@Example.org ', 'Ana.Maria+cms@Example.org'],
    // A browser takes a host with no dot.
    ['ana@localhost', 'ana@localhost'],
  ])('reads %j', (text, email) => {
    expect(emailOf(text)).toBe(email);
  });

  it.each([
    '',
    ' ',
    'ana',
    'ana@',
    '@example.org',
    'a b@example.org',
    'ana@example.org\nx',
    `${'a'.repeat(250)}@b.co`,
  ])('refuses %j', (text) => {
    expect(emailOf(text)).toBeUndefined();
  });
});
