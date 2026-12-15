import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { type SearchableDocument, textMatchesOf } from './field-text-match.ts';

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
      { document: 'blog/a', path: ['title'], body: false },
      { document: 'blog/a', path: ['summary'], body: false },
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
      { document: 'pages/a', path: ['notes'], body: false },
      { document: 'pages/a', path: ['details', 'name'], body: false },
      { document: 'pages/a', path: ['items', 1], body: false },
      { document: 'pages/a', path: ['rows', 0, 'label'], body: false },
      { document: 'pages/a', path: ['blocks', 0, 'text'], body: false },
      { document: 'pages/a', path: ['blocks', 1, 'other'], body: false },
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
      { document: 'blog/a', path: ['title'], body: false },
      { document: 'blog/a', path: ['body'], body: true },
    ]);
    expect(textMatchesOf([doc], 'another')).toStrictEqual([
      { document: 'blog/a', path: ['body'], body: true },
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
      { document: 'blog/a', path: ['title'], body: false },
      { document: 'blog/b', path: ['title'], body: false },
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
      { document: 'pages/a', path: ['hasOwnProperty'], body: false },
      {
        document: 'pages/a',
        path: ['details', '__defineGetter__'],
        body: false,
      },
    ]);
  });

  it('does not treat a body as a searchable field of a JSON document', () => {
    const doc = jsonDoc(
      'pages/a',
      { type: 'object', properties: { title: { type: 'string' } } },
      { title: 'x', body: 'needle' },
    );
    expect(textMatchesOf([doc], 'needle')).toStrictEqual([]);
  });
});
