import type { FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  canClearImage,
  clearedValueOf,
  dataOf,
  fieldPathOf,
  isEmptyValue,
  isMarkdown,
  isMissingRequired,
  isRemovable,
  jsonTextOf,
  otherKeysOf,
  parseJsonText,
  refusesEmptyText,
  schemaDefaultOf,
} from './field-values.ts';

describe('refusesEmptyText: which empty texts Save refuses', () => {
  const field = { path: 'x', label: 'X', hidden: false, key: 'x' } as const;
  const PUBLIC = { ...field, kind: 'string', publicImage: true } as const;

  it.each<[string, FieldNode, boolean]>([
    ['an image() field', { ...field, kind: 'image' }, true],
    ['an optional public image', PUBLIC, false],
    ['a required public image', { ...PUBLIC, required: true }, true],
    [
      'a required nullable public image',
      { ...PUBLIC, required: true, nullable: true },
      true,
    ],
    ['an optional nullable public image', { ...PUBLIC, nullable: true }, false],
    [
      'a public image that is a list item (no key)',
      {
        path: 'x[]',
        label: 'X',
        hidden: false,
        kind: 'string',
        publicImage: true,
      },
      true,
    ],
    ['an optional plain text', { ...field, kind: 'string' }, false],
    [
      'a required plain text',
      { ...field, kind: 'string', required: true },
      false,
    ],
    [
      'a plain text that is a list item (no key)',
      { path: 'x[]', label: 'X', hidden: false, kind: 'string' },
      false,
    ],
  ])('says whether %s is refused empty', (_name, node, refused) => {
    expect(refusesEmptyText(node)).toBe(refused);
  });
});

describe('isMarkdown and fieldPathOf: where a field sits in the draft', () => {
  it.each<[string, boolean]>([
    ['md', true],
    ['mdx', true],
    ['json', false],
    ['yaml', false],
    ['toml', false],
    ['other', false],
    ['MD', false],
  ])('takes the format %s as Markdown: %s', (format, markdown) => {
    expect(isMarkdown(format)).toBe(markdown);
  });

  it('keeps the fields of a Markdown document in data, and a json field at its key', () => {
    expect(fieldPathOf(true, 'title')).toStrictEqual(['data', 'title']);
    expect(fieldPathOf(false, 'title')).toStrictEqual(['title']);
  });

  it('gives the whole file (no key) the empty path, which is the whole value, and a Markdown one its frontmatter', () => {
    expect(fieldPathOf(true, undefined)).toStrictEqual(['data']);
    expect(fieldPathOf(false, undefined)).toStrictEqual([]);
  });

  it('gives a field with the empty key its own path, apart from the whole file', () => {
    expect(fieldPathOf(false, '')).toStrictEqual(['']);
    expect(fieldPathOf(true, '')).toStrictEqual(['data', '']);
  });

  it('keeps a key with a dot as one key', () => {
    expect(fieldPathOf(false, 'a.b')).toStrictEqual(['a.b']);
  });
});

describe('dataOf and otherKeysOf: the keys the schema does not name', () => {
  it('reads the data of a Markdown value, and the value of any other', () => {
    expect(dataOf(true, { data: { title: 'a' }, body: 'x' })).toStrictEqual({
      title: 'a',
    });
    expect(dataOf(false, { title: 'a' })).toStrictEqual({ title: 'a' });
  });

  it('reads no data from a Markdown value without an object', () => {
    expect(dataOf(true, 'text')).toBeUndefined();
    expect(dataOf(true, { body: 'x' })).toBeUndefined();
  });

  it('lists the keys the schema does not name, in the data order', () => {
    expect(
      otherKeysOf({ b: 1, title: 'x', a: 2 }, new Set(['title'])),
    ).toStrictEqual(['b', 'a']);
  });

  it('lists nothing for data that is not an object, or when the schema names every key', () => {
    expect(otherKeysOf('x', new Set())).toStrictEqual([]);
    expect(otherKeysOf(undefined, new Set())).toStrictEqual([]);
    expect(otherKeysOf([1, 2], new Set())).toStrictEqual([]);
    expect(otherKeysOf({ title: 'x' }, new Set(['title']))).toStrictEqual([]);
  });

  it('keeps a key named __proto__ or constructor as a key of its own', () => {
    const data = JSON.parse('{"__proto__": 1, "constructor": 2}') as unknown;
    expect(otherKeysOf(data, new Set())).toStrictEqual([
      '__proto__',
      'constructor',
    ]);
  });
});

describe('isEmptyValue: the empty check of a required field', () => {
  it.each<[string, unknown, boolean]>([
    ['nothing', undefined, true],
    ['null', null, true],
    ['the empty text', '', true],
    ['a space', ' ', false],
    ['zero', 0, false],
    ['false', false, false],
    ['an empty list', [], false],
    ['an empty object', {}, false],
  ])('treats %s as empty: %s', (_name, value, empty) => {
    expect(isEmptyValue(value)).toBe(empty);
  });
});

