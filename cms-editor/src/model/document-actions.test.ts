import type { SchemaBody } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  copiedValueOf,
  creatableCollections,
  createFormatOf,
  entriesOwnFiles,
  fixedCollections,
  folderOfId,
  formatOfPattern,
  idOfTitle,
  isFixedCollection,
  newFileOf,
  newValueOf,
  rootTypesOf,
} from './document-actions.ts';

type SchemaEntry = SchemaBody['collections'][number];

describe('idOfTitle', () => {
  it.each([
    ['Hello World', 'hello-world'],
    ['Crème brûlée!', 'creme-brulee'],
    ['  --Spaced   out--  ', 'spaced-out'],
    ['A & B', 'a-b'],
    ["It's 2026", 'it-s-2026'],
    ['already-a-slug', 'already-a-slug'],
    ['Ñandú', 'nandu'],
  ])('gives the title %j the id %j', (title, id) => {
    expect(idOfTitle(title)).toBe(id);
  });

  it('gives an empty id to a title with no letter or digit', () => {
    expect(idOfTitle('')).toBe('');
    expect(idOfTitle('   ')).toBe('');
    expect(idOfTitle('!!! ???')).toBe('');
    expect(idOfTitle('日本語')).toBe('');
  });

  it('gives only lower-case ASCII letters, digits and single hyphens', () => {
    for (const title of ['Ünïcode ÇASE', 'x  y', '1 - 2', 'a.b/c\\d']) {
      expect(idOfTitle(title)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
});

describe('formatOfPattern', () => {
  it.each([
    ['**/*.{md,mdx}', 'md'],
    ['**/*.{json,yaml}', 'json'],
    ['**/*.mdx', 'mdx'],
    ['**/*.json', 'json'],
    ['**/*.yaml', 'yaml'],
    ['**/*.yml', 'yaml'],
    ['**/*.toml', 'toml'],
  ])('reads the new file format of %j as %j', (pattern, format) => {
    expect(formatOfPattern(pattern)).toBe(format);
  });

  it.each([
    '**/*.html',
    '**/*.md.bak',
    '**/*',
    '**/*.{}',
    '**/*.constructor',
    '**/*.__proto__',
  ])('gives no format to the pattern %j', (pattern) => {
    expect(formatOfPattern(pattern)).toBeUndefined();
  });
});

describe('entriesOwnFiles', () => {
  const glob: SchemaEntry = {
    name: 'blog',
    loader: { kind: 'glob', pattern: '**/*.md' },
  };

  it('is true for a glob loader that is not read-only', () => {
    expect(entriesOwnFiles(glob)).toBe(true);
  });

  it('is false for a file() loader, for a read-only collection, and for no entry', () => {
    expect(
      entriesOwnFiles({
        name: 'stats',
        loader: { kind: 'file', pattern: 'src/stats.yaml' },
      }),
    ).toBe(false);
    expect(entriesOwnFiles({ ...glob, readOnly: true })).toBe(false);
    expect(entriesOwnFiles({ name: 'data:src' })).toBe(false);
    expect(entriesOwnFiles(undefined)).toBe(false);
  });
});

describe('creatableCollections', () => {
  it('keeps the glob collections a new file can be written for, in schema order', () => {
    const names = creatableCollections([
      { name: 'blog', loader: { kind: 'glob', pattern: '**/*.{md,mdx}' } },
      { name: 'stats', loader: { kind: 'file', pattern: 'src/stats.yaml' } },
      {
        name: 'fixtures',
        readOnly: true,
        loader: { kind: 'glob', pattern: '**/*.json' },
      },
      {
        name: 'custom',
        loader: { kind: 'glob', pattern: '**/*.json', customId: true },
      },
      { name: 'pages', loader: { kind: 'glob', pattern: '**/*.html' } },
      { name: 'authors', loader: { kind: 'glob', pattern: '**/*.json' } },
      { name: 'loaderless' },
    ]);
    expect(names).toEqual(['blog', 'authors']);
  });

  it('leaves out a fixed collection', () => {
    const names = creatableCollections([
      { name: 'blog', loader: { kind: 'glob', pattern: '**/*.md' } },
      {
        name: 'pages',
        fixed: true,
        loader: { kind: 'glob', pattern: '**/*.md' },
      },
    ]);
    expect(names).toEqual(['blog']);
  });

  it('is empty for a schema with only file() collections', () => {
    expect(
      creatableCollections([
        { name: 'stats', loader: { kind: 'file', pattern: 'src/stats.yaml' } },
      ]),
    ).toEqual([]);
  });
});

describe('isFixedCollection and fixedCollections', () => {
  const glob = { kind: 'glob', pattern: '**/*.md' } as const;

  it('is true for a fixed collection, and false for any other or none', () => {
    expect(isFixedCollection({ name: 'a', fixed: true, loader: glob })).toBe(
      true,
    );
    expect(isFixedCollection({ name: 'a', fixed: false, loader: glob })).toBe(
      false,
    );
    expect(isFixedCollection({ name: 'a', loader: glob })).toBe(false);
    expect(isFixedCollection(undefined)).toBe(false);
  });

  it('is false for a collection that is read-only as well: read-only wins', () => {
    expect(isFixedCollection({ name: 'a', fixed: true, readOnly: true })).toBe(
      false,
    );
  });

  it('lists the fixed collections in the schema order', () => {
    expect(
      fixedCollections([
        { name: 'blog', loader: glob },
        { name: 'settings', fixed: true },
        { name: 'fixtures', fixed: true, readOnly: true },
        { name: 'pages', fixed: true, loader: glob },
      ]),
    ).toEqual(['settings', 'pages']);
  });
});

describe('newValueOf', () => {
  const titled = { type: 'object', properties: { title: { type: 'string' } } };

  it('holds the title in a Markdown document under data, with an empty body', () => {
    expect(newValueOf('md', 'Hi', titled)).toEqual({
      data: { title: 'Hi' },
      body: '',
    });
  });

  it('holds the title at the top of a data file', () => {
    expect(newValueOf('json', 'Hi', titled)).toEqual({ title: 'Hi' });
    expect(newValueOf('yaml', 'Hi', titled)).toEqual({ title: 'Hi' });
  });

  it('looks for a property named title, not for the title keyword of the schema or of a field', () => {
    const keyword = {
      type: 'object',
      title: 'Page',
      properties: { heading: { type: 'string', title: 'title' } },
    };
    expect(newValueOf('json', 'Hi', keyword)).toEqual({});
    const both = {
      type: 'object',
      title: 'Page',
      properties: { title: { type: 'string', title: 'Heading' } },
    };
    expect(newValueOf('json', 'Hi', both)).toEqual({ title: 'Hi' });
  });

  it('holds nothing when the schema has no title field', () => {
    expect(newValueOf('json', 'Hi', { type: 'object' })).toEqual({});
    expect(newValueOf('json', 'Hi', undefined)).toEqual({});
    expect(
      newValueOf('json', 'Hi', { properties: { titles: { type: 'string' } } }),
    ).toEqual({});
    expect(newValueOf('md', 'Hi', { properties: 'title' })).toEqual({
      data: {},
      body: '',
    });
  });
});

describe('newValueOf: where the title goes', () => {
  const schemaOf = (properties: Record<string, unknown>) => ({
    type: 'object',
    properties,
  });
  const text = { type: 'string' };

  it.each([
    ['`title` before `name`', { name: text, title: text }, { title: 'Hi' }],
    ['`name` when there is no `title`', { name: text }, { name: 'Hi' }],
    [
      '`name` when `title` is a group',
      {
        title: { type: 'object', properties: { en: text } },
        name: text,
      },
      { name: 'Hi' },
    ],
    [
      '`name` when `title` is of fixed values',
      { title: { type: 'string', enum: ['a'] }, name: text },
      { name: 'Hi' },
    ],
    ['a field of no named type', { title: {} }, { title: 'Hi' }],
    [
      'an optional text that may be empty',
      { title: { anyOf: [text, { type: 'null' }] } },
      { title: 'Hi' },
    ],
    ['nowhere for a number', { title: { type: 'number' } }, {}],
  ])('takes %s', (_case, properties, expected) => {
    expect(newValueOf('json', 'Hi', schemaOf(properties))).toStrictEqual(
      expected,
    );
  });

  it('leaves out a constant `name`', () => {
    const name = { ...text, const: 'fixed' };
    expect(newValueOf('json', 'Hi', schemaOf({ name }))).toStrictEqual({});
  });

  it.each([
    ['a constant', { ...text, const: 'fixed' }],
    [
      'a constant or nothing',
      { anyOf: [{ ...text, const: 'fixed' }, { type: 'null' }] },
    ],
    ['a date', { ...text, format: 'date' }],
    ['a date with a time', { ...text, format: 'date-time' }],
  ])(
    'passes over a `title` that is %s, for `name` or for nothing',
    (_case, title) => {
      expect(
        newValueOf('json', 'Hi', schemaOf({ title, name: text })),
      ).toStrictEqual({ name: 'Hi' });
      expect(newValueOf('json', 'Hi', schemaOf({ title }))).toStrictEqual({});
    },
  );

  it('takes the `name` of the type of a root union', () => {
    const schema = {
      oneOf: [
        schemaOf({ kind: { type: 'string', const: 'stop' }, name: text }),
      ],
      cmsDiscriminator: 'kind',
    };
    expect(newValueOf('json', 'Hi', schema, 'stop')).toStrictEqual({
      kind: 'stop',
      name: 'Hi',
    });
  });
});

describe('createFormatOf', () => {
  it('takes the format the site config names, and else the first extension of the pattern', () => {
    expect(
      createFormatOf({
        name: 'blog',
        loader: { kind: 'glob', pattern: '**/*.{md,mdx}' },
        newEntryFormat: 'json',
      }),
    ).toBe('json');
    expect(
      createFormatOf({
        name: 'blog',
        loader: { kind: 'glob', pattern: '**/*.{md,mdx}' },
      }),
    ).toBe('md');
    expect(createFormatOf({ name: 'data:src' })).toBeUndefined();
  });

  it('lets a configured format make a collection creatable whose pattern names no format', () => {
    expect(
      creatableCollections([
        {
          name: 'pages',
          loader: { kind: 'glob', pattern: '**/*.html' },
          newEntryFormat: 'md',
        },
      ]),
    ).toStrictEqual(['pages']);
    expect(
      creatableCollections([
        { name: 'pages', loader: { kind: 'glob', pattern: '**/*.html' } },
      ]),
    ).toStrictEqual([]);
  });
});

describe('formatOfPattern and the title field, at their edges', () => {
  it.each(['**/*.{md,mdx}.bak', '**/*.{md,mdx}x'])(
    'gives no format to the pattern %j, whose brace list is not its last extension',
    (pattern) => {
      expect(formatOfPattern(pattern)).toBeUndefined();
    },
  );

  it.each([null, undefined])(
    'holds no title when the schema lists its properties as %s',
    (properties) => {
      expect(newValueOf('json', 'Hi', { properties })).toStrictEqual({});
    },
  );
});

describe('the formats a new document can be created in', () => {
  it('offers no collection whose new files the server cannot write, such as TOML', () => {
    expect(
      creatableCollections([
        { name: 'config', loader: { kind: 'glob', pattern: '**/*.toml' } },
      ]),
    ).toStrictEqual([]);
  });

  it('gives no format to a new file the server cannot write', () => {
    expect(
      createFormatOf({
        name: 'config',
        loader: { kind: 'glob', pattern: '**/*.toml' },
      }),
    ).toBeUndefined();
  });
});

/** A root union of two branches: a text block with a title and a required body, and a count with no title. */
function unionSchema() {
  return {
    oneOf: [
      {
        type: 'object',
        properties: {
          kind: { type: 'string', const: 'text' },
          title: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['kind', 'body'],
      },
      {
        type: 'object',
        properties: {
          kind: { type: 'string', const: 'count' },
          total: { type: 'number' },
        },
        required: ['kind', 'total'],
      },
    ],
    cmsDiscriminator: 'kind',
  };
}

describe('newValueOf: a collection whose root is a union', () => {
  it('holds the discriminator, the required fields and the title of the chosen branch', () => {
    expect(newValueOf('json', 'Hi', unionSchema(), 'text')).toStrictEqual({
      kind: 'text',
      body: '',
      title: 'Hi',
    });
  });

  it('holds no title for a branch without a title field, even when another branch has one', () => {
    expect(newValueOf('yaml', 'Hi', unionSchema(), 'count')).toStrictEqual({
      kind: 'count',
      total: '',
    });
  });

  it('keeps the type when the discriminator is the title field', () => {
    const schema = {
      oneOf: [
        {
          type: 'object',
          properties: {
            title: { type: 'string', const: 'article' },
            body: { type: 'string' },
          },
          required: ['title', 'body'],
        },
        {
          type: 'object',
          properties: {
            title: { type: 'string', const: 'video' },
            url: { type: 'string' },
          },
          required: ['title', 'url'],
        },
      ],
      cmsDiscriminator: 'title',
    };
    expect(newValueOf('json', 'My post', schema, 'article')).toStrictEqual({
      title: 'article',
      body: '',
    });
  });

  it('holds the same block under data in a Markdown document, with an empty body', () => {
    expect(newValueOf('md', 'Hi', unionSchema(), 'text')).toStrictEqual({
      data: { kind: 'text', body: '', title: 'Hi' },
      body: '',
    });
  });

  it('holds nothing when the type names no branch, or no type is given', () => {
    expect(newValueOf('json', 'Hi', unionSchema(), 'nope')).toBeUndefined();
    expect(newValueOf('json', 'Hi', unionSchema())).toBeUndefined();
  });
});

describe('rootTypesOf', () => {
  it('gives the branch types of a root union in the schema order, and none for a collection that is not one', () => {
    expect(rootTypesOf({ name: 'pages', schema: unionSchema() })).toStrictEqual(
      ['text', 'count'],
    );
    expect(
      rootTypesOf({ name: 'blog', schema: { type: 'object', properties: {} } }),
    ).toStrictEqual([]);
  });
});

describe('newValueOf: the field that hides a document', () => {
  const schemaOf = (draft: Record<string, unknown>, required = ['draft']) => ({
    type: 'object',
    required,
    properties: { draft },
  });

  it('writes the value that shows when the field is required with no default', () => {
    expect(newValueOf('json', 'Hi', schemaOf({ type: 'boolean' }))).toEqual({
      draft: false,
    });
  });

  it('writes the opposite value for a configured field of the other sense', () => {
    const schema = {
      type: 'object',
      required: ['live'],
      properties: { live: { type: 'boolean' } },
    };
    expect(
      newValueOf('md', 'Hi', schema, undefined, {
        visibility: { field: 'live', hiddenWhen: false },
      }),
    ).toEqual({ data: { live: true }, body: '' });
  });

  it('writes nothing for an optional field or one with a default', () => {
    expect(
      newValueOf('json', 'Hi', schemaOf({ type: 'boolean' }, [])),
    ).toStrictEqual({});
    expect(
      newValueOf('json', 'Hi', schemaOf({ type: 'boolean', default: true })),
    ).toStrictEqual({});
  });

  it('writes nothing when the convention is off', () => {
    expect(
      newValueOf('json', 'Hi', schemaOf({ type: 'boolean' }), undefined, {
        visibility: 'none',
      }),
      // It is then a required switch like any other, which a new document holds.
    ).toStrictEqual({ draft: false });
  });
});

describe('folderOfId', () => {
  it.each([
    ['a-post', ''],
    ['es/a-post', 'es/'],
    ['es/2026/a-post', 'es/2026/'],
  ])('gives the id %j the folder %j', (id, folder) => {
    expect(folderOfId(id)).toBe(folder);
  });
});

describe('newFileOf', () => {
  const glob = (pattern: string, base?: string, newEntryFormat?: 'mdx') => ({
    name: 'walks',
    loader: {
      kind: 'glob' as const,
      pattern,
      ...(base === undefined ? {} : { base }),
    },
    ...(newEntryFormat === undefined ? {} : { newEntryFormat }),
  });

  it.each([
    [glob('**/*.md', 'src/walks'), 'walks/a', 'src/walks/a.md'],
    [glob('**/*.{md,mdx}', './src/walks/'), 'walks/es/a', 'src/walks/es/a.md'],
    [glob('**/*.{md,mdx}', 'src/walks', 'mdx'), 'walks/a', 'src/walks/a.mdx'],
    [glob('**/*.yml'), 'walks/a', 'a.yml'],
  ])(
    'is the id under the base, with the extension of a new file (%#)',
    (entry, key, file) => {
      expect(newFileOf(entry, key)).toBe(file);
    },
  );

  it.each([
    ['no schema entry', undefined],
    [
      'a file() loader',
      { name: 'w', loader: { kind: 'file' as const, pattern: 'w.json' } },
    ],
    ['a pattern with no extension', glob('**/*')],
  ])('is undefined for %s', (_case, entry) => {
    expect(newFileOf(entry, 'walks/a')).toBeUndefined();
  });
});

describe('copiedValueOf', () => {
  const titled = {
    type: 'object',
    properties: { title: { type: 'string' }, order: { type: 'number' } },
  };

  it('keeps what a Markdown source holds, its body included, under the new title and without its slug', () => {
    const source = {
      data: {
        slug: 'an-address',
        title: 'Old',
        hidden: true,
        cover: './cover.png',
        extra: { slug: 'nested', tags: ['a'] },
      },
      body: '# Hello\n',
    };
    expect(copiedValueOf('md', source, 'New', titled)).toStrictEqual({
      data: {
        title: 'New',
        hidden: true,
        cover: './cover.png',
        extra: { slug: 'nested', tags: ['a'] },
      },
      body: '# Hello\n',
    });
    // The source is not written to.
    expect(source.data).toHaveProperty('slug', 'an-address');
    expect(source.data.title).toBe('Old');
  });

  it('keeps the fields of a data source at the top', () => {
    expect(
      copiedValueOf(
        'json',
        { slug: 's', title: 'Old', order: 2 },
        'New',
        titled,
      ),
    ).toStrictEqual({ title: 'New', order: 2 });
  });

  it('sets a title the schema asks for and the source does not hold', () => {
    expect(copiedValueOf('json', { order: 2 }, 'New', titled)).toStrictEqual({
      order: 2,
      title: 'New',
    });
  });

  it.each([
    ['a text for each language', { en: 'Old', es: 'Viejo' }],
    ['a list', ['Old']],
    ['a number', 2026],
  ])('leaves a title that is %s as it is', (_form, title) => {
    expect(copiedValueOf('json', { title }, 'New', titled)).toStrictEqual({
      title,
    });
  });

  const named = {
    type: 'object',
    properties: { name: { type: 'string' }, order: { type: 'number' } },
  };
  const both = {
    type: 'object',
    properties: { title: { type: 'string' }, name: { type: 'string' } },
  };

  it.each([
    ['an empty `title:`', titled, { title: null }, { title: 'New' }],
    ['a name and no title', named, { name: 'Old' }, { name: 'New' }],
    ['an empty `name:`', named, { name: null }, { name: 'New' }],
    ['neither and a name in the schema', named, {}, { name: 'New' }],
    ['a name where the schema has both', both, { name: 'O' }, { name: 'New' }],
    [
      'both',
      both,
      { title: 'Old', name: 'handle' },
      { title: 'New', name: 'handle' },
    ],
    [
      'a title for each language, and a name',
      both,
      { title: { en: 'Old' }, name: 'handle' },
      { title: { en: 'Old' }, name: 'New' },
    ],
    ['no schema', undefined, { name: 'Old' }, { name: 'New' }],
    ['neither anywhere', { type: 'object' }, { order: 1 }, { order: 1 }],
  ])(
    'writes the title where a source with %s is named',
    (_case, schema, source, expected) => {
      expect(copiedValueOf('json', source, 'New', schema)).toStrictEqual(
        expected,
      );
    },
  );

  const perLanguage = {
    anyOf: [
      { type: 'object', properties: { en: { type: 'string' } } },
      { type: 'null' },
    ],
  };
  const number = { anyOf: [{ type: 'number' }, { type: 'null' }] };
  const text = { type: 'string' };

  it.each([
    [
      'a text for each language, beside a name',
      { title: perLanguage, name: text },
      { title: null, name: 'Old' },
      { title: null, name: 'New' },
    ],
    [
      'a text for each language, with no name',
      { title: perLanguage },
      { title: null },
      { title: null },
    ],
    [
      'a number',
      { title: number },
      { title: null, order: 1 },
      { title: null, order: 1 },
    ],
  ])(
    'leaves an empty title whose schema is %s',
    (_case, properties, source, expected) => {
      expect(
        copiedValueOf('json', source, 'New', { type: 'object', properties }),
      ).toStrictEqual(expected);
    },
  );

  const group = (key: string) => ({
    type: 'object',
    properties: { [key]: { type: 'string' } },
  });

  describe.each([
    [
      'a number or a switch',
      { anyOf: [{ type: 'number' }, { type: 'boolean' }] },
      false,
    ],
    ['one of two groups', { anyOf: [group('a'), group('b')] }, false],
    [
      'a list of two types without a text',
      { type: ['number', 'boolean'] },
      false,
    ],
    ['a text or one for each language', { anyOf: [text, group('en')] }, true],
    ['a number or a text', { anyOf: [{ type: 'number' }, text] }, true],
    ['anything', {}, true],
    ['a long text', { type: 'string', ui: { widget: 'textarea' } }, true],
    ['Markdown', { type: 'string', ui: { widget: 'markdown' } }, true],
    ['a text the form edits as JSON', { type: 'string', cms: 'other' }, true],
    ['an object of any keys', { type: 'object' }, false],
  ])('a field that holds %s', (_form, field, takes) => {
    it.each(['title', 'name'])('as `%s` takes a title or not', (key) => {
      const schema = { type: 'object', properties: { [key]: field } };
      const written = takes ? { [key]: 'New' } : {};
      expect(newValueOf('json', 'New', schema)).toStrictEqual(written);
      expect(
        copiedValueOf('json', { [key]: null }, 'New', schema),
      ).toStrictEqual(takes ? written : { [key]: null });
    });
  });

  it('takes an empty title that the schema does not describe', () => {
    expect(
      copiedValueOf('json', { title: null }, 'New', { type: 'object' }),
    ).toStrictEqual({ title: 'New' });
  });

  const union = (discriminator: string) => ({
    oneOf: ['story', 'notice'].map((type) => ({
      type: 'object',
      properties: {
        [discriminator]: { type: 'string', const: type },
        ...(discriminator === 'title' ? {} : { title: { type: 'string' } }),
      },
      required: [discriminator],
    })),
    cmsDiscriminator: discriminator,
  });

  it('sets the title that the type of a root union has', () => {
    expect(
      copiedValueOf('json', { kind: 'notice' }, 'New', union('kind')),
    ).toStrictEqual({ kind: 'notice', title: 'New' });
  });

  it('sets an empty title of the type of a root union', () => {
    expect(
      copiedValueOf(
        'json',
        { kind: 'notice', title: null },
        'New',
        union('kind'),
      ),
    ).toStrictEqual({ kind: 'notice', title: 'New' });
  });

  it('keeps the title that names the type of a root union', () => {
    expect(
      copiedValueOf('json', { title: 'notice' }, 'New', union('title')),
    ).toStrictEqual({ title: 'notice' });
  });
});
