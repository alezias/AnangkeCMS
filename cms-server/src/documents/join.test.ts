import { describe, expect, it } from 'vitest';
import { discriminatorsOf, joinSides } from './join.ts';

const day = (text: string) => new Date(text);

describe('joinSides', () => {
  it('takes the side that changed each field, and leaves nothing open', () => {
    expect(
      joinSides({
        base: { name: 'North loop', length: 4 },
        saved: { name: 'North walk', length: 4 },
        upstream: { name: 'North loop', length: 5, level: 'easy' },
      }),
    ).toStrictEqual({
      value: { name: 'North walk', length: 5, level: 'easy' },
      clashed: false,
      open: [],
    });
  });

  it('keeps the saved value of a field both changed, and names the field', () => {
    expect(
      joinSides({
        base: { name: 'a', length: 1 },
        saved: { name: 'b', length: 1 },
        upstream: { name: 'c', length: 2 },
      }),
    ).toStrictEqual({
      value: { name: 'b', length: 2 },
      clashed: true,
      open: [['name']],
    });
  });

  it('names the whole document when both sides made it, unless they made the same', () => {
    expect(
      joinSides({ base: undefined, saved: { a: 1 }, upstream: { a: 2 } }),
    ).toStrictEqual({ value: { a: 1 }, clashed: true, open: [[]] });
    expect(
      joinSides({ base: undefined, saved: { a: 1 }, upstream: { a: 1 } }),
    ).toStrictEqual({ value: { a: 1 }, clashed: false, open: [] });
  });

  it('does not join two blocks of different types field by field', () => {
    const sides = {
      base: { lead: { type: 'photo', alt: 'x' } },
      saved: { lead: { type: 'quote', alt: 'x' } },
      upstream: { lead: { type: 'photo', alt: 'y' } },
    };
    expect(joinSides(sides, [], ['type'])).toStrictEqual({
      value: sides.saved,
      clashed: true,
      open: [['lead']],
    });
    expect(joinSides(sides).clashed).toBe(false);
  });

  describe('dates', () => {
    const was = day('2024-05-01');

    it('takes a date a save wrote as text for the date it was, so upstream’s change wins', () => {
      expect(
        joinSides({
          base: { at: was },
          saved: { at: was.toISOString() },
          upstream: { at: day('2024-06-01') },
        }),
      ).toStrictEqual({
        value: { at: day('2024-06-01') },
        clashed: false,
        open: [],
      });
    });

    it('keeps upstream’s form of a date nobody changed, also in a group and in a list only the save changed', () => {
      const text = was.toISOString();
      expect(
        joinSides({
          base: { at: was, season: { from: was, note: 'a' }, walks: [was] },
          saved: {
            at: text,
            season: { from: text, note: 'b' },
            walks: ['new', text],
          },
          upstream: {
            at: was,
            season: { from: was, note: 'a' },
            walks: [was],
            more: 1,
          },
        }).value,
      ).toStrictEqual({
        at: was,
        season: { from: was, note: 'b' },
        walks: ['new', was],
        more: 1,
      });
    });

    it.each(['2024-06-01', '2024-06-01T00:00:00Z', '2024-06-01T02:00+02:00'])(
      'takes %s for a date of the same time',
      (saved) => {
        const at = day('2024-06-01');
        expect(
          joinSides({
            base: { at: was },
            saved: { at: saved },
            upstream: { at },
          }),
        ).toStrictEqual({ value: { at }, clashed: false, open: [] });
      },
    );

    it.each([
      '2024-06-02',
      '2024-06-01T00:00:00',
      '1 June 2024',
      'on 2024-06-01',
      '2024-06-01 or so',
    ])('does not take %s for the date', (saved) => {
      expect(
        joinSides({
          base: { at: was },
          saved: { at: saved },
          upstream: { at: day('2024-06-01') },
        }),
      ).toStrictEqual({ value: { at: saved }, clashed: true, open: [['at']] });
    });

    it('does not take a date for an empty group', () => {
      expect(
        joinSides({
          base: { at: was },
          saved: { at: {} },
          upstream: { at: was },
        }).value,
      ).toStrictEqual({ at: {} });
    });
  });

  describe('fields left open by an earlier join', () => {
    it('stays open while the values differ, though this join has no clash', () => {
      expect(
        joinSides(
          {
            base: { name: 'dev', length: 1 },
            saved: { name: 'mine', length: 1 },
            upstream: { name: 'dev', length: 2 },
          },
          [['name']],
        ),
      ).toStrictEqual({
        value: { name: 'mine', length: 2 },
        clashed: false,
        open: [['name']],
      });
    });

    it('closes once upstream has the saved value, or neither has the field', () => {
      expect(
        joinSides(
          {
            base: { name: 'dev', gone: 1 },
            saved: { name: 'mine' },
            upstream: { name: 'mine' },
          },
          [['name'], ['gone']],
        ).open,
      ).toStrictEqual([]);
    });

    it('keeps an item’s position while its list keeps its items in place', () => {
      expect(
        joinSides(
          {
            base: { stops: ['dev', 'b'] },
            saved: { stops: ['mine', 'b'] },
            upstream: { stops: ['dev', 'c'] },
          },
          [['stops', 0]],
        ).open,
      ).toStrictEqual([['stops', 0]]);
    });

    it.each([
      ['the save added an item', ['new', 'mine', 'b'], ['dev', 'b']],
      ['the save removed an item', ['mine'], ['dev', 'b']],
      ['the save moved an item', ['b', 'mine'], ['dev', 'b']],
      ['upstream added an item', ['mine', 'b'], ['new', 'dev', 'b']],
      ['upstream removed an item', ['mine', 'b'], ['b']],
      ['upstream moved an item', ['mine', 'b'], ['b', 'dev']],
    ])('names the whole list once %s', (_, saved, upstream) => {
      expect(
        joinSides(
          {
            base: { stops: ['dev', 'b'] },
            saved: { stops: saved },
            upstream: { stops: upstream },
          },
          [['stops', 0]],
        ).open,
      ).toStrictEqual([['stops']]);
    });

    it('names the inner list when only that one got another shape', () => {
      const days = (walks: string[]) => ({ days: [{ name: 'Sunday', walks }] });
      expect(
        joinSides(
          {
            base: days(['dev', 'b']),
            saved: days(['mine', 'b', 'c']),
            upstream: days(['dev', 'b']),
          },
          [['days', 0, 'walks', 0]],
        ).open,
      ).toStrictEqual([['days', 0, 'walks']]);
    });

    it('lets a clash on a whole list take the place of the paths inside it', () => {
      expect(
        joinSides(
          {
            base: { stops: ['dev', 'b'] },
            saved: { stops: ['mine', 'b', 'c'] },
            upstream: { stops: ['dev', 'b', 'd'] },
          },
          [['stops', 0], ['stops', 1], ['stops']],
        ).open,
      ).toStrictEqual([['stops']]);
    });

    it('names a field once when it clashes again, and does not mix up fields whose names begin alike', () => {
      expect(
        joinSides(
          {
            base: { a: 1, ab: 1 },
            saved: { a: 2, ab: 2 },
            upstream: { a: 3, ab: 1 },
          },
          [['a'], ['ab']],
        ).open,
      ).toStrictEqual([['a'], ['ab']]);
    });

    it('reads no member that every object has', () => {
      expect(
        joinSides({ base: {}, saved: { a: 1 }, upstream: {} }, [
          ['constructor'],
          ['__proto__', 'toString'],
        ]).open,
      ).toStrictEqual([]);
    });
  });
});

describe('discriminatorsOf', () => {
  it('finds the keys at any depth, and takes only text', () => {
    expect(
      discriminatorsOf({
        cmsDiscriminator: 'kind',
        properties: {
          blocks: { items: [{ cmsDiscriminator: 'type' }] },
          bad: { cmsDiscriminator: 3 },
        },
      }),
    ).toStrictEqual(new Set(['kind', 'type']));
    expect(discriminatorsOf(undefined)).toStrictEqual(new Set());
  });
});