describe('jsonTextOf and parseJsonText: a json field', () => {
  it('writes the value pretty-printed, and an absent value as the empty text', () => {
    expect(jsonTextOf({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(jsonTextOf(undefined)).toBe('');
    expect(jsonTextOf(null)).toBe('null');
  });

  it('parses valid text to its value, which may be any json', () => {
    expect(parseJsonText('[1, "a"]')).toStrictEqual({
      ok: true,
      value: [1, 'a'],
    });
    expect(parseJsonText('null')).toStrictEqual({ ok: true, value: null });
  });

  it('reports the parser message for text that is not json', () => {
    const result = parseJsonText('{"a":');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('the text is not json');
    expect(result.message.length).toBeGreaterThan(0);
  });

  it('reports an empty text as not json', () => {
    expect(parseJsonText('').ok).toBe(false);
  });
});

describe('isMissingRequired: null is a value in a nullable field', () => {
  it.each([
    [undefined, false, true],
    [undefined, true, true],
    ['', false, true],
    ['', true, true],
    [null, false, true],
    [null, true, false],
    [0, true, false],
    [false, false, false],
    ['x', true, false],
  ])('value %j, nullable %j: missing is %j', (value, nullable, missing) => {
    expect(isMissingRequired(nullable ? { nullable: true } : {}, value)).toBe(
      missing,
    );
  });
});

describe('clearedValueOf and canClearImage: the Clear button of an image field', () => {
  it.each<[boolean, boolean | undefined, null | '' | undefined]>([
    [true, true, null],
    [true, false, null],
    [false, true, undefined],
    [false, false, ''],
    [false, undefined, ''],
  ])(
    'for nullable %s and removable %s writes %j',
    (nullable, removable, cleared) => {
      expect(clearedValueOf({ nullable, removable })).toBe(cleared);
    },
  );

  it('keeps the empty text of a field that was saved with it', () => {
    const field = { nullable: false, removable: true };
    expect(clearedValueOf({ ...field, saved: '' })).toBe('');
    expect(clearedValueOf({ ...field, saved: 4 })).toBeUndefined();
    expect(clearedValueOf({ nullable: true, removable: true, saved: '' })).toBe(
      null,
    );
  });

  const optional = { path: 'x', label: 'X', hidden: false, key: 'x' } as const;

  it.each<[string, FieldNode, boolean]>([
    ['an optional number', { ...optional, kind: 'number' }, true],
    [
      'a number with a default',
      { ...optional, kind: 'number', default: 0 },
      true,
    ],
    ['an optional text', { ...optional, kind: 'string' }, true],
    [
      'a text with a default',
      { ...optional, kind: 'string', default: '' },
      false,
    ],
    [
      'a long text with a default',
      { ...optional, kind: 'text', default: 'a' },
      false,
    ],
    [
      'a Markdown field with a default',
      { ...optional, kind: 'markdown', default: 'a' },
      true,
    ],
    [
      'a link with a default',
      { ...optional, kind: 'string', format: 'uri', default: '' },
      true,
    ],
    [
      'a patterned text with a default',
      { ...optional, kind: 'string', pattern: true, default: 'a' },
      true,
    ],
    [
      'a text of a least length with a default',
      { ...optional, kind: 'string', minLength: 1, default: 'a' },
      true,
    ],
    [
      'a public image with a default',
      { ...optional, kind: 'string', publicImage: true, default: '/a.png' },
      true,
    ],
    [
      'a required field',
      { ...optional, kind: 'number', required: true },
      false,
    ],
    [
      'an inferred field',
      { ...optional, kind: 'number', inferred: true },
      false,
    ],
    [
      'a field with no key',
      { path: '', label: 'X', hidden: false, kind: 'markdown' },
      false,
    ],
  ])('says whether %s can be taken out', (_name, node, removable) => {
    expect(isRemovable(node)).toBe(removable);
  });

  it.each<[unknown, null | '' | undefined, boolean]>([
    ['/a.png', '', true],
    ['/a.png', null, true],
    ['/a.png', undefined, true],
    ['', '', false],
    ['', null, true],
    ['', undefined, true],
    [undefined, undefined, false],
    [undefined, '', false],
    [null, null, false],
    [null, undefined, false],
    [3, undefined, false],
  ])(
    'has something to clear in %j, clearing to %j: %s',
    (value, cleared, can) => {
      expect(canClearImage(value, cleared)).toBe(can);
    },
  );
});

describe('schemaDefaultOf: the default a checkbox or a choice shows while its key is missing', () => {
  const field = {
    path: 'featured',
    label: 'Featured',
    hidden: false,
    key: 'featured',
  };

  it.each<[string, FieldNode, unknown]>([
    [
      'a checkbox with a true default',
      { ...field, kind: 'boolean', default: true },
      true,
    ],
    [
      'a checkbox with a false default',
      { ...field, kind: 'boolean', default: false },
      false,
    ],
    ['a checkbox with no default', { ...field, kind: 'boolean' }, undefined],
    [
      'a checkbox whose default is not a boolean',
      { ...field, kind: 'boolean', default: 'yes' },
      undefined,
    ],
    [
      'a choice with an option as its default',
      {
        ...field,
        kind: 'enum',
        options: ['wide', 'narrow'],
        default: 'narrow',
      },
      'narrow',
    ],
    [
      'a choice whose default is not one of its options',
      { ...field, kind: 'enum', options: ['wide', 'narrow'], default: 'full' },
      undefined,
    ],
    [
      'a choice whose default is an option name that is an Object.prototype member',
      { ...field, kind: 'enum', options: ['wide'], default: 'constructor' },
      undefined,
    ],
    [
      'a choice with no default',
      { ...field, kind: 'enum', options: ['wide'] },
      undefined,
    ],
    [
      'a text with a default',
      { ...field, kind: 'string', default: 'x' },
      undefined,
    ],
  ])('gives the default of %s', (_name, node, expected) => {
    expect(schemaDefaultOf(node)).toBe(expected);
  });
});
