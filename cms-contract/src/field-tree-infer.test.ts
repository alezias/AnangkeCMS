import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type FieldNode, fieldTree } from './field-tree.ts';

const SAMPLE = path.resolve(
  import.meta.dirname,
  '../../cms-server/test/fixtures/data-config',
);
const FIXTURE = path.resolve(
  import.meta.dirname,
  '../../cms-server/test/fixtures/bundle',
);

/** The fields of a data document (no schema entry) of this value. */
function fieldsOf(value: unknown, buildTimeFields?: readonly string[]) {
  return fieldTree({
    document: {
      format: 'json',
      ...(buildTimeFields === undefined ? {} : { buildTimeFields }),
    },
    entry: undefined,
    value,
  }).fields;
}

/** The one field `x` of a document `{ x: value }`. */
function nodeOf(value: unknown): FieldNode {
  const [node] = fieldsOf({ x: value });
  if (node === undefined) throw new Error('no field x');
  return node;
}

const BASE = { hidden: false, inferred: true };

describe('fieldTree: a document with no schema entry is inferred from its value (3.10b)', () => {
  it.each([
    ['a string', 'a', 'string'],
    ['a string with a line break', 'a\nb', 'text'],
    ['a string with a carriage return', 'a\rb', 'text'],
    ['a number', 3, 'number'],
    ['zero', 0, 'number'],
    ['a boolean', false, 'boolean'],
    ['a number kept as text', '16', 'string'],
    ['null', null, 'json'],
    ['an empty object', {}, 'json'],
    ['an empty list', [], 'json'],
  ])('gives %s the %s kind', (_name, value, kind) => {
    expect(nodeOf(value)).toStrictEqual({
      ...BASE,
      kind,
      path: 'x',
      label: 'X',
      key: 'x',
    });
  });

  it('gives an object a group of its keys, in the file order, with labels from the keys', () => {
    expect(nodeOf({ meta_title: 'a', n: 1, 'x-y': true })).toStrictEqual({
      ...BASE,
      kind: 'group',
      path: 'x',
      label: 'X',
      key: 'x',
      fields: [
        {
          ...BASE,
          kind: 'string',
          path: 'x.meta_title',
          label: 'Meta title',
          key: 'meta_title',
        },
        { ...BASE, kind: 'number', path: 'x.n', label: 'N', key: 'n' },
        { ...BASE, kind: 'boolean', path: 'x.x-y', label: 'X y', key: 'x-y' },
      ],
    });
  });

  it('gives the whole document the fields of its object, and any other value the one json node', () => {
    expect(fieldsOf({ a: 'x' })).toStrictEqual([
      { ...BASE, kind: 'string', path: 'a', label: 'A', key: 'a' },
    ]);
    const whole = { kind: 'json', path: '', label: 'Document', hidden: false };
    for (const value of [undefined, null, 'text', 3, true, [], [1], {}, [{}]])
      expect(fieldsOf(value)).toStrictEqual([whole]);
  });

  it.each([
    ['strings', ['a', 'b'], 'string'],
    ['strings, one with a line break', ['a', 'b\nc'], 'text'],
    ['numbers', [1, 2], 'number'],
    ['booleans', [true, false], 'boolean'],
  ])('gives a list of %s a list of that kind', (_name, items, kind) => {
    expect(nodeOf(items)).toStrictEqual({
      ...BASE,
      kind: 'list',
      path: 'x',
      label: 'X',
      key: 'x',
      item: { ...BASE, kind, path: 'x[]', label: 'X' },
    });
  });

  it.each([
    ['numbers and strings', [1, 'a']],
    ['strings and objects', ['a', { b: 1 }]],
    ['nulls', [null, null]],
    ['a null among strings', ['a', null]],
    ['lists', [['a'], ['b']]],
    ['empty objects', [{}, {}]],
  ])('gives a list of %s the json kind', (_name, items) => {
    expect(nodeOf(items)).toStrictEqual({
      ...BASE,
      kind: 'json',
      path: 'x',
      label: 'X',
      key: 'x',
    });
  });

  it('gives a list of objects the union of their keys, none of them required', () => {
    expect(nodeOf([{ a: 'x', b: 1 }, { c: true }, { b: 2, a: 'y' }])).toEqual({
      ...BASE,
      kind: 'list',
      path: 'x',
      label: 'X',
      key: 'x',
      item: {
        ...BASE,
        kind: 'group',
        path: 'x[]',
        label: 'X',
        fields: [
          { ...BASE, kind: 'string', path: 'x[].a', label: 'A', key: 'a' },
          { ...BASE, kind: 'number', path: 'x[].b', label: 'B', key: 'b' },
          { ...BASE, kind: 'boolean', path: 'x[].c', label: 'C', key: 'c' },
        ],
      },
    });
  });

  it('infers a key that holds different kinds in different items as json, and the rest as they are', () => {
    const node = nodeOf([
      { a: 'x', b: 1 },
      { a: 2, b: 2 },
    ]);
    if (node.kind !== 'list' || node.item.kind !== 'group')
      throw new Error('not a list of objects');
    expect(node.item.fields.map((field) => field.kind)).toStrictEqual([
      'json',
      'number',
    ]);
  });

  it('infers lists inside the items of a list, from the items of all the lists', () => {
    const node = nodeOf([
      { menu: [{ t: 'a' }] },
      { menu: [{ t: 'b', u: 'c' }] },
    ]);
    if (node.kind !== 'list' || node.item.kind !== 'group')
      throw new Error('not a list of objects');
    const [menu] = node.item.fields;
    if (menu?.kind !== 'list' || menu.item.kind !== 'group')
      throw new Error('menu is not a list of objects');
    expect(menu.path).toBe('x[].menu');
    expect(menu.item.path).toBe('x[].menu[]');
    expect(menu.item.fields.map((field) => field.path)).toStrictEqual([
      'x[].menu[].t',
      'x[].menu[].u',
    ]);
  });

  it('marks a line break found in any item of a list of objects', () => {
    const node = nodeOf([{ a: 'x' }, { a: 'y\nz' }]);
    if (node.kind !== 'list' || node.item.kind !== 'group')
      throw new Error('not a list of objects');
    expect(node.item.fields[0]?.kind).toBe('text');
  });

  it('never requires, nulls, enumerates or types a field beyond its value', () => {
    const nodes: FieldNode[] = [];
    const walk = (node: FieldNode): void => {
      nodes.push(node);
      if (node.kind === 'group') node.fields.forEach(walk);
      if (node.kind === 'list') walk(node.item);
    };
    for (const node of fieldsOf({
      a: 'x',
      b: [{ c: 'a', d: [1] }],
      e: { f: true, g: null },
    }))
      walk(node);
    expect(nodes).toHaveLength(9);
    for (const node of nodes) {
      expect(node.inferred).toBe(true);
      expect(node.required).toBeUndefined();
      expect(node.nullable).toBeUndefined();
      expect(['enum', 'image', 'reference', 'date', 'union']).not.toContain(
        node.kind,
      );
    }
  });

  it('keeps __proto__, constructor and toString as ordinary keys', () => {
    const value: unknown = JSON.parse(
      '{"__proto__": "a", "constructor": 1, "toString": [{"__proto__": true}]}',
    );
    const fields = fieldsOf(value);
    expect(fields.map((node) => [node.key, node.kind])).toStrictEqual([
      ['__proto__', 'string'],
      ['constructor', 'number'],
      ['toString', 'list'],
    ]);
  });

  it('gives the note of a field read at build time once, to the document and not the field', () => {
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['site.title'] },
      entry: undefined,
      value: { site: { title: 'a' }, other: 'b' },
    });
    expect(tree.note).toBe('applies-after-rebuild');
    expect(tree.fields.map((node) => [node.path, node.note])).toStrictEqual([
      ['site', undefined],
      ['other', undefined],
    ]);
  });

  it('gives a document with a schema entry no inferred node', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: { type: 'object', properties: { a: { type: 'string' } } },
      },
      value: { a: 'x', b: 'y' },
    });
    expect(tree.fields).toHaveLength(1);
    expect(tree.fields[0]?.inferred).toBeUndefined();
  });
});

