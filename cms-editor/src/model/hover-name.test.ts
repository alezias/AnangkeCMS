import { fieldTree, type SchemaBody } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { SearchableDocument } from './field-text-match.ts';
import {
  type HoverContext,
  hoverNameOf,
  type PageHover,
} from './hover-name.ts';

type SchemaEntry = SchemaBody['collections'][number];

const labels = {
  item: (position: number) => `Item ${position}`,
  address: 'Address',
};

const entry = (
  name: string,
  properties: Record<string, unknown>,
  pattern = '**/*.md',
): SchemaEntry => ({
  name,
  loader: { kind: 'glob', pattern },
  schema: { type: 'object', properties },
});

/** One block type of a union. */
const block = (type: string, label: string) => ({
  type: 'object',
  properties: {
    type: { type: 'string', const: type },
    text: { type: 'string', title: label },
  },
  required: ['type'],
});

const POSTS = () =>
  entry('posts', {
    title: { type: 'string', title: 'Headline' },
    cta: {
      type: 'object',
      properties: { label: { type: 'string', title: 'Button text' } },
    },
    links: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string', title: 'Link name' } },
      },
    },
    blocks: {
      type: 'array',
      items: {
        cmsDiscriminator: 'type',
        oneOf: [block('quote', 'Quote text'), block('code', 'Code text')],
      },
    },
  });

const loadedPost = (): SearchableDocument => {
  const value = {
    data: {
      title: 'Hello',
      blocks: [{ type: 'code', text: 'x' }],
      links: [{ name: 'Home' }],
    },
    body: 'First line.\n\nSecond line.',
  };
  return {
    key: 'posts/a',
    format: 'md',
    value,
    tree: fieldTree({
      document: { format: 'md' },
      entry: POSTS(),
      value: value.data,
    }),
  };
};

const context = (over: Partial<HoverContext> = {}): HoverContext => ({
  loaded: () => undefined,
  entries: new Map([['posts', POSTS()]]),
  labels,
  ...over,
});

const read = (over: Partial<HoverContext> = {}): HoverContext =>
  context({ loaded: () => loadedPost(), ...over });

const post = (path: PageHover['path'], more: Partial<PageHover> = {}) => ({
  document: 'posts/a',
  path,
  ...more,
});

describe('the name of the field under the pointer, in a document that is read', () => {
  it.each([
    [['data', 'title'], 'Headline'],
    [['data', 'cta', 'label'], 'Button text'],
    [['data', 'links', 0, 'name'], 'Link name'],
    [['data', 'blocks', 0, 'text'], 'Code text'],
  ])('is the form label of %j', (path, name) => {
    expect(hoverNameOf(post(path), read())).toBe(name);
  });

  it('asks for the document the page names, and no other', () => {
    const loaded = vi.fn(() => loadedPost());
    hoverNameOf(post(['data', 'title']), context({ loaded }));
    expect(loaded.mock.calls).toEqual([['posts/a']]);
  });

  it.each([
    [['data', 'missing']],
    [['data', 'title', 'deeper']],
    [['__proto__']],
    [['constructor']],
  ])('is none for a path with no field: %j', (path) => {
    expect(hoverNameOf(post(path), read())).toBeUndefined();
  });

  it('names a body for a text it holds', () => {
    expect(hoverNameOf(post(['body'], { text: 'Second line.' }), read())).toBe(
      'Body',
    );
  });

  it('is none for a body and a text it does not hold, which a click would search for', () => {
    expect(
      hoverNameOf(post(['body'], { text: 'Posted today' }), read()),
    ).toBeUndefined();
  });

  it.each([[undefined], [''], ['—']])(
    'names a body for a place with no words: %j',
    (text) => {
      expect(
        hoverNameOf(post(['body'], text === undefined ? {} : { text }), read()),
      ).toBe('Body');
    },
  );

  it('takes a field named body of a data file for a field like any other', () => {
    const value = { body: 'Text' };
    const data: SearchableDocument = {
      key: 'data:a.json',
      format: 'json',
      value,
      tree: fieldTree({
        document: { format: 'json' },
        entry: undefined,
        value,
      }),
    };
    expect(
      hoverNameOf(
        { document: 'data:a.json', path: ['body'], text: 'Other words' },
        context({ loaded: () => data }),
      ),
    ).toBe('Body');
  });
});

describe('the name of a field in a document that is not read', () => {
  it.each([
    [['data', 'title'], 'Headline'],
    [['data', 'cta', 'label'], 'Button text'],
    [['data', 'links', 2, 'name'], 'Link name'],
  ])('is the label the schema gives %j', (path, name) => {
    expect(hoverNameOf(post(path), context())).toBe(name);
  });

  it.each([
    [
      'a block of a union, whose type is in the value',
      ['data', 'blocks', 0, 'text'],
    ],
    ['a body, which may not hold the text', ['body']],
    ['no field of the schema', ['data', 'missing']],
  ])('is none for %s', (_name, path) => {
    expect(hoverNameOf(post(path), context())).toBeUndefined();
  });

  it('reads the path of a JSON collection as it is', () => {
    const entries = new Map([
      [
        'pages',
        entry(
          'pages',
          { data: { type: 'string', title: 'Raw data' } },
          '**/*.json',
        ),
      ],
    ]);
    expect(
      hoverNameOf(
        { document: 'pages/a', path: ['data'] },
        context({ entries }),
      ),
    ).toBe('Raw data');
  });

  it.each([
    [['menu', 'main', 1, 'name'], 'Name'],
    [['site_title'], 'Site title'],
    [['footer', 'url'], 'Address'],
    [['tags', 1], 'Item 2'],
  ])('names a field of a data file by its keys: %j', (path, name) => {
    expect(
      hoverNameOf({ document: 'data:src/menu.json', path }, context()),
    ).toBe(name);
  });

  it('is none before the schema is read, and for a key of no collection', () => {
    expect(
      hoverNameOf(post(['data', 'title']), context({ entries: undefined })),
    ).toBeUndefined();
    expect(
      hoverNameOf({ document: 'other/a', path: ['title'] }, context()),
    ).toBeUndefined();
  });
});

describe('the name on a marked place', () => {
  it.each([['none'], ['posts/a#title'], ['posts/b#title']])(
    'is none for the mark %s, which a click would follow elsewhere',
    (mark) => {
      expect(
        hoverNameOf(post(['data', 'cta', 'label'], { mark }), read()),
      ).toBeUndefined();
    },
  );

  it.each([
    ['names the same field', 'posts/a#title'],
    ['is of the whole document', 'posts/a'],
    ['names nothing', '#'],
    ['names no field of the document', 'posts/a#missing'],
  ])('keeps to the field the page found when the mark %s', (_name, mark) => {
    const name = hoverNameOf(post(['data', 'title'], { mark }), read());
    expect(name).toBe(mark === 'posts/a#missing' ? undefined : 'Headline');
  });

  it('is none for a mark that names a field of a document that is not read', () => {
    expect(
      hoverNameOf(
        post(['data', 'title'], { mark: 'posts/a#title' }),
        context(),
      ),
    ).toBeUndefined();
  });
});
