import { describe, expect, it } from 'vitest';
import type { BundleFacts } from './bundle.ts';
import { marksOf, unnamedMarks } from './marks.ts';

describe('the marks of a page', () => {
  it('reads each mark once, however its attribute is written', () => {
    const html = [
      '<p data-cms="a/b#price">1</p>',
      "<p class='x' data-cms='a/b'>1</p>",
      '<p DATA-CMS=none>1</p>',
      '<p data-cms = "a/b#v[id=&quot;]&amp;&#39;&#x27;&#34;&lt;&gt;">1</p>',
      '<img alt="a > b" data-cms="a/b#image">',
      '<p data-cms>1</p>',
      '<p data-cms="a/b#price">2</p>',
      '<script data-cms="a/b#script">const x = 1;</script>',
    ].join('');
    expect(marksOf(html)).toStrictEqual([
      'a/b#price',
      'a/b',
      'none',
      'a/b#v[id="]&\'\'"<>',
      'a/b#image',
      '',
      'a/b#script',
    ]);
  });

  it.each([
    '<!-- <p data-cms="a/b"> -->',
    '<script>const html = \'<p data-cms="a/b">\';</script>',
    '<style>/* <p data-cms="a/b"> */</style>',
    '<textarea><p data-cms="a/b"></textarea>',
    '<p title="data-cms=&quot;a/b&quot;">x</p>',
    '<p data-cmsx="a/b" x-data-cms="a/b">x</p>',
    '<p>write data-cms="a/b" on it</p>',
  ])('finds no mark in %s', (html) => {
    expect(marksOf(html)).toStrictEqual([]);
  });
});

describe('the marks that name nothing', () => {
  const facts = () =>
    ({
      documents: [
        { key: 'products/a', format: 'json' },
        { key: 'blog/a', format: 'md' },
        { key: 'data:site.json', format: 'json' },
      ],
      collections: {
        products: {
          schema: {
            type: 'object',
            properties: {
              price: { type: 'number' },
              variants: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { price: { type: 'number' } },
                },
              },
            },
          },
        },
        blog: {
          schema: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
    }) as unknown as BundleFacts;
  const unnamed = (marks: string[]) =>
    unnamedMarks(facts(), new Map([['/p', { marks }]])).map(({ mark }) => mark);

  it('takes what the schema and the documents hold', () => {
    expect(
      unnamed([
        'none',
        'products/a',
        'products/a#price',
        'products/a#variants[id=90].price',
        'products/a#variants[7]',
        'blog/a#title',
        'blog/a#body',
        'data:site.json#anything.at[0]',
      ]),
    ).toStrictEqual([]);
  });

  it('looks at each type of a collection whose documents are of several types', () => {
    const type = (name: string, field: string) => ({
      type: 'object',
      properties: { type: { const: name }, [field]: { type: 'string' } },
    });
    const several = {
      documents: [{ key: 'posts/a', format: 'md' }],
      collections: {
        posts: {
          schema: {
            cmsDiscriminator: 'type',
            oneOf: [type('note', 'text'), type('link', 'url')],
          },
        },
      },
    } as unknown as BundleFacts;
    const marks = [
      'posts/a',
      'posts/a#type',
      'posts/a#text',
      'posts/a#url',
      'posts/a#body',
      'posts/a#doesNotExist',
    ];
    expect(
      unnamedMarks(several, new Map([['/p', { marks }]])).map(
        ({ mark }) => mark,
      ),
    ).toStrictEqual(['posts/a#doesNotExist']);
  });

  it('names the others, each with the first page it is on', () => {
    expect(
      unnamedMarks(
        facts(),
        new Map([
          ['/one', { marks: ['products/b', 'products/a#cost', 'price', ''] }],
          ['/two', { marks: ['products/b', 'blog/a#price', '__proto__/a'] }],
        ]),
      ),
    ).toStrictEqual([
      { path: '/one', mark: 'products/b' },
      { path: '/one', mark: 'products/a#cost' },
      { path: '/one', mark: 'price' },
      { path: '/one', mark: '' },
      { path: '/two', mark: 'blog/a#price' },
      { path: '/two', mark: '__proto__/a' },
    ]);
  });
});
