import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { itemChoicesOf, type ListedDocument } from './item-choices.ts';
import type { FieldPath } from './paths.ts';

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
      edit,
      places: [
        {
          holder: { document: 'pages/home', path: ['pick'] },
          change: {
            label: 'Change which one is shown',
            hint: 'Only this place will change.',
            where: 'Pick',
          },
        },
      ],
    });
  });

  it('says the change is everywhere when another document holds the one item', () => {
    const choices = ask([doc('data:menu', { pick: product }, { pick: 'tea' })]);
    expect(choices).toStrictEqual({
      kind: 'ask',
      edit,
      places: [
        {
          holder: { document: 'data:menu', path: ['pick'] },
          change: {
            label: 'Change which one is shown',
            hint: 'It will change everywhere it appears.',
            where: 'data:menu › Pick',
          },
        },
      ],
    });
  });

  it.each([
    ['a list', {}, 'Swap, add, remove or reorder.'],
    ['a list of one length', { minItems: 2, maxItems: 2 }, 'Swap or reorder.'],
  ])('asks to change %s, at the clicked entry', (_, limits, hint) => {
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
      edit,
      places: [
        {
          holder: { document: 'pages/home', path: ['best', 1] },
          change: { label: 'Change this list', hint, where: 'Best' },
        },
      ],
    });
  });

  it('finds a reference in a group, in a row of a list and in a block', () => {
    const block = {
      cmsDiscriminator: 'type',
      oneOf: [object({ type: { type: 'string', const: 'hero' }, product })],
    };
    const holderOf = (properties: Record<string, unknown>, data: unknown) => {
      const choices = ask([doc('pages/home', properties, data)]);
      return choices.kind === 'ask'
        ? choices.places.map(({ holder }) => holder.path)
        : [];
    };
    expect(
      holderOf(
        { featured: object({ first: product }) },
        { featured: { first: 'tea' } },
      ),
    ).toStrictEqual([['featured', 'first']]);
    expect(
      holderOf(
        { rows: listOf(object({ product })) },
        { rows: [{ product: 'oil' }, { product: 'tea' }] },
      ),
    ).toStrictEqual([['rows', 1, 'product']]);
    expect(
      holderOf(
        { blocks: listOf(block) },
        { blocks: [{ type: 'hero', product: 'tea' }] },
      ),
    ).toStrictEqual([['blocks', 0, 'product']]);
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
    expect(
      choices.kind === 'ask' && choices.places[0]?.holder.path,
    ).toStrictEqual(['data', 'pick']);
  });

  it('lists the page’s own document first, then the others in order', () => {
    const holds = (key: string) => doc(key, { pick: product }, { pick: 'tea' });
    const listed = (documents: ListedDocument[]) => {
      const choices = ask(documents);
      return (
        choices.kind === 'ask' &&
        choices.places.map(({ holder }) => holder.document)
      );
    };
    expect(listed([holds('data:a'), holds('pages/home')])).toStrictEqual([
      'pages/home',
      'data:a',
    ]);
    expect(listed([holds('data:b'), holds('data:a')])).toStrictEqual([
      'data:b',
      'data:a',
    ]);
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

describe('itemChoicesOf, when several places hold the item', () => {
  const HOME = 'pages/home';
  const section = object({ title: { type: 'string' }, items: listOf(product) });
  const properties = {
    hero: object({ title: { type: 'string' }, product }),
    featured: section,
    sections: listOf(section),
    plain: listOf(product),
  };
  const home = () =>
    doc(HOME, properties, {
      hero: { title: 'Hi', product: 'tea' },
      featured: { title: 'F', items: ['oil', 'tea', 'tea'] },
      sections: [{ title: 'S', items: ['tea'] }],
      plain: ['tea'],
    });
  const near = (...path: FieldPath) => ({ document: HOME, path });
  const marked = (...path: FieldPath) => ({ ...near(...path), marked: true });
  const every = [
    'pages/home hero.product',
    'pages/home featured.items',
    'pages/home sections.0.items.0',
    'pages/home plain.0',
  ];
  /** The places offered, each as its document and path. */
  const offered = (
    click: Pick<Parameters<typeof itemChoicesOf>[0], 'near' | 'others'>,
    documents = [home()],
  ) => {
    const choices = itemChoicesOf({
      item: 'products/tea',
      own: HOME,
      documents,
      strings: en,
      ...click,
    });
    return choices.kind === 'ask'
      ? choices.places.map(
          ({ holder }) => `${holder.document} ${holder.path.join('.')}`,
        )
      : [];
  };
  /** Copies that account for the hero, the featured list and the section. */
  const hero = [near('hero', 'title')];
  const featured = [near('featured', 'title')];
  const listed = [near('sections', 0, 'title')];
  const plain = [marked('plain')];

  it.each([
    ['the hero', hero, ['pages/home hero.product']],
    ['a named group’s list', featured, ['pages/home featured.items']],
    ['a row of a list', listed, ['pages/home sections.0.items.0']],
  ])(
    'offers the clicked place alone for %s, with every other place shown by a copy',
    (_, clicked, expected) => {
      const others = [hero, featured, listed, plain];
      expect(offered({ near: clicked, others })).toStrictEqual(expected);
    },
  );

  it.each([
    ['no clue at all', {}],
    ['no clue of the other copies', { near: hero }],
    ['one place no copy shows', { near: hero, others: [featured, listed] }],
    [
      'a clicked copy that leads nowhere',
      { near: [near()], others: [hero, featured, listed, plain] },
    ],
    [
      'a clicked copy near a list as a whole',
      { near: [near('sections')], others: [hero, featured, listed, plain] },
    ],
    [
      'a mark that shares nothing',
      { near: [marked('other')], others: [hero, featured, plain] },
    ],
    [
      'a mark around several places',
      { near: [marked('sections')], others: [hero, featured, plain] },
    ],
  ])('offers every place with %s', (name, click) => {
    // A mark of the list of sections is around one place only here, so it names it.
    expect(offered(click)).toStrictEqual(
      name === 'a mark around several places'
        ? ['pages/home sections.0.items.0']
        : every,
    );
  });

  it('puts the clicked place first when it cannot prove it, the others after in their order', () => {
    expect(offered({ near: listed, others: [hero] })).toStrictEqual([
      'pages/home sections.0.items.0',
      'pages/home hero.product',
      'pages/home featured.items',
      'pages/home plain.0',
    ]);
  });

  it.each([
    ['the field itself', marked('hero', 'product'), 'hero.product'],
    ['a group around it', marked('hero'), 'hero.product'],
    ['its list', marked('plain'), 'plain.0'],
    ['one of the two rows', marked('featured', 'items', 2), 'featured.items.2'],
    ['the list of both rows', marked('featured', 'items'), 'featured.items'],
  ])('takes a mark that names %s, with no other copy', (_, mark, path) => {
    expect(offered({ near: [mark] })).toStrictEqual([`pages/home ${path}`]);
  });

  it('asks when a mark shares only a part that is no section', () => {
    expect(offered({ near: [marked('plain', 3)] })).toStrictEqual(every);
  });

  it('reads the closest document that holds the item, and no further one', () => {
    const menu = () =>
      doc(
        'data:menu',
        { promo: object({ product }) },
        { promo: { product: 'tea' } },
      );
    const documents = [home(), menu()];
    const promo = { document: 'data:menu', path: ['promo', 'title'] };
    const others = [hero, featured, listed, plain];
    expect(
      offered(
        {
          near: [{ document: 'data:empty', path: ['a'] }, promo, ...hero],
          others,
        },
        documents,
      ),
    ).toStrictEqual(['data:menu promo.product']);
    expect(
      offered({ near: [{ ...promo, path: [] }, ...hero], others }, documents),
    ).toStrictEqual([...every, 'data:menu promo.product']);
  });

  it('takes no start of a Markdown document’s data as a section', () => {
    const documents = [
      doc(
        HOME,
        properties,
        { hero: { product: 'tea' }, plain: ['tea'] },
        {
          format: 'md',
        },
      ),
    ];
    const others = [[marked('data', 'plain')]];
    expect(
      offered({ near: [near('data', 'title')], others }, documents),
    ).toHaveLength(2);
    expect(
      offered({ near: [near('data', 'hero', 'title')], others }, documents),
    ).toStrictEqual(['pages/home data.hero.product']);
  });

  it('names each place as the form does, after its document when that is not the page’s own', () => {
    const rows = listOf(object({ product }));
    const choices = itemChoicesOf({
      item: 'products/tea',
      own: HOME,
      documents: [
        doc(
          HOME,
          { hero: object({ product }), rows },
          {
            hero: { product: 'tea' },
            rows: [{ product: 'oil' }, { product: 'tea' }],
          },
        ),
        doc('data:menu', { pick: listOf(product) }, { pick: ['tea'] }),
      ],
      strings: en,
      nameOf: () => 'Menu',
    });
    expect(
      choices.kind === 'ask' && choices.places.map(({ change }) => change),
    ).toStrictEqual([
      {
        label: 'Change which one is shown',
        hint: 'Only this place will change.',
        where: 'Hero › Product',
      },
      {
        label: 'Change which one is shown',
        hint: 'Only this place will change.',
        where: 'Rows › Item 2 › Product',
      },
      {
        label: 'Change this list',
        hint: 'Swap, add, remove or reorder.',
        where: 'Menu › Pick',
      },
    ]);
  });

  it('names a row by its title, else its type, and adds the position only when two names are equal', () => {
    const block = { title: { type: 'string' }, items: listOf(product) };
    const branch = (type: string) => ({
      ...object({ type: { const: type }, ...block }),
      required: ['type'],
    });
    const rows = listOf({
      oneOf: [branch('quotes'), branch('cards')],
      cmsDiscriminator: 'type',
    });
    const choices = itemChoicesOf({
      item: 'products/tea',
      own: HOME,
      documents: [
        doc(
          HOME,
          { rows },
          {
            rows: [
              { type: 'quotes', title: 'Heard again', items: ['tea'] },
              { type: 'quotes', items: ['tea'] },
              { type: 'cards', items: ['tea'] },
              { type: 'quotes', items: ['tea'] },
            ],
          },
        ),
      ],
      strings: en,
    });
    expect(
      choices.kind === 'ask' &&
        choices.places.map(({ change }) => change.where),
    ).toStrictEqual([
      'Rows › Heard again › Items',
      'Rows › Quotes (2) › Items',
      'Rows › Cards › Items',
      'Rows › Quotes (4) › Items',
    ]);
  });
});

describe('itemChoicesOf, when documents of one collection hold the item', () => {
  const OWN = 'notes/harbour';
  const ITEM = 'topics/tides';
  const topic = { type: 'string', cms: 'reference', collection: 'topics' };
  const note = (key: string, held = 'tides') =>
    doc(
      key,
      { title: { type: 'string' }, topics: listOf(topic) },
      { title: key, topics: [held] },
    );
  const menu = (key = 'data:menu') =>
    doc(key, { pick: topic }, { pick: 'tides' });
  const near = (document: string, ...path: FieldPath) => ({ document, path });
  const choicesOf = (
    documents: ListedDocument[],
    click: Pick<Parameters<typeof itemChoicesOf>[0], 'near' | 'others'> = {},
    own: string | undefined = OWN,
    item = ITEM,
  ) => itemChoicesOf({ item, own, documents, strings: en, ...click });
  const holders = (...input: Parameters<typeof choicesOf>) => {
    const choices = choicesOf(...input);
    return choices.kind === 'ask'
      ? choices.places.map(({ holder }) => holder.document)
      : choices.kind;
  };
  const cards = () => [note(OWN), note('notes/reef'), note('notes/delta')];

  it('leaves out, for a click outside their cards, the others of a collection', () => {
    expect(holders(cards(), { near: [near(OWN, 'title')] })).toStrictEqual([
      OWN,
    ]);
    expect(holders(cards())).toStrictEqual([OWN]);
  });

  it('offers only the closest card that holds the item, also when the page’s own document does', () => {
    const click = {
      near: [
        near('notes/empty', 'title'),
        near('notes/delta', 'title'),
        near(OWN, 'title'),
        near('notes/reef', 'title'),
      ],
    };
    const documents = [...cards(), note('notes/empty', 'winds'), menu()];
    expect(holders(documents, click)).toStrictEqual(['notes/delta']);
    expect(
      holders(cards(), { near: [near('notes/reef', 'title')] }),
    ).toStrictEqual(['notes/reef']);
  });

  it('names the field also when one place is left, unless the click proves it', () => {
    const changes = (click: Parameters<typeof choicesOf>[1]) => {
      const choices = choicesOf(cards(), click);
      return (
        choices.kind === 'ask' && choices.places.map(({ change }) => change)
      );
    };
    const list = {
      label: 'Change this list',
      hint: 'Swap, add, remove or reorder.',
    };
    expect(changes({ near: [near(OWN, 'title')] })).toStrictEqual([
      { ...list, where: 'Topics' },
    ]);
    expect(changes({ near: [near(OWN, 'topics', 0)] })).toStrictEqual([list]);
  });

  it('counts a copy in a card left out for that card’s place only', () => {
    const documents = [
      doc(
        OWN,
        { hero: object({ topic }), more: object({ topic }) },
        { hero: { topic: 'tides' }, more: { topic: 'tides' } },
      ),
      note('notes/reef'),
    ];
    const click = {
      near: [near(OWN, 'hero', 'topic')],
      others: [[near('notes/reef', 'title'), near(OWN, 'more', 'topic')]],
    };
    expect(holders(documents, click)).toStrictEqual([OWN, OWN]);
  });

  it('opens the item at once when no place is left', () => {
    const documents = [note('notes/reef'), note('notes/delta')];
    expect(holders(documents, {}, 'pages/shelf')).toBe('open');
  });

  it.each([
    ['a page without its own document', undefined],
    ['a page whose own document holds nothing', 'pages/shelf'],
  ])('offers the clicked card alone on %s', (_, own) => {
    expect(
      holders(
        [note('notes/reef'), note('notes/delta')],
        { near: [near('notes/delta', 'title')] },
        own,
      ),
    ).toStrictEqual(['notes/delta']);
  });

  it('counts the clicked item as one of its collection', () => {
    expect(holders([note('topics/swell')], {}, 'pages/shelf')).toStrictEqual(
      'open',
    );
  });

  it.each([
    ['a document alone of its collection', [note('notes/reef')]],
    ['a data file', [menu()]],
    [
      'data files of one folder',
      [menu('data:src/menu'), menu('data:src/site')],
    ],
  ])('keeps %s that nothing near names', (_, documents) => {
    expect(holders(documents, {}, 'pages/shelf')).toStrictEqual(
      documents.map(({ key }) => key),
    );
  });
});

describe('itemChoicesOf, the closest document decides', () => {
  const HOME = 'pages/home';
  const TIDE = 'quotes/tide';
  const ADA = 'people/ada';
  const person = { type: 'string', cms: 'reference', collection: 'people' };
  const home = () =>
    doc(HOME, { hero: object({ person }) }, { hero: { person: 'ada' } });
  const quote = (key: string, held: string) =>
    doc(key, { person }, { person: held });
  const near = (...documents: string[]) =>
    documents.map((document) => ({ document, path: [] }));
  const offered = (documents: ListedDocument[], ...named: string[]) => {
    const choices = itemChoicesOf({
      item: ADA,
      own: HOME,
      documents,
      strings: en,
      near: near(...named),
    });
    return (
      choices.kind === 'ask' &&
      choices.places.map(({ holder }) => holder.document)
    );
  };
  const documents = () => [
    home(),
    quote(TIDE, 'ada'),
    quote('quotes/reef', 'bo'),
  ];

  it.each([
    ['the page’s own document', [HOME, TIDE, 'quotes/reef'], [HOME]],
    ['an entry', [TIDE, HOME, 'quotes/reef'], [TIDE]],
    ['an entry that does not hold it', ['quotes/reef', HOME, TIDE], [HOME]],
  ])('offers the places of %s when it is the closest', (_, named, expected) => {
    expect(offered(documents(), ...named)).toStrictEqual(expected);
  });

  it('keeps the settings and the single documents when one of them is closest', () => {
    const menu = doc('data:menu', { pick: person }, { pick: 'ada' });
    expect(offered([...documents(), menu], 'data:menu', TIDE)).toStrictEqual([
      HOME,
      'data:menu',
    ]);
  });
});
