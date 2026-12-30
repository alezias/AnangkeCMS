import { describe, expect, it } from 'vitest';
import { isLocated, pageShows, pageToShow } from './document-page.ts';
import type { ShownFields } from './field-map.ts';

const probe = (
  body: (string | number)[][],
  allocated: (string | number)[][],
  skipped: (string | number)[][] = [],
): ShownFields => ({
  path: '/about',
  complete: true,
  documents: new Map([
    ['crew/ana', { body, head: [], allocated, skipped, places: [] }],
  ]),
});

describe('pageShows', () => {
  it.each([
    ['a located field, read or not', probe([['name']], [['name']]), [], true],
    ['no located field', probe([], [['name']]), ['crew/ana'], false],
    [
      'a field the probe left out, and the page reads it',
      probe([], [['name']], [['bio']]),
      ['crew/ana'],
      true,
    ],
    ['no token, and the page reads it', probe([], []), ['crew/ana'], true],
    ['no token, and the page does not', probe([], []), ['crew/bo'], false],
    ['no probe, and the page reads it', undefined, ['crew/ana'], true],
    ['no probe, and the page does not', undefined, [], false],
  ])('answers for %s', (_name, evidence, reads, shows) => {
    expect(pageShows('crew/ana', evidence, reads)).toBe(shows);
  });
});

describe('isLocated', () => {
  it.each([
    ['a field in the body', probe([['name']], [['name']]), true],
    ['no field in the body', probe([], [['name']]), false],
    ['no probe', undefined, false],
  ])('answers for %s', (_name, evidence, located) => {
    expect(isLocated('crew/ana', evidence)).toBe(located);
  });
});

describe('pageToShow', () => {
  const ask = (overrides: Partial<Parameters<typeof pageToShow>[0]>) =>
    pageToShow({
      opened: 'content',
      page: '/crew',
      own: false,
      current: '/about',
      shows: false,
      ...overrides,
    });

  it('stays on the page it is on', () => {
    expect(ask({ current: '/crew/', own: true })).toBeUndefined();
  });

  it.each(['content', 'elsewhere'] as const)(
    'goes to a page when the one on screen does not show the document (%s)',
    (opened) => {
      expect(ask({ opened })).toBe('/crew');
    },
  );

  it.each(['content', 'elsewhere'] as const)(
    'stays on a page that shows a document with no page of its own (%s)',
    (opened) => {
      expect(ask({ opened, shows: true })).toBeUndefined();
    },
  );

  it('goes from All site content to a page of its own, also from a page that shows it', () => {
    expect(ask({ own: true, shows: true })).toBe('/crew');
    expect(
      ask({ own: true, shows: true, opened: 'elsewhere' }),
    ).toBeUndefined();
  });
});
