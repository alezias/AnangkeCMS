import type { DocumentRecord } from 'preview-contract';
import { describe, expect, it, vi } from 'vitest';
import type { SchemaNode } from '../schema/walk.ts';
import { withDates } from './dates.ts';

const DATE = { type: 'string', cms: 'date' };
const TEXT = { type: 'string' };

/** The value of one field `on`, whose schema is `field`, over a YAML file that holds `held` there. */
function writtenOf(value: unknown, field: SchemaNode, held?: unknown): unknown {
  const schema = { type: 'object', properties: { on: field } };
  const file = held === undefined ? undefined : { on: held };
  const written = withDates({ on: value }, 'yaml', schema, () => file);
  return (written as { on: unknown }).on;
}

describe('withDates: a value the file holds too', () => {
  it('keeps the Date of an unquoted date, with no schema too', () => {
    const file = { on: new Date('2025-04-04'), name: 'Old' };
    expect(
      withDates(
        { on: '2025-04-04T00:00:00.000Z', name: 'New' },
        'yaml',
        undefined,
        () => file,
      ),
    ).toStrictEqual({ on: new Date('2025-04-04'), name: 'New' });
  });

  it.each([
    ['the same text', '2025-04-04'],
    ['another text of the same time', '2025-04-04T00:00:00.000Z'],
  ])('keeps the text of a quoted date for %s', (_, value) => {
    expect(writtenOf(value, DATE, '2025-04-04')).toBe('2025-04-04');
  });

  it('keeps a text a text where another item of the list holds the Date of that time', () => {
    const file = { pair: ['label', new Date('2025-04-04')] };
    const value = { pair: ['2025-04-04', '2025-04-04T00:00:00.000Z'] };
    expect(withDates(value, 'yaml', undefined, () => file)).toStrictEqual({
      pair: ['2025-04-04', new Date('2025-04-04')],
    });
  });

  it('keeps the text of a quoted date in a list item that moved', () => {
    const schema = {
      type: 'object',
      properties: {
        days: {
          type: 'array',
          items: { type: 'object', properties: { on: DATE } },
        },
      },
    };
    const file = { days: [{ on: '2025-04-04' }, { on: '2025-05-05' }] };
    expect(
      withDates({ days: [{ on: '2025-05-05' }] }, 'yaml', schema, () => file),
    ).toStrictEqual({ days: [{ on: '2025-05-05' }] });
  });
});

describe('withDates: a new or changed value', () => {
  it.each([
    ['a day', '2025-05-05', '2025-05-05T00:00:00.000Z'],
    ['a time', '2025-05-05T10:30:00.000Z', '2025-05-05T10:30:00.000Z'],
    ['a zone', '2025-05-05T10:30+02:00', '2025-05-05T08:30:00.000Z'],
  ])('is a Date in a marked field: %s', (_, value, time) => {
    expect(writtenOf(value, DATE)).toStrictEqual(new Date(time));
    expect(writtenOf(value, DATE, new Date('2025-04-04'))).toStrictEqual(
      new Date(time),
    );
    expect(writtenOf(value, DATE, '2025-04-04')).toStrictEqual(new Date(time));
  });

  it.each([
    ['', 'an empty text'],
    ['soon', 'no date'],
    ['2025-13-40', 'no day of a calendar'],
    ['2025-05-05T10:30', 'a time with no zone, which names no one time'],
    [null, 'null'],
    [20250505, 'a number'],
  ])('stays as it is in a marked field: %j (%s)', (value, _) => {
    expect(writtenOf(value, DATE)).toBe(value);
  });

  it('is a Date where the file holds one, with no schema too', () => {
    const file = { on: new Date('2025-04-04') };
    expect(
      withDates({ on: '2025-05-05' }, 'yaml', undefined, () => file),
    ).toStrictEqual({ on: new Date('2025-05-05') });
  });

  it('is a Date where the file holds one and the schema takes text too', () => {
    const either = { anyOf: [TEXT, DATE] };
    expect(
      writtenOf('2025-05-05', either, new Date('2025-04-04')),
    ).toStrictEqual(new Date('2025-05-05'));
    expect(writtenOf('soon', either, new Date('2025-04-04'))).toBe('soon');
  });

  it('stays text in a field with no mark', () => {
    expect(writtenOf('2025-05-05', TEXT, '2025-04-04')).toBe('2025-05-05');
    expect(writtenOf('2025-05-05', TEXT)).toBe('2025-05-05');
  });

  it('is a Date inside lists, groups and nullable fields', () => {
    const nullable = { cms: 'date', anyOf: [DATE, { type: 'null' }] };
    const group = { type: 'object', properties: { on: nullable, note: TEXT } };
    const day = new Date('2025-05-05');
    expect(
      writtenOf([{ on: '2025-05-05', note: '2025-05-05' }], {
        type: 'array',
        items: group,
      }),
    ).toStrictEqual([{ on: day, note: '2025-05-05' }]);
    expect(
      writtenOf(['2025-05-05'], { type: 'array', items: DATE }),
    ).toStrictEqual([day]);
  });

  it('keeps a key named __proto__ as a key', () => {
    const value: unknown = JSON.parse('{"__proto__":{"on":"2025-05-05"}}');
    const written = withDates(value, 'yaml', undefined, () => undefined);
    expect(Object.entries(written as object)).toStrictEqual([
      ['__proto__', { on: '2025-05-05' }],
    ]);
  });

  it('stays text when the schema cannot be walked', () => {
    const schema = {
      properties: { on: DATE, other: { $ref: '#/$defs/none' } },
    };
    const value = { on: '2025-05-05', other: 'x' };
    expect(withDates(value, 'yaml', schema, () => undefined)).toStrictEqual(
      value,
    );
  });
});

describe('withDates: formats', () => {
  const schema = { type: 'object', properties: { on: DATE, body: DATE } };

  it.each<DocumentRecord['format']>(['md', 'mdx'])(
    'reads the fields of %s in its data, and leaves the body',
    (format) => {
      expect(
        withDates(
          { data: { on: '2025-05-05' }, body: '2025-05-05' },
          format,
          schema,
          () => ({ data: { on: new Date('2025-04-04') }, body: '' }),
        ),
      ).toStrictEqual({
        data: { on: new Date('2025-05-05') },
        body: '2025-05-05',
      });
    },
  );

  it('leaves a JSON value as it is, and does not read the file', () => {
    const value = { on: '2025-05-05' };
    const current = vi.fn();
    expect(withDates(value, 'json', schema, current)).toBe(value);
    expect(current).not.toHaveBeenCalled();
  });
});