describe('fieldTree: the sample site (3.10b)', () => {
  async function sample(name: string): Promise<unknown> {
    return JSON.parse(await readFile(path.join(SAMPLE, name), 'utf8'));
  }

  it('types the four data documents without a json node at the top', async () => {
    const kinds: string[] = [];
    for (const name of ['config', 'menu', 'social', 'theme'])
      kinds.push(
        `${name}: ${fieldsOf(await sample(`${name}.json`))
          .map((node) => node.kind)
          .join(',')}`,
      );
    expect(kinds).toStrictEqual([
      'config: group,group,group,group,group',
      'menu: list,list',
      'social: list',
      'theme: group,group',
    ]);
  });

  it('gives menu.json lists of items whose menus are lists of items', async () => {
    const [main, footer] = fieldsOf(await sample('menu.json'));
    const shape = (node: FieldNode | undefined): unknown =>
      node?.kind === 'list' && node.item.kind === 'group'
        ? node.item.fields.map((field) => `${field.path}:${field.kind}`)
        : undefined;
    expect(shape(main)).toStrictEqual([
      'main[].name:string',
      'main[].url:string',
    ]);
    expect(shape(footer)).toStrictEqual([
      'footer[].name:string',
      'footer[].menu:list',
    ]);
  });

  it('keeps the strings of config.json and theme.json strings, whatever they look like', async () => {
    const leaves = (nodes: readonly FieldNode[]): FieldNode[] =>
      nodes.flatMap((node) =>
        node.kind === 'group' ? leaves(node.fields) : [node],
      );
    const config = leaves(fieldsOf(await sample('config.json')));
    expect(config.find((node) => node.path === 'site.logo_width')?.kind).toBe(
      'string',
    );
    expect(
      config.find((node) => node.path === 'settings.pagination')?.kind,
    ).toBe('number');
    expect(config.find((node) => node.path === 'nav_button.enable')?.kind).toBe(
      'boolean',
    );
    const theme = leaves(fieldsOf(await sample('theme.json')));
    expect(theme.map((node) => node.kind)).toStrictEqual(
      theme.map(() => 'string'),
    );
    expect(theme).toHaveLength(10);
  });
});

