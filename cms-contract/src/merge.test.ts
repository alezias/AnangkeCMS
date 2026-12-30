import { describe, expect, it } from 'vitest';
import { keptItems, mergeValues } from './merge.ts';

describe('mergeValues', () => {
  it('takes the side that changed each field, and asks nothing', () => {
    expect(
      mergeValues(
        { title: 'A', eyebrow: 'B', seo: { title: 'C', note: 'D' } },
        { title: 'A', eyebrow: 'B', seo: { title: 'mine', note: 'D' } },
        { title: 'A', eyebrow: 'theirs', seo: { title: 'C', note: 'D' } },
      ),
    ).toStrictEqual({
      value: {
        title: 'A',
        eyebrow: 'theirs',
        seo: { title: 'mine', note: 'D' },
      },
      asked: [],
    });
  });

  it('asks nothing for a field both changed to the same value', () => {
    expect(mergeValues({ a: 1 }, { a: 2 }, { a: 2 })).toStrictEqual({
      value: { a: 2 },
      asked: [],
    });
  });

  it('asks only for the fields both changed, and holds the preferred side there', () => {
    const started = { a: 1, b: 1, c: 1 };
    const mine = { a: 2, b: 2, c: 1 };
    const theirs = { a: 3, b: 1, c: 3 };
    expect(mergeValues(started, mine, theirs)).toStrictEqual({
      value: { a: 2, b: 2, c: 3 },
      asked: [['a']],
    });
    expect(mergeValues(started, mine, theirs, 'theirs')).toStrictEqual({
      value: { a: 3, b: 2, c: 3 },
      asked: [['a']],
    });
  });

  it('keeps a field that one side added, and drops one that one side removed', () => {
    expect(
      mergeValues(
        { gone: 1, kept: 1 },
        { kept: 1, added: 2 },
        { gone: 1, kept: 1, more: 3 },
      ),
    ).toStrictEqual({ value: { kept: 1, added: 2, more: 3 }, asked: [] });
  });

  it('asks for a field one side removed and the other changed, and prefers that side’s absence', () => {
    expect(mergeValues({ a: 1 }, { a: 2 }, {})).toStrictEqual({
      value: { a: 2 },
      asked: [['a']],
    });
    expect(mergeValues({ a: 1 }, { a: 2 }, {}, 'theirs')).toStrictEqual({
      value: {},
      asked: [['a']],
    });
  });

  it('joins a group both sides added', () => {
    expect(
      mergeValues({}, { seo: { title: 'T' } }, { seo: { note: 'N' } }),
    ).toStrictEqual({
      value: { seo: { title: 'T', note: 'N' } },
      asked: [],
    });
  });

  it('takes a body as one field', () => {
    expect(
      mergeValues(
        { data: {}, body: 'one\ntwo' },
        { data: {}, body: 'ONE\ntwo' },
        { data: {}, body: 'one\nTWO' },
      ),
    ).toStrictEqual({
      value: { data: {}, body: 'ONE\ntwo' },
      asked: [['body']],
    });
  });

  it('takes a list only one side changed, whatever changed in it', () => {
    expect(
      mergeValues({ list: ['a', 'b'] }, { list: ['a', 'b'] }, { list: ['b'] }),
    ).toStrictEqual({ value: { list: ['b'] }, asked: [] });
    expect(
      mergeValues(
        { list: ['a', 'b'] },
        { list: ['b', 'a'] },
        { list: ['a', 'b'] },
      ),
    ).toStrictEqual({ value: { list: ['b', 'a'] }, asked: [] });
  });

  it('joins item by item a list both changed with its items in their places', () => {
    const item = (title: string, text: string) => ({
      type: 'hero',
      title,
      text,
    });
    expect(
      mergeValues(
        { list: [item('1', 'x'), item('2', 'y')] },
        { list: [item('mine', 'x'), item('2', 'y')] },
        { list: [item('1', 'x'), item('2', 'theirs')] },
      ),
    ).toStrictEqual({
      value: { list: [item('mine', 'x'), item('2', 'theirs')] },
      asked: [],
    });
    expect(
      mergeValues(
        { list: ['a', 'b'] },
        { list: ['c', 'b'] },
        { list: ['d', 'b'] },
      ),
    ).toStrictEqual({ value: { list: ['c', 'b'] }, asked: [['list', 0]] });
  });

  it.each([
    ['added', ['a', 'b', 'c']],
    ['removed', ['a']],
    ['moved', ['b', 'a']],
  ])(
    'takes the whole list as one field when both changed it and one %s an item',
    (_, mine) => {
      const started = { list: ['a', 'b'] };
      const theirs = { list: ['a', 'B'] };
      expect(mergeValues(started, { list: mine }, theirs)).toStrictEqual({
        value: { list: mine },
        asked: [['list']],
      });
      expect(mergeValues(started, theirs, { list: mine })).toStrictEqual({
        value: theirs,
        asked: [['list']],
      });
    },
  );

  it('sees an item that was moved and then edited', () => {
    const item = (name: string, url: string, note: string) => ({
      name,
      url,
      note,
    });
    const started = [item('a', '/a', 'n1'), item('b', '/b', 'n2')];
    const mine = [item('b', '/b', 'new'), item('a', '/a', 'n1')];
    const theirs = [item('a', '/a', 'n1'), item('b', '/b', 'other')];
    expect(mergeValues(started, mine, theirs).asked).toStrictEqual([[]]);
  });

  it('does not join two blocks of different types key by key', () => {
    const started = [{ type: 'hero', title: 'T' }];
    const mine = [{ type: 'faq', question: 'Q' }];
    const theirs = [{ type: 'hero', title: 'U' }];
    expect(
      mergeValues(started, mine, theirs, 'mine', new Set(['type'])),
    ).toStrictEqual({ value: mine, asked: [[0]] });
  });

  it('takes the whole document as one field when what the draft started from is not known', () => {
    expect(mergeValues(undefined, { a: 1 }, { a: 2 })).toStrictEqual({
      value: { a: 1 },
      asked: [[]],
    });
    expect(mergeValues(undefined, { a: 1 }, { a: 2 }, 'theirs')).toStrictEqual({
      value: { a: 2 },
      asked: [[]],
    });
    expect(mergeValues(undefined, { a: 1 }, { a: 1 })).toStrictEqual({
      value: { a: 1 },
      asked: [],
    });
  });

  it('keeps a key of the content named like a member of every object as its own field', () => {
    const value = (json: string): unknown => JSON.parse(json);
    const { value: joined } = mergeValues(
      value('{"__proto__":1,"constructor":1}'),
      value('{"__proto__":2,"constructor":1}'),
      value('{"__proto__":1,"constructor":3}'),
    );
    expect(JSON.stringify(joined)).toBe('{"__proto__":2,"constructor":3}');
  });

  const block = (title: string, text: string) => ({
    type: 'feature',
    title,
    text,
  });

  it.each([
    [
      'two fields of one item, one on each side',
      [block('A', 'a')],
      [block('mine', 'a')],
      [block('A', 'theirs')],
    ],
    [
      'an item replaced on one side and edited on the other',
      [block('A', 'a')],
      [block('New', 'new')],
      [block('A', 'edited')],
    ],
  ])(
    'asks for %s as one field, whole from either side',
    (_, was, one, other) => {
      const merge = (prefer: 'mine' | 'theirs') =>
        mergeValues({ list: was }, { list: one }, { list: other }, prefer);
      expect(merge('mine')).toStrictEqual({
        value: { list: one },
        asked: [['list', 0]],
      });
      expect(merge('theirs')).toStrictEqual({
        value: { list: other },
        asked: [['list', 0]],
      });
    },
  );

  it('asks for the outermost item both changed, of lists inside lists', () => {
    const started = [{ name: 'n', links: ['a', 'b'] }];
    const mine = [{ name: 'n', links: ['mine', 'b'] }];
    const theirs = [{ name: 'n', links: ['a', 'theirs'] }];
    expect(mergeValues(started, mine, theirs)).toStrictEqual({
      value: mine,
      asked: [[0]],
    });
  });

  it('takes the whole list when one side swapped two blocks of a type and edited them', () => {
    const [a, b] = [block('A', 'a'), block('B', 'b')];
    const mine = { list: [block('A', 'mine'), b] };
    const theirs = { list: [block('B2', 'b'), block('A2', 'a')] };
    expect(mergeValues({ list: [a, b] }, mine, theirs)).toStrictEqual({
      value: mine,
      asked: [['list']],
    });
  });

  it('never mixes the fields of two blocks, also when a swap rewrote them all', () => {
    const [a, b] = [block('A', 'a'), block('B', 'b')];
    const mine = { list: [block('A', 'mine'), b] };
    const theirs = { list: [block('B2', 'b2'), block('A2', 'a2')] };
    expect(mergeValues({ list: [a, b] }, mine, theirs)).toStrictEqual({
      value: { list: [mine.list[0], theirs.list[1]] },
      asked: [['list', 0]],
    });
  });

  const day = (text: string) => new Date(text);

  it('takes two dates of one time as equal', () => {
    expect(
      mergeValues(
        { at: day('2024-01-01') },
        { at: day('2024-02-02') },
        { at: day('2024-02-02') },
      ),
    ).toStrictEqual({ value: { at: day('2024-02-02') }, asked: [] });
  });

  it('takes the date one side changed', () => {
    const was = { at: day('2024-01-01'), to: day('2024-01-01') };
    expect(
      mergeValues(
        was,
        { at: day('2024-02-02'), to: day('2024-01-01') },
        { at: day('2024-01-01'), to: day('2024-03-03') },
      ),
    ).toStrictEqual({
      value: { at: day('2024-02-02'), to: day('2024-03-03') },
      asked: [],
    });
  });

  it('asks for a date both changed, and holds the preferred date whole', () => {
    const merge = (prefer: 'mine' | 'theirs') =>
      mergeValues(
        { at: day('2024-01-01') },
        { at: day('2024-02-02') },
        { at: day('2024-03-03') },
        prefer,
      );
    expect(merge('mine')).toStrictEqual({
      value: { at: day('2024-02-02') },
      asked: [['at']],
    });
    expect(merge('theirs')).toStrictEqual({
      value: { at: day('2024-03-03') },
      asked: [['at']],
    });
  });

  it('keeps a change from a date to an empty map, and from an empty map to a date', () => {
    const date = day('2024-01-01');
    expect(
      mergeValues({ at: date }, { at: {} }, { at: date }).value,
    ).toStrictEqual({ at: {} });
    expect(
      mergeValues({ at: {} }, { at: {} }, { at: date }).value,
    ).toStrictEqual({ at: date });
  });

  it('takes two dates that are no date as equal', () => {
    expect(
      mergeValues(undefined, { at: day('x') }, { at: day('y') }).asked,
    ).toStrictEqual([]);
  });

  it('finds items with dates in their places', () => {
    const item = (at: string, note: string) => ({ at: day(at), note });
    const [a, b] = [item('2024-01-01', 'n'), item('2024-02-02', 'n')];
    const merged = mergeValues(
      [a, b],
      [item('2024-01-01', 'mine'), b],
      [a, item('2024-02-02', 'theirs')],
    );
    expect(merged).toStrictEqual({
      value: [item('2024-01-01', 'mine'), item('2024-02-02', 'theirs')],
      asked: [],
    });
  });

  it.each([
    ['lists of different lengths', ['a'], ['a', 'b']],
    ['groups with different keys', { a: undefined }, { b: undefined }],
    ['groups of different sizes', {}, { a: 1 }],
    ['a list and a group', [], {}],
    ['a group and null', {}, null],
  ])('does not take %s as equal', (_, one, other) => {
    expect(mergeValues(undefined, one, other).asked).toStrictEqual([[]]);
    expect(mergeValues(undefined, other, one).asked).toStrictEqual([[]]);
  });

  it('compares lists and groups by what they hold, keys in any order', () => {
    expect(
      mergeValues(
        undefined,
        { a: [1, { b: 2 }], c: 3 },
        { c: 3, a: [1, { b: 2 }] },
      ).asked,
    ).toStrictEqual([]);
  });

  it('counts values equal as the caller says', () => {
    const anyCase = (one: unknown, other: unknown) =>
      String(one).toLowerCase() === String(other).toLowerCase();
    expect(mergeValues('a', 'A', 'b', 'mine', [], anyCase)).toStrictEqual({
      value: 'b',
      asked: [],
    });
  });
});

