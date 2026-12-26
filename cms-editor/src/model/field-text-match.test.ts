import { type FieldNode, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  closenessOf,
  filledMatchesOf,
  type SearchableDocument,
  textMatchesOf,
} from './field-text-match.ts';

function jsonDoc(
  key: string,
  schema: unknown,
  value: unknown,
): SearchableDocument {
  return {
    key,
    format: 'json',
    value,
    tree: fieldTree({
      document: { format: 'json' },
      entry: { schema },
      value,
    }),
  };
}

function mdDoc(
  key: string,
  schema: unknown,
  data: unknown,
  body: string,
): SearchableDocument {
  return {
    key,
    format: 'md',
    value: { data, body },
    tree: fieldTree({
      document: { format: 'md' },
      entry: { schema },
      value: data,
    }),
  };
}

describe('the text search of click-to-field', () => {
  it('finds a string field whose value equals or contains the text, folding whitespace and case', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        count: { type: 'number' },
        draft: { type: 'boolean' },
      },
    };
    const doc = jsonDoc('blog/a', schema, {
      title: 'Hello World',
      summary: 'A HELLO  WORLD story',
      count: 1,
      draft: true,
    });
    expect(textMatchesOf([doc], 'hello world')).toStrictEqual([
      { document: 'blog/a', path: ['title'], body: false, address: false },
      { document: 'blog/a', path: ['summary'], body: false, address: false },
    ]);
    expect(textMatchesOf([doc], '  Hello \n world ')).toHaveLength(2);
    expect(textMatchesOf([doc], 'missing')).toStrictEqual([]);
    expect(textMatchesOf([doc], '')).toStrictEqual([]);
    expect(textMatchesOf([doc], '   ')).toStrictEqual([]);
  });

  it('searches groups, lists, union branches, text and markdown fields, skipping hidden fields', () => {
    const schema = {
      type: 'object',
      properties: {
        hidden: { type: 'string', ui: { hidden: true } },
        notes: { type: 'string', ui: { widget: 'markdown' } },
        details: {
          type: 'object',
          properties: { name: { type: 'string' } },
        },
        items: { type: 'array', items: { type: 'string' } },
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, rank: { type: 'number' } },
          },
        },
        blocks: {
          type: 'array',
          items: {
            oneOf: [
              {
                type: 'object',
                properties: {
                  type: { const: 'text' },
                  text: { type: 'string' },
                },
                required: ['type', 'text'],
              },
              {
                type: 'object',
                properties: {
                  type: { const: 'other' },
                  other: { type: 'string' },
                },
                required: ['type', 'other'],
              },
            ],
            cmsDiscriminator: 'type',
          },
        },
      },
    };
    const value = {
      hidden: 'needle hidden',
      notes: 'a needle in markdown',
      details: { name: 'needle name' },
      items: ['other', 'needle item'],
      rows: [{ label: 'needle row', rank: 1 }],
      blocks: [
        { type: 'text', text: 'needle block' },
        { type: 'other', other: 'needle other' },
      ],
    };
    const matches = textMatchesOf(
      [jsonDoc('pages/a', schema, value)],
      'needle',
    );
    expect(matches).toStrictEqual([
      { document: 'pages/a', path: ['notes'], body: false, address: false },
      {
        document: 'pages/a',
        path: ['details', 'name'],
        body: false,
        address: false,
      },
      { document: 'pages/a', path: ['items', 1], body: false, address: false },
      {
        document: 'pages/a',
        path: ['rows', 0, 'label'],
        body: false,
        address: false,
      },
      {
        document: 'pages/a',
        path: ['blocks', 0, 'text'],
        body: false,
        address: false,
      },
      {
        document: 'pages/a',
        path: ['blocks', 1, 'other'],
        body: false,
        address: false,
      },
    ]);
  });

  it('searches a Markdown body and its data fields, and labels the body for reveal', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const doc = mdDoc(
      'blog/a',
      schema,
      { title: 'Repeated text' },
      'Paragraph with repeated text.\n\nAnother repeated text.',
    );
    expect(textMatchesOf([doc], 'repeated text')).toStrictEqual([
      {
        document: 'blog/a',
        path: ['data', 'title'],
        body: false,
        address: false,
      },
      {
        document: 'blog/a',
        path: ['body'],
        body: true,
        address: false,
      },
    ]);
    expect(textMatchesOf([doc], 'another')).toStrictEqual([
      {
        document: 'blog/a',
        path: ['body'],
        body: true,
        address: false,
      },
    ]);
  });

  it('returns matches across documents in the order given', () => {
    const schema = () => ({
      type: 'object',
      properties: { title: { type: 'string' } },
    });
    const docs = [
      jsonDoc('blog/a', schema(), { title: 'Shared' }),
      jsonDoc('blog/b', schema(), { title: 'Shared' }),
    ];
    expect(textMatchesOf(docs, 'shared')).toStrictEqual([
      { document: 'blog/a', path: ['title'], body: false, address: false },
      { document: 'blog/b', path: ['title'], body: false, address: false },
    ]);
  });

  it('looks up own keys safely and never reads a prototype member or a refused key', () => {
    const schema = {
      type: 'object',
      properties: {
        hasOwnProperty: { type: 'string' },
        constructor: { type: 'string' },
        details: {
          type: 'object',
          properties: {
            __defineGetter__: { type: 'string' },
            toString: { type: 'string' },
          },
        },
      },
    };
    const value = Object.fromEntries([
      ['hasOwnProperty', 'shared'],
      ['constructor', 'shared too'],
      [
        'details',
        Object.fromEntries([
          ['__defineGetter__', 'shared again'],
          ['toString', 'shared last'],
        ]),
      ],
    ]);
    const doc = jsonDoc('pages/a', schema, value);
    expect(textMatchesOf([doc], 'shared')).toStrictEqual([
      {
        document: 'pages/a',
        path: ['hasOwnProperty'],
        body: false,
        address: false,
      },
      {
        document: 'pages/a',
        path: ['details', '__defineGetter__'],
        body: false,
        address: false,
      },
    ]);
  });

  it('does not treat a body as a searchable field of a JSON document without a body schema field', () => {
    const doc = jsonDoc(
      'pages/a',
      { type: 'object', properties: { title: { type: 'string' } } },
      { title: 'x', body: 'needle' },
    );
    expect(textMatchesOf([doc], 'needle')).toStrictEqual([]);
  });

  it('keeps a Markdown body and a frontmatter field named body apart', () => {
    const doc = mdDoc(
      'posts/a',
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
        },
      },
      { title: 'Post', body: 'Shared text in frontmatter' },
      'Shared text in the body.',
    );
    expect(textMatchesOf([doc], 'shared text')).toStrictEqual([
      {
        document: 'posts/a',
        path: ['data', 'body'],
        body: false,
        address: false,
      },
      {
        document: 'posts/a',
        path: ['body'],
        body: true,
        address: false,
      },
    ]);
  });

  it('keeps the body path for a JSON document with a body schema field', () => {
    const doc = jsonDoc(
      'pages/a',
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
        },
      },
      { title: 'x', body: 'needle' },
    );
    expect(textMatchesOf([doc], 'needle')).toStrictEqual([
      { document: 'pages/a', path: ['body'], body: false, address: false },
    ]);
  });

  it('folds ASCII case and collapses whitespace without uppercasing or joining words', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const spaced = jsonDoc('pages/a', schema, { title: 'a b' });
    expect(textMatchesOf([spaced], 'ab')).toStrictEqual([]);
    expect(textMatchesOf([spaced], ' A  B ')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
    const sharpS = jsonDoc('pages/a', schema, { title: 'Straße' });
    expect(textMatchesOf([sharpS], 'STRASSE')).toStrictEqual([]);
    const mixed = jsonDoc('pages/a', schema, { title: 'Hello World' });
    expect(textMatchesOf([mixed], 'hello world')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
  });

  it('ignores union values that are not records, arrays with properties, and inherited discriminators', () => {
    const unionNode: FieldNode = {
      kind: 'union',
      path: 'u',
      key: 'u',
      label: 'U',
      hidden: false,
      discriminator: 'type',
      branches: [
        {
          type: 'text',
          fields: [
            {
              kind: 'string',
              path: 'u.text',
              key: 'text',
              label: 'Text',
              hidden: false,
            },
          ],
        },
      ],
    };
    const docWith = (value: unknown): SearchableDocument => ({
      key: 'pages/a',
      format: 'json',
      value: { u: value },
      tree: { fields: [unionNode] },
    });
    const arrayWithProperties = Object.assign([], {
      type: 'text',
      text: 'needle',
    });
    const functionWithProperties = Object.assign(() => undefined, {
      type: 'text',
      text: 'needle',
    });
    const inherited = Object.assign(Object.create({ type: 'text' }), {
      text: 'needle',
    });
    expect(textMatchesOf([docWith(null)], 'needle')).toStrictEqual([]);
    expect(textMatchesOf([docWith(undefined)], 'needle')).toStrictEqual([]);
    expect(
      textMatchesOf([docWith(arrayWithProperties)], 'needle'),
    ).toStrictEqual([]);
    expect(
      textMatchesOf([docWith(functionWithProperties)], 'needle'),
    ).toStrictEqual([]);
    expect(textMatchesOf([docWith(inherited)], 'needle')).toStrictEqual([]);
    expect(
      textMatchesOf([docWith({ type: 'other', text: 'needle' })], 'needle'),
    ).toStrictEqual([]);
    expect(
      textMatchesOf([docWith({ type: 'text', text: 'needle' })], 'needle'),
    ).toStrictEqual([
      { document: 'pages/a', path: ['u', 'text'], body: false, address: false },
    ]);
  });

  it('matches a text field and a field with no key at the empty path', () => {
    const textField: FieldNode = {
      kind: 'text',
      path: 'summary',
      key: 'summary',
      label: 'Summary',
      hidden: false,
    };
    const textDoc: SearchableDocument = {
      key: 'pages/a',
      format: 'json',
      value: { summary: 'needle' },
      tree: { fields: [textField] },
    };
    expect(textMatchesOf([textDoc], 'needle')).toStrictEqual([
      { document: 'pages/a', path: ['summary'], body: false, address: false },
    ]);
    const wholeField: FieldNode = {
      kind: 'string',
      path: '',
      label: 'Document',
      hidden: false,
    };
    const wholeDoc: SearchableDocument = {
      key: 'pages/a',
      format: 'json',
      value: 'needle',
      tree: { fields: [wholeField] },
    };
    expect(textMatchesOf([wholeDoc], 'needle')).toStrictEqual([
      { document: 'pages/a', path: [], body: false, address: false },
    ]);
  });

  it('skips a list whose value is not an array', () => {
    const listNode: FieldNode = {
      kind: 'list',
      path: 'rows',
      key: 'rows',
      label: 'Rows',
      hidden: false,
      item: { kind: 'string', path: 'rows[]', label: 'Row', hidden: false },
    };
    const doc: SearchableDocument = {
      key: 'pages/a',
      format: 'json',
      value: { rows: null },
      tree: { fields: [listNode] },
    };
    expect(textMatchesOf([doc], 'needle')).toStrictEqual([]);
  });

  it('skips children with no key in a group and in a union branch', () => {
    const nameless: FieldNode = {
      kind: 'string',
      path: '',
      label: 'Nameless',
      hidden: false,
    };
    const group: FieldNode = {
      kind: 'group',
      path: 'g',
      key: 'g',
      label: 'G',
      hidden: false,
      fields: [nameless],
    };
    const groupDoc: SearchableDocument = {
      key: 'pages/a',
      format: 'json',
      value: { g: Object.fromEntries([['undefined', 'needle']]) },
      tree: { fields: [group] },
    };
    expect(textMatchesOf([groupDoc], 'needle')).toStrictEqual([]);
    const branch: FieldNode = {
      kind: 'union',
      path: 'u',
      key: 'u',
      label: 'U',
      hidden: false,
      discriminator: 'type',
      branches: [{ type: 'text', fields: [nameless] }],
    };
    const unionDoc: SearchableDocument = {
      key: 'pages/a',
      format: 'json',
      value: {
        u: Object.fromEntries([
          ['type', 'text'],
          ['undefined', 'needle'],
        ]),
      },
      tree: { fields: [branch] },
    };
    expect(textMatchesOf([unionDoc], 'needle')).toStrictEqual([]);
  });

  it('requires a string body that matches before listing the Markdown body', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const otherBody = mdDoc(
      'pages/a',
      schema,
      { title: 'Alpha' },
      'Other text.',
    );
    expect(textMatchesOf([otherBody], 'needle')).toStrictEqual([]);
    const nonStringBody: SearchableDocument = {
      key: 'pages/a',
      format: 'md',
      value: { data: { title: 'Alpha' }, body: null },
      tree: fieldTree({
        document: { format: 'md' },
        entry: { schema },
        value: { title: 'Alpha' },
      }),
    };
    expect(textMatchesOf([nonStringBody], 'needle')).toStrictEqual([]);
  });
});