describe('fieldTree: the documents of the sample bundle that come from one file (3.10b)', () => {
  /** The tree of a document of the bundle, built from its schema entry, as the editor does. */
  async function treeOf(key: string) {
    const documents = JSON.parse(
      await readFile(path.join(FIXTURE, 'documents.json'), 'utf8'),
    ) as { key: string; format: 'json' | 'yaml' }[];
    const schemas = JSON.parse(
      await readFile(path.join(FIXTURE, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    const doc = documents.find((item) => item.key === key);
    if (doc === undefined) throw new Error(`no document ${key}`);
    return fieldTree({
      document: doc,
      entry: schemas[key.split('/')[0] ?? ''],
      value: {},
    });
  }

  it.each([
    ['stats/sites', 'label:string,value:string,updated:date'],
    ['stats/uptime', 'label:string,value:string,updated:date'],
    ['testimonials/t-ana', 'name:string,role:string,quote:string,avatar:image'],
  ])(
    'types %s per entry, from its schema, not from its value',
    async (key, shape) => {
      const tree = await treeOf(key);
      expect(
        tree.fields.map((node) => `${node.key}:${node.kind}`).join(','),
      ).toBe(shape);
      expect(tree.fields.every((node) => node.inferred === undefined)).toBe(
        true,
      );
    },
  );
});

describe('fieldTree: a shown value of another kind than the saved one (3.10b review)', () => {
  const treeOf = (value: unknown, shown: unknown) =>
    fieldTree({
      document: { format: 'json' },
      entry: undefined,
      value,
      shown,
    });

  it('turns a field, a group and a list that the shown value changed to json, with their keys', () => {
    const tree = treeOf(
      { a: 'x', b: { c: 1 }, d: [1], e: true },
      { a: 5, b: 'no', d: {}, e: true },
    );
    expect(tree.fields.map((n) => [n.key, n.kind, n.note])).toStrictEqual([
      ['a', 'json', 'value-mismatch'],
      ['b', 'json', 'value-mismatch'],
      ['d', 'json', 'value-mismatch'],
      ['e', 'boolean', undefined],
    ]);
  });

  it('keeps the typed tree for a shown value of the same kinds, or one that lacks a key', () => {
    const tree = treeOf({ a: 'x', b: { c: 1 } }, { a: 'y', b: { c: 2 } });
    expect(tree.fields.map((n) => n.kind)).toStrictEqual(['string', 'group']);
    expect(treeOf({ a: 'x' }, {}).fields.map((n) => n.kind)).toStrictEqual([
      'string',
    ]);
  });

  it('turns a null into json, and keeps one json node when the whole shown value is not an object', () => {
    expect(treeOf({ a: 'x' }, { a: null }).fields[0]?.kind).toBe('json');
    expect(treeOf({ a: 'x' }, 'text').fields.map((n) => n.kind)).toStrictEqual([
      'json',
    ]);
  });

  it('turns a list to json when a restored row is of another kind, a scalar row or an object row', () => {
    const saved = { sizes: [16, 18], links: [{ title: 'Docs' }] };
    expect(
      treeOf(saved, {
        sizes: [16, 'large'],
        links: [{ title: 'Docs' }],
      }).fields.map((n) => n.kind),
    ).toStrictEqual(['json', 'list']);
    expect(
      treeOf(saved, { sizes: [16], links: ['legacy link'] }).fields.map(
        (n) => n.kind,
      ),
    ).toStrictEqual(['list', 'json']);
    expect(
      treeOf(saved, { sizes: [16], links: [{ title: 42 }] }).fields.map(
        (n) => n.kind,
      ),
    ).toStrictEqual(['list', 'json']);
  });

  it('turns a nested group to json when the restored draft adds a key the group lacks', () => {
    const saved = { seo: { title: 'x' }, rows: [{ a: 'b' }] };
    expect(
      treeOf(saved, {
        seo: { title: 'x', description: 'd' },
        rows: [{ a: 'b' }],
      }).fields.map((n) => n.kind),
    ).toStrictEqual(['json', 'list']);
    expect(
      treeOf(saved, {
        seo: { title: 'y' },
        rows: [{ a: 'b', c: 'd' }],
      }).fields.map((n) => n.kind),
    ).toStrictEqual(['group', 'json']);
  });
});