describe('keptItems', () => {
  const same = Object.is;

  it('is true for a list whose items were edited in their places', () => {
    expect(keptItems(['a', 'b'], ['a', 'c'], same)).toBe(true);
    expect(keptItems([], [], same)).toBe(true);
  });

  it('is true for a list with equal items, one of them edited', () => {
    expect(keptItems(['a', 'a', 'b'], ['a', 'a', 'c'], same)).toBe(true);
  });

  it('does not compare an unchanged item with the others', () => {
    const compared: unknown[][] = [];
    const recording = (one: unknown, other: unknown): boolean => {
      compared.push([one, other]);
      return one === other;
    };
    expect(keptItems(['a', 'b'], ['a', 'b'], recording)).toBe(true);
    expect(compared).toStrictEqual([
      ['a', 'a'],
      ['b', 'b'],
    ]);
  });

  it.each([
    ['a list with an item more', ['a', 'b'], ['a', 'b', 'c']],
    ['a list with an item less', ['a', 'b'], ['a']],
    ['a list with its items moved', ['a', 'b'], ['b', 'a']],
    ['a text for a list', ['a', 'b'], 'ab'],
    ['a list for a text', 'ab', ['a', 'b']],
    ['nothing', undefined, undefined],
  ])('is false for %s', (_, base, side) => {
    expect(keptItems(base, side, same)).toBe(false);
  });
});