describe('the text search of a body and of addresses', () => {
  const schema = {
    type: 'object',
    properties: { title: { type: 'string' } },
  };

  it('finds a body by its text without the formatting, and one that only its source holds, with no place in it', () => {
    const doc = mdDoc('blog/a', schema, {}, 'A **bold** [link](/target) here.');
    expect(textMatchesOf([doc], 'bold link here')).toStrictEqual([
      {
        document: 'blog/a',
        path: ['body'],
        body: true,
        address: false,
      },
    ]);
    expect(textMatchesOf([doc], '/target')).toStrictEqual([
      { document: 'blog/a', path: ['body'], body: true, address: false },
    ]);
  });

  it.each([
    ['https://a.example/x', true],
    ['HTTP://a.example', true],
    ['mailto:x@a.example', true],
    ['tel:x', true],
    ['/x', true],
    ['./x.jpg', true],
    ['../x.jpg', true],
    ['#x', true],
    [' /x ', true],
    ['x/y', false],
    ['Note: x', false],
    ['# x', false],
    ['.x', false],
    ['see /x', false],
  ])('says whether %j is an address', (title, address) => {
    const needle = title.includes('x') ? 'x' : 'a.example';
    const matches = textMatchesOf(
      [jsonDoc('pages/a', schema, { title })],
      needle,
    );
    expect(matches.map((match) => match.address)).toStrictEqual([address]);
  });
});

