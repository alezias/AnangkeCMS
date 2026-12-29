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
  reads: ['posts/a'],
  read: async () => loadedPost(),
  labels,
  documentLabel: ({ key }) => `Post: ${key}`,
  ...over,
});

/** A page that reads `document`, which is read as `found`. */
const reading = (
  document: SearchableDocument | undefined,
  key = 'posts/a',
): HoverContext => context({ reads: [key], read: async () => document });

const post = (path: PageHover['path'], more: Partial<PageHover> = {}) => ({
  document: 'posts/a',
  path,
  ...more,
});

describe('the name of the field under the pointer', () => {
  it.each([
    [['data', 'title'], 'Headline'],
    [['data', 'cta', 'label'], 'Button text'],
    [['data', 'links', 0, 'name'], 'Link name'],
    [['data', 'blocks', 0, 'text'], 'Code text'],
  ])('is the form label of %j', async (path, name) => {
    expect(await hoverNameOf(post(path), context())).toBe(name);
  });

  it.each([
    [[], 'Post: posts/a'],
    [['data', 'cta'], 'Cta'],
    [['data', 'links'], 'Links'],
    [['data', 'links', 0], 'Home'],
    [['data', 'blocks', 0], 'Code: x'],
  ])('is the name of the part %j', async (path, name) => {
    expect(await hoverNameOf(post(path), context())).toBe(name);
  });

  it('is the kind of a block that has no text', async () => {
    const found = loadedPost();
    const value = { data: { blocks: [{ type: 'code' }] }, body: '' };
    expect(
      await hoverNameOf(
        post(['data', 'blocks', 0]),
        reading({ ...found, value }),
      ),
    ).toBe('Code');
  });

  it('is none on a text of a part that a field of it holds, which a click opens', async () => {
    const at = (text: string, target: PageHover['target'] = 'text') =>
      hoverNameOf(post(['data', 'links', 0], { text, target }), context());
    expect(await at('Home')).toBeUndefined();
    // Another part's text, a part of a word, a sign, and empty space around the text.
    expect(await at('Hello')).toBe('Home');
    expect(await at('Hom')).toBe('Home');
    expect(await at('→')).toBe('Home');
    expect(await at('Home', 'other')).toBe('Home');
  });

  it('is none on the whole text of a link or a button that is a part, which a click says is not editable', async () => {
    const at = (text: string, whole = false) =>
      hoverNameOf(
        post(['data', 'links', 0], {
          text,
          target: 'text',
          ...(whole && { whole: true as const }),
        }),
        context(),
      );
    expect(await at('Read more', true)).toBeUndefined();
    expect(await at('Hello', true)).toBeUndefined();
    // Not the whole text, a number in it, and a field's own path keep the box.
    expect(await at('Read more')).toBe('Home');
    expect(await at('Read 5 more', true)).toBe('Home');
    expect(
      await hoverNameOf(
        post(['data', 'title'], { text: 'Hello', target: 'text', whole: true }),
        context(),
      ),
    ).toBe('Headline');
  });

  it('names the part a mark names on the whole text of a link or a button, which a click opens', async () => {
    const at = (mark?: string) =>
      hoverNameOf(
        post(['data', 'links', 0], {
          text: 'Read more',
          target: 'text',
          whole: true,
          ...(mark === undefined ? {} : { mark }),
        }),
        context(),
      );
    expect(await at('posts/a#links[0]')).toBe('Home');
    expect(await at()).toBeUndefined();
  });

  it('reads the document the page names, and no other', async () => {
    const read = vi.fn(async () => loadedPost());
    await hoverNameOf(
      post(['data', 'title']),
      context({ reads: ['posts/a', 'posts/b'], read }),
    );
    expect(read.mock.calls).toEqual([['posts/a']]);
  });

  it.each([
    ['a document the page does not read', post(['data', 'title']), ['posts/b']],
    [
      'a place marked none',
      post(['data', 'title'], { mark: 'none' }),
      ['posts/a'],
    ],
  ])('is none, and reads nothing, for %s', async (_name, hover, reads) => {
    const read = vi.fn(async () => loadedPost());
    expect(await hoverNameOf(hover, context({ reads, read }))).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('is none for a document that cannot be read', async () => {
    expect(
      await hoverNameOf(post(['data', 'title']), reading(undefined)),
    ).toBeUndefined();
  });

  it.each([
    [['data', 'missing']],
    [['data', 'title', 'deeper']],
    [['__proto__']],
    [['constructor']],
  ])('is none for a path with no field: %j', async (path) => {
    expect(await hoverNameOf(post(path), context())).toBeUndefined();
  });

  it('names a body for a text it holds', async () => {
    expect(
      await hoverNameOf(post(['body'], { text: 'Second line.' }), context()),
    ).toBe('Body');
  });

  it('is none for a body and a text it does not hold, which a click would search for', async () => {
    expect(
      await hoverNameOf(post(['body'], { text: 'Posted today' }), context()),
    ).toBeUndefined();
  });

  it.each([[undefined], [''], ['—']])(
    'names a body for a place with no words: %j',
    async (text) => {
      expect(
        await hoverNameOf(
          post(['body'], text === undefined ? {} : { text }),
          context(),
        ),
      ).toBe('Body');
    },
  );

  it('takes a field named body of a data file for a field like any other', async () => {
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
      await hoverNameOf(
        { document: 'data:a.json', path: ['body'], text: 'Other words' },
        reading(data, 'data:a.json'),
      ),
    ).toBe('Body');
  });
});

describe('the name on a marked place', () => {
  it.each([['posts/a#title'], ['posts/b#title']])(
    'is none for the mark %s, which a click would follow elsewhere',
    async (mark) => {
      expect(
        await hoverNameOf(post(['data', 'cta', 'label'], { mark }), context()),
      ).toBeUndefined();
    },
  );

  it.each([
    ['names the same field', 'posts/a#title'],
    ['is of the whole document', 'posts/a'],
    ['names nothing', '#'],
    ['names no field of the document', 'posts/a#missing'],
  ])(
    'keeps to the field the page found when the mark %s',
    async (_name, mark) => {
      const name = await hoverNameOf(
        post(['data', 'title'], { mark }),
        context(),
      );
      expect(name).toBe(mark === 'posts/a#missing' ? undefined : 'Headline');
    },
  );
});
