import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { itemChoicesOf, type ListedDocument } from './item-choices.ts';

const product = { type: 'string', cms: 'reference', collection: 'products' };
const listOf = (items: unknown, limits = {}) => ({
  type: 'array',
  items,
  ...limits,
});
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
});

/** A document of the list, with the tree the editor builds for it. */
function doc(
  key: string,
  properties: Record<string, unknown>,
  data: unknown,
  { format = 'json', readOnly = false } = {},
): ListedDocument {
  const value = format === 'json' ? data : { data, body: '' };
  return {
    key,
    format,
    value,
    tree: fieldTree({
      document: { format: format as 'json' | 'md' },
      entry: { schema: object(properties), readOnly },
      value: data,
    }),
  };
}

const ask = (
  documents: ListedDocument[],
  own = 'pages/home',
  item = 'products/tea',
) => itemChoicesOf({ item, own, documents, strings: en });

const edit = {
  label: 'Edit its content',
  hint: 'It will change everywhere it appears.',
};

describe('itemChoicesOf', () => {
  it('asks which one is shown when a field of the page holds the item', () => {
    expect(
      ask([doc('pages/home', { pick: product }, { pick: 'tea' })]),
    ).toStrictEqual({
      kind: 'ask',
      place: 'one',
      holder: { document: 'pages/home', path: ['pick'] },
      edit,
      change: {
        label: 'Change which one is shown',
        hint: 'Only this place will change.',
      },
    });
  });

  it('says the change is everywhere when another document holds the one item', () => {
    const choices = ask([doc('data:menu', { pick: product }, { pick: 'tea' })]);
    expect(choices).toStrictEqual({
      kind: 'ask',
      place: 'one',
      holder: { document: 'data:menu', path: ['pick'] },
      edit,
      change: {
        label: 'Change which one is shown',
        hint: 'It will change everywhere it appears.',
      },
    });
  });

  it.each([
    ['a list', {}, 'list', 'Swap, add, remove or reorder.'],
    [
      'a list of one length',
      { minItems: 2, maxItems: 2 },
      'fixed-list',
      'Swap or reorder.',
    ],
  ])('asks to change %s, at the clicked entry', (_, limits, place, hint) => {
    expect(
      ask([
        doc(
          'pages/home',
          { best: listOf(product, limits) },
          { best: ['oil', { id: 'tea' }] },
        ),
      ]),
    ).toStrictEqual({
      kind: 'ask',
      place,
      holder: { document: 'pages/home', path: ['best', 1] },
      edit,
      change: { label: 'Change this list', hint },
    });
  });

  it('finds a reference in a group, in a row of a list and in a block', () => {
    const block = {
      cmsDiscriminator: 'type',
      oneOf: [object({ type: { type: 'string', const: 'hero' }, product })],
    };
    const holderOf = (properties: Record<string, unknown>, data: unknown) => {
      const choices = ask([doc('pages/home', properties, data)]);
      return choices.kind === 'ask' ? [choices.place, choices.holder.path] : [];
    };
    expect(
      holderOf(
        { featured: object({ first: product }) },
        { featured: { first: 'tea' } },
      ),
    ).toStrictEqual(['one', ['featured', 'first']]);
    expect(
      holderOf(
        { rows: listOf(object({ product })) },
        { rows: [{ product: 'oil' }, { product: 'tea' }] },
      ),
    ).toStrictEqual(['one', ['rows', 1, 'product']]);
    expect(
      holderOf(
        { blocks: listOf(block) },
        { blocks: [{ type: 'hero', product: 'tea' }] },
      ),
    ).toStrictEqual(['one', ['blocks', 0, 'product']]);
    expect(
      holderOf(
        { blocks: listOf(block) },
        { blocks: [{ type: 'other', product: 'tea' }] },
      ),
    ).toStrictEqual([]);
  });

  it('gives the path in the draft of a Markdown document', () => {
    const choices = ask([
      doc('pages/home', { pick: product }, { pick: 'tea' }, { format: 'md' }),
    ]);
    expect(choices.kind === 'ask' && choices.holder.path).toStrictEqual([
      'data',
      'pick',
    ]);
  });

  it('asks the page’s own document first, then the others in order', () => {
    const holds = (key: string) => doc(key, { pick: product }, { pick: 'tea' });
    const holder = (documents: ListedDocument[]) => {
      const choices = ask(documents);
      return choices.kind === 'ask' && choices.holder.document;
    };
    expect(holder([holds('data:a'), holds('pages/home')])).toBe('pages/home');
    expect(holder([holds('data:b'), holds('data:a')])).toBe('data:b');
  });

  it.each([
    ['another id', { pick: product }, { pick: 'oil' }],
    [
      'another collection with that id',
      { pick: { ...product, collection: 'blog' } },
      { pick: 'tea' },
    ],
    ['a plain text', { pick: { type: 'string' } }, { pick: 'tea' }],
    [
      'a hidden field',
      { pick: { ...product, ui: { hidden: true } } },
      { pick: 'tea' },
    ],
    [
      'a list of hidden entries',
      { pick: listOf({ ...product, ui: { hidden: true } }) },
      { pick: ['tea'] },
    ],
    ['a refused key', { constructor: product }, { constructor: 'tea' }],
    ['a list that is not one', { pick: listOf(product) }, { pick: 'tea' }],
    ['no value', { pick: product }, {}],
  ])('opens the item with %s', (_, properties, data) => {
    expect(ask([doc('pages/home', properties, data)])).toStrictEqual({
      kind: 'open',
    });
  });

  it('opens the page’s own document, a self reference and an item of a read-only holder', () => {
    const open = { kind: 'open' };
    const holds = doc('data:menu', { pick: product }, { pick: 'tea' });
    expect(ask([holds], 'products/tea')).toStrictEqual(open);
    expect(
      ask([doc('products/tea', { pick: product }, { pick: 'tea' })]),
    ).toStrictEqual(open);
    expect(
      ask([
        doc(
          'data:menu',
          { pick: product },
          { pick: 'tea' },
          { readOnly: true },
        ),
      ]),
    ).toStrictEqual(open);
    expect(ask([])).toStrictEqual(open);
  });
});