describe('the text search of a root union', () => {
  it('searches the fields of the branch its document names, and no field of a document that names none', () => {
    const schema = {
      oneOf: [
        {
          type: 'object',
          properties: {
            kind: { type: 'string', const: 'text' },
            title: { type: 'string' },
          },
          required: ['kind', 'title'],
        },
      ],
      cmsDiscriminator: 'kind',
    };
    const named = { kind: 'text', title: 'Hello there' };
    const unnamed = { kind: 'nope', title: 'Hello there' };
    const documentOf = (key: string, value: unknown): SearchableDocument => ({
      key,
      format: 'yaml',
      value,
      tree: fieldTree({
        document: { format: 'yaml' },
        entry: { schema },
        value,
      }),
    });
    expect(
      textMatchesOf(
        [documentOf('pages/a', named), documentOf('pages/b', unnamed)],
        'hello there',
      ),
    ).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
  });
});

describe('the text search of formatting marks', () => {
  function titledDoc(title: string): SearchableDocument {
    return jsonDoc(
      'pages/a',
      { type: 'object', properties: { title: { type: 'string' } } },
      { title },
    );
  }

  it('finds a value by its text with the formatting taken out, and counts a whole value exact', () => {
    const doc = titledDoc('The most wanted of the *week*');
    expect(textMatchesOf([doc], 'The most wanted of the week')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
    expect(
      closenessOf(
        'The most wanted of the *week*',
        'The most wanted of the week',
      ),
    ).toBe(0);
  });

  it.each([
    ['**Bold** claim here', 'Bold claim here'],
    ['__Strong__ claim here', 'Strong claim here'],
    ['_Soft_ claim here', 'Soft claim here'],
    ['~~Struck~~ claim here', 'Struck claim here'],
    ['Use `code` here', 'Use code here'],
    ['Say <em>this</em> here', 'Say this here'],
    ['See [the notes](/made/up/notes) here', 'See the notes here'],
    ['Both ***marks*** here', 'Both marks here'],
    ['Italic *one* and *two*', 'Italic one and two'],
    ['Nested **bold *italic* text** here', 'Nested bold italic text here'],
  ])(
    'takes the formatting out of %j, so the text %j finds it',
    (value, text) => {
      expect(textMatchesOf([titledDoc(value)], text)).toStrictEqual([
        { document: 'pages/a', path: ['title'], body: false, address: false },
      ]);
      expect(closenessOf(value, text)).toBe(0);
    },
  );

  it.each([
    ['Ratio 2 * 3 * 4', 'Ratio 2 3 4'],
    ['Set snake_case_names here', 'Set snakecasenames here'],
    ['Keep 5* as written', 'Keep 5 as written'],
    ['A lone * sign', 'A lone sign'],
    ['An unclosed *star here', 'An unclosed star here'],
    ['Line *one * two', 'Line one two'],
    ['A stray ** pair', 'A stray pair'],
    ['Joined __ marks __ here', 'Joined marks here'],
  ])(
    'keeps the signs of %j that are not formatting, so the text %j finds nothing',
    (value, text) => {
      expect(textMatchesOf([titledDoc(value)], text)).toStrictEqual([]);
    },
  );

  it('still finds a value as written, marks and all', () => {
    const value = 'Use `code` and *stars* here';
    expect(textMatchesOf([titledDoc(value)], value)).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
    expect(closenessOf(value, value)).toBe(0);
  });

  it('keeps the underscores of an address, which is not formatting', () => {
    const address = '/made/_build_/notes';
    const doc = titledDoc(address);
    expect(textMatchesOf([doc], 'made/build/notes')).toStrictEqual([]);
    expect(textMatchesOf([doc], address)).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: true },
    ]);
  });

  it('ranks a match with the formatting taken out by its words, as for a value as written', () => {
    expect(
      closenessOf('The most wanted of the *week*', 'wanted of the week'),
    ).toBe(1);
    expect(closenessOf('*week* ends', 'eek')).toBe(2);
  });

  it('finds a filled template that the page shows with its marks, as written', () => {
    const doc = titledDoc('Ships *fast* to {city}');
    expect(filledMatchesOf([doc], 'Ships *fast* to Oslo')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
  });

  it('takes out a tag that shows only once the tag inside it is gone', () => {
    const doc = titledDoc('Read the <<b>big</b>> news');
    expect(textMatchesOf([doc], 'Read the news')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
  });

  it('finds a filled template whose marks are taken out, as the page shows it', () => {
    const doc = titledDoc('Free shipping from *{amount}*');
    expect(filledMatchesOf([doc], 'Free shipping from $30')).toStrictEqual([
      { document: 'pages/a', path: ['title'], body: false, address: false },
    ]);
  });

  it('leaves the value as written after a search', () => {
    const value = { title: 'The most wanted of the *week*' };
    const doc = jsonDoc(
      'pages/a',
      { type: 'object', properties: { title: { type: 'string' } } },
      value,
    );
    textMatchesOf([doc], 'The most wanted of the week');
    expect(value).toStrictEqual({ title: 'The most wanted of the *week*' });
  });

  it('stays quick on long values of signs that pair with nothing', () => {
    const hostile = [
      '*a '.repeat(60000),
      '**a '.repeat(40000),
      '_a '.repeat(60000),
      '~~a '.repeat(50000),
      '`a '.repeat(60000),
      '[a'.repeat(60000),
      '[a]('.repeat(40000),
      '<a'.repeat(60000),
    ];
    for (const value of hostile)
      expect(textMatchesOf([titledDoc(value)], 'zzz')).toStrictEqual([]);
  });
});
