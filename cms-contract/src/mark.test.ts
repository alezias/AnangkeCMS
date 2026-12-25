import { describe, expect, it } from 'vitest';
import { type FieldTree, fieldTree } from './field-tree.ts';
import { markPathOf, parseMark } from './mark.ts';

describe('the value of a mark', () => {
  it.each([
    ['products/creatine', []],
    ['products/creatine#price', ['price']],
    ['products/creatine#hero.title', ['hero', 'title']],
    ['products/creatine#variants[2]', ['variants', 2]],
    [
      'products/creatine#variants[id=90].price',
      ['variants', { id: '90' }, 'price'],
    ],
    ['products/creatine#v[id=a.b][0]', ['v', { id: 'a.b' }, 0]],
    ['products/creatine#none', ['none']],
  ])('reads %s', (value, steps) => {
    expect(parseMark(value)).toEqual({ document: 'products/creatine', steps });
  });

  it.each([
    '',
    'none',
    '#price',
    'a/b#',
    'a/b#.price',
    'a/b#[0]',
    'a/b#price.',
    'a/b#price..x',
    'a/b#list[]',
    'a/b#list[x]',
    'a/b#list[id=]',
    'a/b#list[1',
    'a/b#list]',
    'a/b#list[1]x',
  ])('refuses %j', (value) => {
    expect(parseMark(value)).toBeUndefined();
  });

  // A pattern that lets an id hold `[` scans a value like this one again from each of its brackets.
  it('turns down a long hostile value', () => {
    expect(parseMark(`a/b#x${'[id='.repeat(100_000)}`)).toBeUndefined();
    expect(parseMark('a/b#a[id=[x]')).toBeUndefined();
  });

  it('reads a second mark from its start, after one that failed', () => {
    parseMark('a/b#one.two]');
    expect(parseMark('a/b#x')?.steps).toEqual(['x']);
  });
});

describe('the path a mark names in a document', () => {
  const object = (properties: Record<string, unknown>) => ({
    type: 'object',
    properties,
  });
  const string = { type: 'string' };
  const schema = object({
    price: { type: 'number' },
    hero: object({ title: string }),
    variants: {
      type: 'array',
      items: object({ id: { type: 'number' }, price: { type: 'number' } }),
    },
    blocks: {
      type: 'array',
      items: {
        cmsDiscriminator: 'type',
        oneOf: [
          object({ type: { const: 'a' }, head: string }),
          object({ type: { const: 'b' }, foot: string }),
        ],
      },
    },
    extra: {},
  });
  const data = {
    variants: [{ id: 10 }, { id: 90 }],
    blocks: [{ type: 'b', foot: 'x' }],
    extra: { deep: [{ id: 'k', n: 1 }] },
  };
  const tree = (
    format: 'json' | 'md' = 'json',
    entry: unknown = { schema },
    value: unknown = data,
  ): FieldTree => fieldTree({ document: { format }, entry, value });
  const pathOf = (
    mark: string,
    of = tree(),
    value: unknown = data,
    known?: boolean,
  ) => markPathOf(parseMark(mark)!.steps, of, value, known);

  it.each([
    ['a/b', []],
    ['a/b#price', ['price']],
    ['a/b#hero.title', ['hero', 'title']],
    ['a/b#variants', ['variants']],
    ['a/b#variants[1]', ['variants', 1]],
    ['a/b#variants[id=90].price', ['variants', 1, 'price']],
    ['a/b#blocks[0].foot', ['blocks', 0, 'foot']],
    ['a/b#extra.deep[id=k].n', ['extra', 'deep', 0, 'n']],
    ['a/b#extra.deep[0]', ['extra', 'deep', 0]],
  ])('finds %s', (mark, path) => {
    expect(pathOf(mark)).toEqual(path);
  });

  it.each([
    'a/b#cost',
    'a/b#price.more',
    'a/b#price[0]',
    'a/b#variants.price',
    'a/b#variants[2]',
    'a/b#variants[id=91]',
    'a/b#variants[id=undefined]',
    'a/b#blocks[0].head',
    'a/b#blocks[0].neck',
    'a/b#extra.missing',
    'a/b#extra.deep[id=z]',
    'a/b#extra.deep[3]',
    'a/b#extra.__proto__',
    'a/b#constructor',
    'a/b#body.x',
  ])('finds nothing for %s', (mark) => {
    expect(pathOf(mark)).toBeUndefined();
  });

  it.each([
    ['a/b#price', ['data', 'price']],
    ['a/b#body', ['body']],
    ['a/b', []],
  ])(
    'puts the frontmatter of a Markdown document under data: %s',
    (mark, path) => {
      expect(pathOf(mark, tree('md'))).toEqual(path);
    },
  );

  it('takes a list item and any type of block as there without values', () => {
    const unknown = tree('json', { schema }, undefined);
    const find = (mark: string) => pathOf(mark, unknown, undefined, false);
    expect(find('a/b#variants[9].price')).toEqual(['variants', 0, 'price']);
    expect(find('a/b#variants[id=1].price')).toEqual(['variants', 0, 'price']);
    expect(find('a/b#blocks[0].head')).toEqual(['blocks', 0, 'head']);
    expect(find('a/b#blocks[0].foot')).toEqual(['blocks', 0, 'foot']);
    expect(find('a/b#extra.anything[id=1]')).toEqual(['extra', 'anything', 0]);
    expect(find('a/b#cost')).toBeUndefined();
    expect(find('a/b#blocks[0].neck')).toBeUndefined();
  });

  it('tries every type of block that holds a key, without values', () => {
    const shared = object({
      blocks: {
        type: 'array',
        items: {
          cmsDiscriminator: 'type',
          oneOf: [
            object({ type: { const: 'a' }, items: string }),
            object({
              type: { const: 'b' },
              items: { type: 'array', items: object({ name: string }) },
            }),
          ],
        },
      },
    });
    const of = tree('json', { schema: shared }, undefined);
    const find = (mark: string) => pathOf(mark, of, undefined, false);
    expect(find('a/b#blocks[0].items')).toEqual(['blocks', 0, 'items']);
    expect(find('a/b#blocks[0].items[0].name')).toEqual([
      'blocks',
      0,
      'items',
      0,
      'name',
    ]);
    expect(find('a/b#blocks[0].items[0].cost')).toBeUndefined();
  });

  it('looks only at the value of a document with no schema', () => {
    const file = tree('json', undefined, 'a text');
    expect(pathOf('a/b#price', file, 'a text')).toBeUndefined();
    expect(pathOf('a/b#price', file, undefined, false)).toEqual(['price']);
  });
});
