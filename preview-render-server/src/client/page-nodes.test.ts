// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectionOf,
  countIn,
  createNodes,
  type Evidence,
  isGroup,
  isList,
  isListItem,
  type MapNode,
  type PageContent,
} from './page-nodes.ts';

const HTML =
  '<div id="a"><p id="p">one</p><p id="q">two</p></div><div id="b"><i id="i"></i></div>';
const byId = (id: string) => document.getElementById(id) as Element;

/** Evidence of a field `document#a.0.b` on an element. */
const on = (
  id: string,
  address: string,
  presence: Evidence['presence'] = 'text',
  attribute?: string,
): Evidence => ({
  ...fieldOf(address),
  element: id === 'body' ? document.body : byId(id),
  presence,
  source: 'marker',
  attribute,
});
const fieldOf = (address: string) => {
  const [key = '', path = ''] = address.split('#');
  return {
    document: key,
    path: path
      .split('.')
      .filter(Boolean)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : part)),
  };
};
const nameOf = (node: MapNode | undefined) =>
  node && `${node.document}#${node.path.join('.')}`;

const nodesOf = (
  evidence: () => Evidence[],
  more: Partial<PageContent> = {},
) => {
  document.body.innerHTML = HTML;
  const nodes = createNodes({
    body: document.body,
    evidence: evidence(),
    ...more,
  });
  const at = (address: string) => nodes.nearest(fieldOf(address)) as MapNode;
  return { ...nodes, at };
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('collectionOf', () => {
  it.each([
    ['blog/a', 'blog'],
    ['docs/theming/tokens', 'docs'],
    ['data:src/data/menu.json', undefined],
    ['alone', undefined],
  ])('%s: %s', (document, collection) => {
    expect(collectionOf(document)).toBe(collection);
  });
});

it('counts, for each element under the body, the elements it holds and itself', () => {
  document.body.innerHTML = HTML;
  const counts = countIn(document.body, [byId('p'), byId('q'), byId('i')]);
  expect([...counts].map(([{ id }, count]) => [id, count])).toEqual([
    ['p', 1],
    ['a', 2],
    ['q', 1],
    ['i', 1],
    ['b', 1],
  ]);
});

describe('the tree of a page', () => {
  it('tells groups, lists and items apart, and finds the nearest node', () => {
    const { at, nearest, each } = nodesOf(() => [
      on('p', 'p/a#items.0.title'),
      on('q', 'p/a#title'),
    ]);
    const [root, list, item, title] = [
      'p/a#',
      'p/a#items',
      'p/a#items.0',
      'p/a#title',
    ].map(at) as [MapNode, MapNode, MapNode, MapNode];
    expect([root, list, item, title].map(isGroup)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect([root, list, item, title].map(isList)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect([root, list, item, title].map(isListItem)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(item.parent).toBe(list);
    expect(at('p/a#items.0.icon.name')).toBe(item);
    expect(nearest(fieldOf('p/b#title'))).toBeUndefined();
    const names: unknown[] = [];
    each((node) => names.push(nameOf(node)));
    expect(names).toEqual([
      'p/a#',
      'p/a#items',
      'p/a#items.0',
      'p/a#items.0.title',
      'p/a#title',
    ]);
  });

  it('takes nothing from the body itself, or from outside it', () => {
    const { at } = nodesOf(() => [
      on('body', 'p/a#title'),
      { ...on('p', 'p/a#text'), element: document.createElement('p') },
    ]);
    expect(at('p/a#title').evidence).toEqual([]);
    expect(at('p/a#text').evidence).toEqual([]);
  });

  it('weighs a text and a picture above a label, and a label above a carrier', () => {
    const { at, piecesOf } = nodesOf(() => [
      on('p', 'p/a#title'),
      on('q', 'p/a#cover', 'picture'),
      on('i', 'p/a#alt', 'label'),
      on('b', 'p/a#code', 'carrier'),
    ]);
    expect(
      piecesOf(at('p/a#')).map(({ element, field, weight }) => [
        element.id,
        nameOf(field),
        weight,
      ]),
    ).toEqual([
      ['b', 'p/a#', 0],
      ['p', 'p/a#title', 2],
      ['q', 'p/a#cover', 2],
      ['i', 'p/a#alt', 1],
    ]);
  });

  it('knows whether an element holds only one part of a document', () => {
    const { at, onlyOf } = nodesOf(() => [
      on('p', 'p/a#items.0.title'),
      on('q', 'p/a#title'),
      on('i', 'p/b#title'),
    ]);
    const isOnly = onlyOf(at('p/a#items.0'));
    expect(isOnly(byId('p'))).toBe(true);
    expect(isOnly(byId('a'))).toBe(false);
    expect(isOnly(byId('b'))).toBe(true);
  });
});

describe('an element that only carries values', () => {
  const carried = (
    addresses: [string, string?][],
    markdown?: ReadonlySet<string>,
  ) => {
    const { carriers } = nodesOf(
      () =>
        addresses.map(([address, attribute = 'data-x']) =>
          on('i', address, 'carrier', attribute),
        ),
      markdown && { markdown },
    );
    return [...carriers].map(([node, elements]) => [
      nameOf(node),
      ...elements.map(({ id }) => id),
    ]);
  };

  it.each([
    ['one field: the part it is in', ['p/a#items.0.id'], 'p/a#items.0'],
    [
      'fields of one item: that item',
      ['p/a#items.0.id', 'p/a#items.0.size.unit'],
      'p/a#items.0',
    ],
    [
      'fields of two items: what holds both',
      ['p/a#items.0.id', 'p/a#items.1.id'],
      'p/a#items',
    ],
    ['fields far apart: the document', ['p/a#items.0.id', 'p/a#title'], 'p/a#'],
  ])('is about %s', (_, addresses, part) => {
    expect(carried(addresses.map((address) => [address]))).toEqual([
      [part, 'i'],
    ]);
  });

  it('is about each attribute by itself, and about none that mixes two documents', () => {
    expect(
      carried([
        ['p/a#items.0.id', 'data-id'],
        ['p/a#title', 'data-title'],
        ['p/a#code', 'data-both'],
        ['p/b#code', 'data-both'],
      ]),
    ).toEqual([
      ['p/a#items.0', 'i'],
      ['p/a#', 'i'],
    ]);
  });

  it('is about the document of a frontmatter field, not about its frontmatter', () => {
    expect(carried([['b/a#data.code']], new Set(['b/a']))).toEqual([
      ['b/a#', 'i'],
    ]);
    expect(carried([['b/a#data.code']])).toEqual([['b/a#data', 'i']]);
  });
});

it('knows the frontmatter of a Markdown document only', () => {
  const { at, isFrontmatter } = nodesOf(
    () => [
      on('p', 'b/a#data.seo.title'),
      on('q', 'b/a#body'),
      on('i', 'p/a#data.title'),
    ],
    { markdown: new Set(['b/a']) },
  );
  expect(
    ['b/a#', 'b/a#data', 'b/a#data.seo', 'b/a#body', 'p/a#data'].map(
      (address) => isFrontmatter(at(address)),
    ),
  ).toEqual([false, true, false, false, false]);
});

it('knows which documents the fields of a part name, and who names a document', () => {
  const { at, targetsIn, namers } = nodesOf(() => [], {
    head: [fieldOf('p/a#seo')],
    references: [
      { ...fieldOf('p/a#items.0'), target: 'p/b' },
      { ...fieldOf('p/a#items.1'), target: 'p/c' },
      { ...fieldOf('p/a#author'), target: 'p/b' },
      { ...fieldOf('p/b#self'), target: 'p/b' },
    ],
  });
  expect(at('p/a#seo').head).toBe(true);
  expect(at('p/a#author').target).toBe('p/b');
  expect([...targetsIn(at('p/a#items'))]).toEqual(['p/b', 'p/c']);
  expect([...targetsIn(at('p/a#author'))]).toEqual(['p/b']);
  expect([...namers].map(([key, by]) => [key, ...by])).toEqual([
    ['p/b', 'p/a'],
    ['p/c', 'p/a'],
  ]);
});
