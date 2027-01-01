import { describe, expect, it } from 'vitest';
import { documentName, ownText, plainName } from './display-name.ts';
import { writtenFields } from './field-tree.ts';

const entryOf = (properties: Record<string, unknown>) => ({
  schema: { type: 'object', properties },
});

describe('writtenFields', () => {
  it.each<[string, unknown, boolean]>([
    ['a plain text', { type: 'string' }, true],
    ['a constant', { type: 'string', const: 'a' }, false],
    ['an enum', { type: 'string', enum: ['a'] }, false],
    ['a reference', { type: 'string', cms: 'reference' }, false],
    ['an image', { type: 'string', cms: 'image' }, false],
    ['a date', { type: 'string', cms: 'date' }, false],
    ['a date format', { type: 'string', format: 'date' }, false],
    ['a date and time format', { type: 'string', format: 'date-time' }, false],
    [
      'a public picture',
      { type: 'string', ui: { widget: 'public-image' } },
      false,
    ],
    ['another format', { type: 'string', format: 'email' }, true],
    ['an unknown marker', { type: 'string', cms: 'other' }, true],
    [
      'a nullable enum',
      { anyOf: [{ type: 'string', enum: ['a'] }, { type: 'null' }] },
      false,
    ],
    [
      'a union of constants',
      { anyOf: [{ const: 'a' }, { const: 'b' }] },
      false,
    ],
    [
      'a union with a free text',
      { anyOf: [{ const: 'a' }, { type: 'string' }] },
      true,
    ],
    ['an empty union', { anyOf: [] }, true],
    ['a schema that is no object', true, true],
    ['a reference to nothing', { $ref: '#/$defs/none' }, true],
  ])('reads %s', (_name, property, written) => {
    expect(writtenFields(entryOf({ f: property }), {})('f')).toBe(written);
  });

  it('follows a $ref, and stops at one that names itself', () => {
    const entry = {
      schema: {
        type: 'object',
        properties: {
          a: { $ref: '#/$defs/pick' },
          b: { $ref: '#/$defs/loop' },
        },
        $defs: {
          pick: { type: 'string', enum: ['x'] },
          loop: { anyOf: [{ $ref: '#/$defs/loop' }] },
        },
      },
    };
    const written = writtenFields(entry, {});
    expect([written('a'), written('b')]).toStrictEqual([false, true]);
  });

  it.each<[string, unknown]>([
    ['no entry', undefined],
    ['no schema', {}],
    ['a schema with no properties', { schema: { type: 'object' } }],
  ])('counts every field as written with %s', (_name, entry) => {
    expect(writtenFields(entry, {})('constructor')).toBe(true);
  });

  const union = () => ({
    schema: {
      cmsDiscriminator: 'kind',
      oneOf: [
        {
          properties: {
            kind: { type: 'string', const: 'list' },
            heading: { type: 'string', enum: ['x'] },
          },
        },
        {
          properties: {
            kind: { type: 'string', const: 'page' },
            heading: { type: 'string' },
          },
        },
      ],
    },
  });

  it('reads the branch of a root union that the data names', () => {
    const written = writtenFields(union(), { kind: 'page' });
    expect([written('kind'), written('heading')]).toStrictEqual([false, true]);
    expect(writtenFields(union(), { kind: 'list' })('heading')).toBe(false);
  });

  it('leaves out only the key that picks a branch when none is named', () => {
    const written = writtenFields(union(), { kind: 'gone' });
    expect([written('kind'), written('heading')]).toStrictEqual([false, true]);
  });
});

describe('documentName with what is known about the document', () => {
  const entry = () =>
    entryOf({
      layout: { type: 'string', enum: ['wide'] },
      title: { type: 'string', enum: ['fixed'] },
      intro: { type: 'string' },
    });
  const fields = () => ({ layout: 'wide', title: 'fixed', intro: 'Weights' });

  it('names a document only by a text a person writes', () => {
    expect(documentName('c/id', fields(), { entry: entry() })).toBe('Weights');
    expect(documentName('c/id', { layout: 'wide' }, { entry: entry() })).toBe(
      'Id',
    );
  });

  it.each(['blog/a', 'data:src/config/menu.json'])(
    'gives the label over everything for %s',
    (key) => {
      expect(documentName(key, { title: 'Own' }, { label: 'Given' })).toBe(
        'Given',
      );
    },
  );

  it('does not take a blank label', () => {
    expect(documentName('c/id', { title: 'Own' }, { label: ' ' })).toBe('Own');
  });

  it('leaves the marks out of a text of the document, and shows a label as written', () => {
    expect(documentName('c/id', { title: '**Big** news' })).toBe('Big news');
    expect(documentName('c/id', {}, { label: '_Big_' })).toBe('_Big_');
  });
});

describe('ownText', () => {
  it('gives the text that names the document, marks and all', () => {
    expect(ownText('c/id', { title: '**Big** news' })).toBe('**Big** news');
  });

  it.each<[string, string, unknown]>([
    ['a document with no text', 'c/my_id', {}],
    ['a data file', 'data:src/config/menu.json', { title: 'Own' }],
    ['no fields', 'c/id', undefined],
  ])('gives nothing for %s', (_name, key, fields) => {
    expect(ownText(key, fields)).toBeUndefined();
  });
});

describe('plainName', () => {
  it.each<[string, string]>([
    ['*a*', 'a'],
    ['**a**', 'a'],
    ['_a_', 'a'],
    ['__a__', 'a'],
    ['***a***', 'a'],
    ['**_a_**', 'a'],
    ['**a _b_ c**', 'a b c'],
    ['Say *this* and __that__, now.', 'Say this and that, now.'],
    ['(*a*)', '(a)'],
    ['Año *único*', 'Año único'],
    ['snake_case_name', 'snake_case_name'],
    ['5 * 3 * 2', '5 * 3 * 2'],
    ['a*b*c', 'a*b*c'],
    ['*.ts and *.js', '*.ts and *.js'],
    ['* a *', '* a *'],
    ['*a', '*a'],
    ['a*', 'a*'],
    ['**a*', '**a*'],
    ['*a*b', '*a*b'],
    ['**', '**'],
    ['', ''],
  ])('reads %j as %j', (text, expected) => {
    expect(plainName(text)).toBe(expected);
  });

  it('looks for marks in a text of 500 characters, and leaves a longer one as it is', () => {
    const rest = 'x'.repeat(496);
    expect(plainName(`*a* ${rest}`)).toBe(`a ${rest}`);
    expect(plainName(`*a* ${rest}x`)).toBe(`*a* ${rest}x`);
  });
});
