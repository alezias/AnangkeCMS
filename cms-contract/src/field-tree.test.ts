import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  branchOf,
  type FieldNode,
  type FieldTree,
  fieldTree,
  rootUnionOf,
  type UnionNode,
} from './field-tree.ts';

/** A document as the field tree takes it (its format and flags), so the tests need no other package's types. */
type DocumentRecord = Parameters<typeof fieldTree>[0]['document'] & {
  readonly key: string;
};

/** A collection entry in schema.json, as far as these tests read it. */
type CollectionEntry = { readonly schema?: Obj };

type Obj = Record<string, unknown>;

/** The sample bundle of cms-server (its fixture, written by the build). Read by a relative path, not imported:
 *  cms-server never imports the editor, and the editor reads the sample's files only. */
const FIXTURE = path.resolve(
  import.meta.dirname,
  '../../cms-server/test/fixtures/bundle',
);

/** The tree of one field `x` of an object schema, in a json document. */
function nodeOf(field: unknown): FieldNode {
  const tree = fieldTree({
    document: { format: 'json' },
    entry: { schema: { type: 'object', properties: { x: field } } },
  });
  const node = tree.fields[0];
  if (node === undefined) throw new Error('the tree has no field x');
  return unkeyed(node);
}

/** The fields of an object schema, in a json document. */
function fieldsOf(schema: unknown): readonly FieldNode[] {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema },
  }).fields.map(unkeyed);
}

/** A node without its raw key, all the way down. These tests state a node's shape; the key has its own tests. */
function unkeyed(node: FieldNode): FieldNode {
  const { key: _key, ...rest } = node;
  switch (node.kind) {
    case 'group':
      return { ...rest, fields: node.fields.map(unkeyed) } as FieldNode;
    case 'list':
      return { ...rest, item: unkeyed(node.item) } as FieldNode;
    case 'union':
      return {
        ...rest,
        branches: node.branches.map((branch) => ({
          ...branch,
          fields: branch.fields.map(unkeyed),
        })),
      } as FieldNode;
    default:
      return rest as FieldNode;
  }
}

/** A field and every node below it, depth first. */
function allNodes(nodes: readonly FieldNode[]): FieldNode[] {
  return nodes.flatMap((node) => [node, ...childrenOf(node)]);
}

function childrenOf(node: FieldNode): FieldNode[] {
  switch (node.kind) {
    case 'list':
      return allNodes([node.item]);
    case 'group':
      return allNodes(node.fields);
    case 'union':
      return node.branches.flatMap((branch) => allNodes(branch.fields));
    default:
      return [];
  }
}

/** The node at a path, in the whole tree. */
function at(tree: FieldTree, nodePath: string): FieldNode | undefined {
  const node = allNodes(tree.fields).find((item) => item.path === nodePath);
  return node === undefined ? undefined : unkeyed(node);
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every field path of a schema, by its walk: each property, the items of an array (`[]`), and the
 *  properties of each union branch at the same path. Written here, apart from the editor, so that the test checks the
 *  tree against the schema and not against itself. */
function schemaPaths(node: unknown, prefix = ''): string[] {
  if (!isObj(node)) return [];
  const out: string[] = [];
  if (isObj(node.properties)) {
    for (const [key, child] of Object.entries(node.properties)) {
      const own = prefix === '' ? key : `${prefix}.${key}`;
      out.push(own, ...schemaPaths(child, own));
    }
  }
  if (isObj(node.items)) {
    const own = `${prefix}[]`;
    out.push(own, ...schemaPaths(node.items, own));
  }
  if (Array.isArray(node.oneOf)) {
    for (const branch of node.oneOf) out.push(...schemaPaths(branch, prefix));
  }
  return out;
}

describe('fieldTree: the node kind of each schema shape', () => {
  it.each<[string, unknown, string]>([
    ['a string', { type: 'string' }, 'string'],
    [
      'a textarea widget',
      { type: 'string', ui: { widget: 'textarea' } },
      'text',
    ],
    [
      'a markdown widget',
      { type: 'string', ui: { widget: 'markdown' } },
      'markdown',
    ],
    [
      'the public-image widget, which stays a string',
      { type: 'string', ui: { widget: 'public-image' } },
      'string',
    ],
    [
      'a widget the editor does not know, which is ignored',
      { type: 'string', ui: { widget: 'slider' } },
      'string',
    ],
    ['a date marker', { type: 'string', cms: 'date' }, 'date'],
    ['an image marker', { type: 'string', cms: 'image' }, 'image'],
    [
      'a reference marker',
      { type: 'string', cms: 'reference', collection: 'authors' },
      'reference',
    ],
    ['an enum of strings', { type: 'string', enum: ['a', 'b'] }, 'enum'],
    ['a number', { type: 'number' }, 'number'],
    ['an integer', { type: 'integer' }, 'number'],
    ['a boolean', { type: 'boolean' }, 'boolean'],
    [
      'an array with items',
      { type: 'array', items: { type: 'string' } },
      'list',
    ],
    ['an object with properties', { type: 'object', properties: {} }, 'group'],
    [
      'a union with a discriminator',
      {
        oneOf: [
          {
            type: 'object',
            properties: { type: { type: 'string', const: 'a' } },
          },
        ],
        cmsDiscriminator: 'type',
      },
      'union',
    ],
    ['a nullable string', { type: ['string', 'null'] }, 'string'],
    ['a nullable date', { type: ['string', 'null'], cms: 'date' }, 'date'],
  ])('gives %s its kind', (_name, field, kind) => {
    expect(nodeOf(field).kind).toBe(kind);
  });

  it.each<[string, unknown, { textless: true }?]>([
    ['a node with no type', {}],
    ['a null only', { type: 'null' }, { textless: true }],
    ['a constant with no type', { const: { a: 1 } }, { textless: true }],
    ['parts that all take a text', { allOf: [{ type: 'string' }, {}] }],
    [
      'a part that takes no text',
      { allOf: [{ type: 'number' }, {}] },
      { textless: true },
    ],
    ['items and no type', { items: { type: 'string' } }, { textless: true }],
    ['two types that are not null', { type: ['string', 'number'] }],
    ['a $ref that names nothing', { $ref: '#/$defs/missing' }],
    [
      'a oneOf with no cmsDiscriminator',
      { oneOf: [{ type: 'object', properties: { type: { const: 'a' } } }] },
      { textless: true },
    ],
    ['an anyOf', { anyOf: [{ type: 'string' }], cmsDiscriminator: 'type' }],
  ])('gives %s the json kind, with no json type', (_name, field, marks) => {
    expect(nodeOf(field)).toStrictEqual({
      kind: 'json',
      path: 'x',
      label: 'X',
      hidden: false,
      ...marks,
    });
  });

  it.each<[string, unknown, string]>([
    [
      'a record: an object with no properties',
      { type: 'object', propertyNames: { type: 'string' } },
      'object',
    ],
    ['an array with no items', { type: 'array' }, 'array'],
    [
      'an array whose items are not a schema',
      { type: 'array', items: true },
      'array',
    ],
    [
      'a cms marker the editor does not know',
      { type: 'string', cms: 'slug' },
      'string',
    ],
    [
      'a cms marker on an array',
      { type: 'array', items: { type: 'string' }, cms: 'image' },
      'array',
    ],
    ['an integer with a cms marker', { type: 'integer', cms: 'x' }, 'integer'],
    [
      'a reference with no collection',
      { type: 'string', cms: 'reference' },
      'string',
    ],
    ['a date on a number', { type: 'number', cms: 'date' }, 'number'],
    ['an enum on a number', { type: 'number', enum: [1, 2] }, 'number'],
    ['an enum on a boolean', { type: 'boolean', enum: [true] }, 'boolean'],
    [
      'an enum with a value that is not a string',
      { type: 'string', enum: ['a', 1] },
      'string',
    ],
    ['an empty enum', { type: 'string', enum: [] }, 'string'],
  ])(
    'gives %s the json kind, with the json type its schema names',
    (_name, field, jsonType) => {
      expect(nodeOf(field)).toStrictEqual({
        kind: 'json',
        path: 'x',
        label: 'X',
        hidden: false,
        jsonType,
      });
    },
  );

  it('gives a property whose schema is not an object the json kind at its path', () => {
    expect(nodeOf(true)).toStrictEqual({
      kind: 'json',
      path: 'x',
      label: 'X',
      hidden: false,
    });
  });

  it('gives a json field for a whole document whose entry is missing, unusable or has no schema', () => {
    const whole = { kind: 'json', path: '', label: 'Document', hidden: false };
    expect(
      fieldTree({ document: { format: 'json' }, entry: undefined }).fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({ document: { format: 'json' }, entry: 'nope' }).fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({ document: { format: 'json' }, entry: null }).fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({ document: { format: 'json' }, entry: { error: 'no export' } })
        .fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({ document: { format: 'json' }, entry: { schema: [] } }).fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({
        document: { format: 'json' },
        entry: { schema: { type: 'object' } },
      }).fields,
    ).toStrictEqual([whole]);
    expect(
      fieldTree({
        document: { format: 'json' },
        entry: { schema: { type: 'string' } },
      }).fields,
    ).toStrictEqual([whole]);
  });
});

describe('fieldTree: labels, hidden fields and order', () => {
  it('labels a field by ui.label, else by its key made readable', () => {
    const schema = {
      type: 'object',
      properties: {
        meta_title: { type: 'string' },
        'call-to-action': { type: 'string' },
        URL: { type: 'string' },
        a__b: { type: 'string' },
        _lead: { type: 'string' },
        titled: { type: 'string', ui: { label: 'Heading' } },
        bad: { type: 'string', ui: { label: 3 } },
      },
    };
    expect(fieldsOf(schema).map((node) => node.label)).toStrictEqual([
      'Meta title',
      'Call to action',
      'URL',
      'A b',
      'Lead',
      'Heading',
      'Bad',
    ]);
  });

  it('keeps a hidden field, marked hidden, and treats only the boolean true as hidden', () => {
    const schema = {
      type: 'object',
      properties: {
        secret: { type: 'string', ui: { hidden: true } },
        loose: { type: 'string', ui: { hidden: 'yes' } },
      },
    };
    expect(
      fieldsOf(schema).map((node) => [node.path, node.hidden]),
    ).toStrictEqual([
      ['secret', true],
      ['loose', false],
    ]);
  });

  it("keeps the schema's property order", () => {
    const schema = {
      type: 'object',
      properties: {
        z: { type: 'string' },
        a: { type: 'string' },
        m: { type: 'string' },
      },
    };
    expect(fieldsOf(schema).map((node) => node.path)).toStrictEqual([
      'z',
      'a',
      'm',
    ]);
  });

  it('gives a list item the label of its list, and a nested group its own paths', () => {
    const schema = {
      type: 'object',
      properties: {
        tags: { type: 'array', items: { type: 'string' } },
        site: { type: 'object', properties: { base_url: { type: 'string' } } },
      },
    };
    const tree = fieldTree({ document: { format: 'json' }, entry: { schema } });
    expect(at(tree, 'tags[]')).toStrictEqual({
      kind: 'string',
      path: 'tags[]',
      label: 'Tags',
      hidden: false,
    });
    expect(at(tree, 'site.base_url')).toStrictEqual({
      kind: 'string',
      path: 'site.base_url',
      label: 'Base url',
      hidden: false,
    });
  });
});

describe('fieldTree: the shape of each node', () => {
  it('gives an enum its options, a reference its collection', () => {
    expect(nodeOf({ type: 'string', enum: ['a', 'b'] })).toStrictEqual({
      kind: 'enum',
      path: 'x',
      label: 'X',
      hidden: false,
      options: ['a', 'b'],
    });
    expect(
      nodeOf({ type: 'string', cms: 'reference', collection: 'authors' }),
    ).toStrictEqual({
      kind: 'reference',
      path: 'x',
      label: 'X',
      hidden: false,
      collection: 'authors',
    });
  });

  it('gives a list its item, a union its discriminator and branches, each branch listing its fields', () => {
    const schema = {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: {
            oneOf: [
              {
                type: 'object',
                properties: {
                  type: { type: 'string', const: 'banner' },
                  title: { type: 'string' },
                },
              },
            ],
            cmsDiscriminator: 'type',
          },
        },
      },
    };
    expect(
      fieldTree({ document: { format: 'json' }, entry: { schema } }).fields.map(
        unkeyed,
      ),
    ).toStrictEqual([
      {
        kind: 'list',
        path: 'blocks',
        label: 'Blocks',
        hidden: false,
        item: {
          kind: 'union',
          path: 'blocks[]',
          label: 'Blocks',
          hidden: false,
          discriminator: 'type',
          branches: [
            {
              type: 'banner',
              fields: [
                {
                  kind: 'string',
                  path: 'blocks[].type',
                  label: 'Type',
                  hidden: true,
                },
                {
                  kind: 'string',
                  path: 'blocks[].title',
                  label: 'Title',
                  hidden: false,
                },
              ],
            },
          ],
        },
      },
    ]);
  });

  it('gives a nested group and its list items their full paths', () => {
    const field = {
      type: 'object',
      properties: {
        a: {
          type: 'object',
          properties: {
            b: {
              type: 'array',
              items: { type: 'object', properties: { c: { type: 'string' } } },
            },
          },
        },
      },
    };
    expect(allNodes([nodeOf(field)]).map((node) => node.path)).toStrictEqual([
      'x',
      'x.a',
      'x.a.b',
      'x.a.b[]',
      'x.a.b[].c',
    ]);
  });

  it('reads the keys __proto__, constructor and toString as fields', () => {
    const schema = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"number"},"toString":{"type":"boolean"}}}',
    );
    expect(
      fieldsOf(schema).map((node) => [node.path, node.kind]),
    ).toStrictEqual([
      ['__proto__', 'string'],
      ['constructor', 'number'],
      ['toString', 'boolean'],
    ]);
  });
});

describe('fieldTree: unions (cmsDiscriminator)', () => {
  const branch = (properties: unknown): unknown => ({
    type: 'object',
    properties,
  });

  it('takes each branch type from the constant of its discriminator', () => {
    const union = nodeOf({
      oneOf: [
        branch({ kind: { const: 'a' } }),
        branch({ kind: { const: 'b' } }),
      ],
      cmsDiscriminator: 'kind',
    });
    expect(union).toMatchObject({
      kind: 'union',
      discriminator: 'kind',
      branches: [{ type: 'a' }, { type: 'b' }],
    });
  });

  it.each<[string, unknown]>([
    [
      'a branch whose discriminator has no constant',
      {
        oneOf: [branch({ kind: { type: 'string' } })],
        cmsDiscriminator: 'kind',
      },
    ],
    [
      'a branch that is not an object',
      { oneOf: [true], cmsDiscriminator: 'kind' },
    ],
    [
      'a branch with no properties',
      { oneOf: [{ type: 'object' }], cmsDiscriminator: 'kind' },
    ],
    ['an empty oneOf', { oneOf: [], cmsDiscriminator: 'kind' }],
    [
      'a discriminator that is not a string',
      { oneOf: [branch({ kind: { const: 'a' } })], cmsDiscriminator: 1 },
    ],
    [
      'a discriminator that the branch does not declare, though Object.prototype has it',
      { oneOf: [branch({})], cmsDiscriminator: 'toString' },
    ],
    [
      'one bad branch among good ones',
      {
        oneOf: [branch({ kind: { const: 'a' } }), true],
        cmsDiscriminator: 'kind',
      },
    ],
  ])('gives json for %s', (_name, field) => {
    expect(nodeOf(field).kind).toBe('json');
  });

  it('gives a branch named constructor its constant', () => {
    const union = nodeOf({
      oneOf: [branch({ constructor: { const: 'a' } })],
      cmsDiscriminator: 'constructor',
    });
    expect(union).toMatchObject({
      kind: 'union',
      discriminator: 'constructor',
      branches: [{ type: 'a' }],
    });
  });
});

/** A collection whose documents each have their own shape: a discriminated union at the root, with two branches. */
function rootUnionSchema(): Obj {
  return {
    oneOf: [
      {
        type: 'object',
        properties: {
          template: { type: 'string', const: 'home' },
          title: { type: 'string' },
          hero: {
            type: 'object',
            properties: { title: { type: 'string' } },
            required: ['title'],
          },
        },
        required: ['template', 'title'],
      },
      {
        type: 'object',
        properties: {
          template: { type: 'string', const: 'about' },
          count: { type: 'number' },
        },
        required: ['template'],
      },
    ],
    cmsDiscriminator: 'template',
  };
}

/** The tree of a YAML document whose collection has the root union, with the value and the draft the form shows. */
function rootUnionTree(value: unknown, shown?: unknown): FieldTree {
  return fieldTree({
    document: { format: 'yaml' },
    entry: { schema: rootUnionSchema() },
    value,
    shown,
  });
}

/** The union node of the root union: a test that needs one fails here when the schema is not one. */
function rootUnion(): UnionNode {
  const node = rootUnionOf({ schema: rootUnionSchema() });
  if (node === undefined) throw new Error('the root is not a union');
  return node;
}

describe('fieldTree: a root union', () => {
  it('gives the fields of the branch its value names, the discriminator hidden, with the paths of a group root', () => {
    const tree = rootUnionTree({
      template: 'home',
      title: 'Hi',
      hero: { title: 'Top' },
    });
    expect(
      tree.fields.map((node) => [node.key, node.path, node.kind, node.hidden]),
    ).toStrictEqual([
      ['template', 'template', 'string', true],
      ['title', 'title', 'string', false],
      ['hero', 'hero', 'group', false],
    ]);
    expect(at(tree, 'hero.title')).toMatchObject({
      kind: 'string',
      hidden: false,
    });
    expect(tree).not.toHaveProperty('rootFallback');
  });

  it('chooses the branch the draft shows over the saved value, and the saved value when no draft is given', () => {
    const paths = (tree: FieldTree) => tree.fields.map((node) => node.path);
    expect(
      paths(
        rootUnionTree(
          { template: 'home', title: 'Hi' },
          { template: 'about', count: 2 },
        ),
      ),
    ).toStrictEqual(['template', 'count']);
    expect(
      paths(rootUnionTree({ template: 'home', title: 'Hi' })),
    ).toStrictEqual(['template', 'title', 'hero']);
  });

  it('gives the one JSON field and the rootFallback when the value names no branch', () => {
    const fallback = {
      fields: [{ kind: 'json', path: '', label: 'Document', hidden: false }],
      rootFallback: { kind: 'union-root', discriminator: 'template' },
    };
    expect(rootUnionTree(undefined)).toStrictEqual(fallback);
    expect(rootUnionTree({ title: 'Hi' })).toStrictEqual(fallback);
    expect(rootUnionTree({ template: 'legacy' })).toStrictEqual(fallback);
    expect(rootUnionTree({ template: 1 })).toStrictEqual(fallback);
    expect(rootUnionTree('home')).toStrictEqual(fallback);
    expect(rootUnionTree(null)).toStrictEqual(fallback);
    // The draft names no branch, though the saved value does: the form shows the fallback.
    expect(
      rootUnionTree({ template: 'home', title: 'Hi' }, { template: 'legacy' }),
    ).toStrictEqual(fallback);
  });

  it.each<[string, unknown]>([
    [
      'a discriminator that is not a string',
      { ...rootUnionSchema(), cmsDiscriminator: 1 },
    ],
    [
      'a branch with no properties',
      { oneOf: [{ type: 'object' }], cmsDiscriminator: 'template' },
    ],
    [
      'a branch whose discriminator is a number',
      {
        oneOf: [
          {
            type: 'object',
            properties: { template: { type: 'number', const: 1 } },
          },
        ],
        cmsDiscriminator: 'template',
      },
    ],
    [
      'a branch that is itself a union',
      {
        oneOf: [{ ...rootUnionSchema() }],
        cmsDiscriminator: 'template',
      },
    ],
  ])(
    'gives the plain JSON field and no rootFallback for a malformed root union: %s',
    (_name, schema) => {
      expect(
        fieldTree({
          document: { format: 'yaml' },
          entry: { schema },
          value: { template: 'home' },
        }),
      ).toStrictEqual({
        fields: [{ kind: 'json', path: '', label: 'Document', hidden: false }],
      });
    },
  );

  it('gives a Markdown document the same root union, its frontmatter being the data', () => {
    const body = {
      kind: 'markdown',
      path: 'body',
      label: 'Body',
      hidden: false,
    };
    const chosen = fieldTree({
      document: { format: 'md' },
      entry: { schema: rootUnionSchema() },
      value: { template: 'about', count: 1 },
    });
    expect(chosen.fields.map((node) => node.path)).toStrictEqual([
      'template',
      'count',
    ]);
    expect(chosen.body).toStrictEqual(body);
    expect(chosen).not.toHaveProperty('rootFallback');
    expect(
      fieldTree({
        document: { format: 'md' },
        entry: { schema: rootUnionSchema() },
        value: { title: 'Hi' },
      }),
    ).toStrictEqual({
      fields: [{ kind: 'json', path: '', label: 'Document', hidden: false }],
      body,
      rootFallback: { kind: 'union-root', discriminator: 'template' },
    });
  });

  it('notes a listed field of the branch the draft names, and no field of another branch', () => {
    const noteOf = (saved: unknown, draft: unknown) =>
      fieldTree({
        document: { format: 'yaml', buildTimeFields: ['title'] },
        entry: { schema: rootUnionSchema() },
        saveValue: saved,
        value: draft,
        shown: draft,
      }).note;
    expect(
      noteOf({ template: 'about' }, { template: 'home', title: 'Hi' }),
    ).toBe('some');
    expect(
      noteOf({ template: 'about' }, { template: 'about', count: 2 }),
    ).toBeUndefined();
  });

  it('notes a listed Markdown field of the branch the draft names', () => {
    const noteOf = (draft: unknown) =>
      fieldTree({
        document: { format: 'md', buildTimeFields: ['data.title'] },
        entry: { schema: rootUnionSchema() },
        value: draft,
      }).note;
    expect(noteOf({ template: 'home', title: 'Hi' })).toBe('some');
    expect(noteOf({ template: 'about', count: 2 })).toBeUndefined();
  });
});

describe('rootUnionOf: the union of a collection whose root is one', () => {
  it('gives the union node of a root discriminated union, with its branches', () => {
    const union = rootUnionOf({ schema: rootUnionSchema() });
    expect(union).toMatchObject({
      kind: 'union',
      path: '',
      discriminator: 'template',
    });
    expect(union?.branches.map((branch) => branch.type)).toStrictEqual([
      'home',
      'about',
    ]);
  });

  it('gives each branch its schema title, and leaves the title out of a branch that has none', () => {
    const union = rootUnionOf({
      schema: {
        oneOf: [
          {
            title: 'Home page',
            type: 'object',
            properties: { template: { type: 'string', const: 'home' } },
            required: ['template'],
          },
          {
            type: 'object',
            properties: { template: { type: 'string', const: 'about' } },
            required: ['template'],
          },
        ],
        cmsDiscriminator: 'template',
      },
    });
    expect(union?.branches[0]?.title).toBe('Home page');
    expect(union?.branches[1]).not.toHaveProperty('title');
  });

  it('gives the fields of each branch as the field tree gives them for a value naming it', () => {
    const union = rootUnion();
    const tree = rootUnionTree({ template: 'about', count: 2 });
    expect(branchOf(union, { template: 'about' })?.fields).toStrictEqual(
      tree.fields,
    );
  });

  it.each<[string, unknown]>([
    ['no entry', undefined],
    ['an entry with no schema', {}],
    ['a group root', { schema: { type: 'object', properties: {} } }],
    [
      'a malformed union',
      { schema: { oneOf: [{ type: 'object' }], cmsDiscriminator: 'template' } },
    ],
  ])('gives undefined for %s', (_name, entry) => {
    expect(rootUnionOf(entry)).toBeUndefined();
  });
});

describe('branchOf: the branch a root union value names', () => {
  it.each(['home', 'about'])('finds the branch of type %s', (type) => {
    expect(branchOf(rootUnion(), { template: type })?.type).toBe(type);
  });

  it.each<[string, unknown]>([
    ['no value', undefined],
    ['null', null],
    ['a string', 'home'],
    ['an array', [{ template: 'home' }]],
    ['an object with no discriminator', { title: 'Hi' }],
    ['an object with an unknown type', { template: 'legacy' }],
    ['an object with another case of a type', { template: 'Home' }],
    ['an object with a type that is not a string', { template: ['home'] }],
  ])('names no branch for %s', (_name, value) => {
    expect(branchOf(rootUnion(), value)).toBeUndefined();
  });

  it('reads the discriminator only as an own property of the value', () => {
    const inherited: unknown = Object.create({ template: 'home' });
    expect(branchOf(rootUnion(), inherited)).toBeUndefined();
  });
});

describe('fieldTree: $ref into $defs', () => {
  it('follows a $ref into $defs, and the node keywords that sit beside it win', () => {
    const schema = {
      type: 'object',
      properties: { day: { $ref: '#/$defs/day', ui: { label: 'Published' } } },
      $defs: { day: { type: 'string', cms: 'date' } },
    };
    expect(fieldsOf(schema)).toStrictEqual([
      { kind: 'date', path: 'day', label: 'Published', hidden: false },
    ]);
  });

  it.each<[string, unknown]>([
    ['a $ref outside $defs', { $ref: '#/definitions/day' }],
    ['a $defs name that is not in $defs', { $ref: '#/$defs/constructor' }],
    ['a $defs entry that is not a schema', { $ref: '#/$defs/flag' }],
  ])('gives json for %s', (_name, field) => {
    const schema = {
      type: 'object',
      properties: { x: field },
      $defs: { flag: true },
    };
    expect(fieldsOf(schema)).toStrictEqual([
      { kind: 'json', path: 'x', label: 'X', hidden: false },
    ]);
  });

  it('cuts a cycle: the recursive field is json, and the tree stays finite', () => {
    const schema = {
      type: 'object',
      properties: { self: { $ref: '#/$defs/node' } },
      $defs: {
        node: {
          type: 'object',
          properties: { child: { $ref: '#/$defs/node' } },
        },
      },
    };
    expect(fieldsOf(schema)).toStrictEqual([
      {
        kind: 'group',
        path: 'self',
        label: 'Self',
        hidden: false,
        fields: [
          { kind: 'json', path: 'self.child', label: 'Child', hidden: false },
        ],
      },
    ]);
  });

  it('cuts a cycle that runs through a nullable $ref too', () => {
    const schema = {
      type: 'object',
      properties: { self: { $ref: '#/$defs/node' } },
      $defs: {
        node: {
          type: 'object',
          properties: {
            child: { anyOf: [{ $ref: '#/$defs/node' }, { type: 'null' }] },
          },
        },
      },
    };
    expect(fieldsOf(schema)).toStrictEqual([
      {
        kind: 'group',
        path: 'self',
        label: 'Self',
        hidden: false,
        fields: [
          { kind: 'json', path: 'self.child', label: 'Child', hidden: false },
        ],
      },
    ]);
  });
});

/** A schema with a string `title` and a list of objects with a string `text`. */
function lineBreakSchema(): unknown {
  return {
    type: 'object',
    properties: {
      title: { type: 'string' },
      blocks: {
        type: 'array',
        items: { type: 'object', properties: { text: { type: 'string' } } },
      },
    },
  };
}

describe('fieldTree: line breaks in a value', () => {
  it.each(['a\nb', 'a\r\nb', 'a\rb'])(
    'makes a string whose value holds a line break (%j) text',
    (text) => {
      const tree = fieldTree({
        document: { format: 'json' },
        entry: { schema: lineBreakSchema() },
        value: { title: text },
      });
      expect(at(tree, 'title')?.kind).toBe('text');
    },
  );

  it('keeps a string with no line break, and a backslash n in its text, a string', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: { schema: lineBreakSchema() },
      value: { title: 'a\\nb' },
    });
    expect(at(tree, 'title')?.kind).toBe('string');
  });

  it('applies to the items of a list that hold a line break', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: { schema: lineBreakSchema() },
      value: { blocks: [{ text: 'one' }, { text: 'two\nthree' }] },
    });
    expect(
      allNodes(tree.fields).map((node) => [node.path, node.kind]),
    ).toStrictEqual([
      ['title', 'string'],
      ['blocks', 'list'],
      ['blocks[]', 'group'],
      ['blocks[].text', 'text'],
    ]);
  });

  it('changes nothing when the line break is in a field the schema does not name; a value that is not an object is a json document', () => {
    const plain = fieldTree({
      document: { format: 'json' },
      entry: { schema: lineBreakSchema() },
      value: 'a\nb',
    });
    const other = fieldTree({
      document: { format: 'json' },
      entry: { schema: lineBreakSchema() },
      value: { other: 'a\nb' },
    });
    expect(plain.fields).toStrictEqual([
      { kind: 'json', path: '', label: 'Document', hidden: false },
    ]);
    expect(at(other, 'title')?.kind).toBe('string');
  });

  it('keeps an enum an enum with a line break in its value', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { kind: { type: 'string', enum: ['a\nb'] } },
        },
      },
      value: { kind: 'a\nb' },
    });
    expect(at(tree, 'kind')?.kind).toBe('enum');
  });
});

describe('fieldTree: the body of a Markdown or MDX document', () => {
  it('gives a Markdown document a markdown body outside its fields', () => {
    const tree = fieldTree({ document: { format: 'md' }, entry: undefined });
    expect(tree.body).toStrictEqual({
      kind: 'markdown',
      path: 'body',
      label: 'Body',
      hidden: false,
    });
  });

  it('notes that an MDX body is previewed after a publish', () => {
    const tree = fieldTree({ document: { format: 'mdx' }, entry: undefined });
    expect(tree.body).toStrictEqual({
      kind: 'markdown',
      path: 'body',
      label: 'Body',
      hidden: false,
      note: 'body-preview-after-publish',
    });
  });

  it.each<DocumentRecord['format']>(['json', 'yaml', 'toml', 'other'])(
    'gives a %s document no body',
    (format) => {
      expect(
        fieldTree({ document: { format }, entry: undefined }).body,
      ).toBeUndefined();
    },
  );

  it('gives a document with a build-time field the document note, and the MDX body its own note', () => {
    const mdx = fieldTree({
      document: { format: 'mdx', buildTimeFields: ['data.title'] },
      entry: undefined,
      value: { title: 'T' },
      saveValue: { data: { title: 'T' }, body: 'Text' },
    });
    expect(mdx.note).toBe('some');
    expect(mdx.body?.note).toBe('body-preview-after-publish');
    const md = fieldTree({
      document: { format: 'md', buildTimeFields: ['data.title'] },
      entry: undefined,
      value: { title: 'T' },
      saveValue: { data: { title: 'T' }, body: 'Text' },
    });
    expect(md.note).toBe('some');
    expect(md.body?.note).toBeUndefined();
  });

  it('reads a Markdown listing at the data or the body, not at the data fields themselves', () => {
    // Save compares a Markdown document's `{ data, body }`, so a frontmatter field is listed as `data.title`.
    const outside = fieldTree({
      document: { format: 'md', buildTimeFields: ['title'] },
      entry: { schema: titleSchema() },
      value: { title: 'T' },
      saveValue: { data: { title: 'T' }, body: 'Text' },
    });
    expect(outside.note).toBeUndefined();
    const body = fieldTree({
      document: { format: 'md', buildTimeFields: ['body'] },
      entry: { schema: titleSchema() },
      value: { title: 'T' },
      saveValue: { data: { title: 'T' }, body: 'Text' },
    });
    expect(body.note).toBe('some');
  });
});

describe('fieldTree: build-time fields', () => {
  it('gives a document listed as the whole file ("*") the whole-file note once, and none to its fields', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        site: { type: 'object', properties: { base: { type: 'string' } } },
      },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['*'] },
      entry: { schema },
      value: { title: 'a', site: { base: 'b' } },
    });
    expect(tree.note).toBe('whole');
    expect(allNodes(tree.fields).map((node) => node.note)).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // A whole-file listing covers the file whatever else it names, so it keeps the whole-file wording.
    expect(
      fieldTree({
        document: {
          format: 'json',
          buildTimeFields: ['*', 'blocks[].title'],
        },
        entry: { schema },
        value: { title: 'a', site: { base: 'b' } },
      }).note,
    ).toBe('whole');
  });

  it('gives a document with one dotted field the note for some fields only', () => {
    const schema = {
      type: 'object',
      properties: {
        site: {
          type: 'object',
          properties: {
            base_url: { type: 'string' },
            base_path: { type: 'string' },
          },
        },
        sitemap: { type: 'string' },
        title: { type: 'string' },
      },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['site.base_url'] },
      entry: { schema },
      value: {
        site: { base_url: '/a', base_path: '/b' },
        sitemap: 's',
        title: 't',
      },
    });
    expect(tree.note).toBe('some');
    expect(
      allNodes(tree.fields).map((node) => [node.path, node.note]),
    ).toStrictEqual([
      ['site', undefined],
      ['site.base_url', undefined],
      ['site.base_path', undefined],
      ['sitemap', undefined],
      ['title', undefined],
    ]);
  });

  it('gives the note for some fields for a listed group, not to the fields under it', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          properties: { name: { type: 'string' } },
        },
        title: { type: 'string' },
      },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings'] },
      entry: { schema },
      value: { settings: { name: 'Bob' }, title: 't' },
    });
    expect(tree.note).toBe('some');
    expect(
      allNodes(tree.fields).map((node) => [node.path, node.note]),
    ).toStrictEqual([
      ['settings', undefined],
      ['settings.name', undefined],
      ['title', undefined],
    ]);
  });

  it('gives the note for some fields for a whole listed list, and none to its items', () => {
    const schema = {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: { type: 'string' }, text: { type: 'string' } },
          },
        },
        other: { type: 'string' },
      },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['blocks'] },
      entry: { schema },
      // An empty list is a value Save compares, so a change to it is one Save sees.
      value: { blocks: [], other: 'o' },
    });
    expect(tree.note).toBe('some');
  });

  it('reads a listed path whose key looks like an index, or holds brackets', () => {
    // Save walks the keys a plain object actually has: a key "0" and a key "settings[prod]" are keys like any other.
    const byIndex = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings.0.title'] },
      entry: undefined,
      value: { settings: { '0': { title: 'x' } } },
    });
    expect(byIndex.note).toBe('some');
    const bracketed = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings[prod].title'] },
      entry: undefined,
      value: { 'settings[prod]': { title: 'x' } },
    });
    expect(bracketed.note).toBe('some');
  });

  it('notes an item path at its list, even when the list is only in the tree', () => {
    const schema = {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
    };
    const noteOf = (value: unknown, path: string) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: [path] },
        entry: { schema },
        value,
      }).note;
    // A change anywhere in the list counts: an empty list, a row edit, or a list the value lacks.
    expect(noteOf({ blocks: [] }, 'blocks[].title')).toBe('some');
    expect(noteOf({ blocks: [{ title: 'x' }] }, 'blocks[].title')).toBe('some');
    expect(noteOf({}, 'blocks[].title')).toBe('some');
  });

  it('notes a listed empty-string key, which is an own key and not the whole value', () => {
    const schema = {
      type: 'object',
      properties: { '': { type: 'string' } },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: [''] },
      entry: { schema },
      value: {},
    });
    expect(tree.note).toBe('some');
  });

  it('gives no note for a numeric step, which a plain-object walk cannot read', () => {
    // The documented dotted-key/array limit: `blocks.0.title` walks into the array and finds nothing.
    for (const [value, path] of [
      [{ blocks: [] }, 'blocks.length'],
      [{ blocks: [{ title: 'x' }] }, 'blocks.0.title'],
    ] as const) {
      const tree = fieldTree({
        document: { format: 'json', buildTimeFields: [path] },
        entry: undefined,
        value,
      });
      expect(tree.note).toBeUndefined();
    }
  });

  it('gives no note for a path that only matches a literal dotted key', () => {
    // Save splits the path on dots, so a document key that holds a dot is not what the listed path reads.
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings.title'] },
      entry: undefined,
      value: { 'settings.title': 'x' },
    });
    expect(tree.note).toBeUndefined();
  });

  it('reads a listed path with an empty segment and a trailing dot', () => {
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['a.'] },
      entry: undefined,
      value: { a: { '': 'x' } },
    });
    expect(tree.note).toBe('some');
  });

  it('gives the note for a field the form can add, creating a missing parent', () => {
    const schema = {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        subtitle: { type: 'string' },
        settings: {
          type: 'object',
          properties: { name: { type: 'string' } },
        },
      },
    };
    const top = fieldTree({
      document: { format: 'json', buildTimeFields: ['subtitle'] },
      entry: { schema },
      value: { title: 't' },
    });
    expect(top.note).toBe('some');
    // A missing optional group still shows its fields, and a write there creates the group (setPath).
    const missingGroup = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings.name'] },
      entry: { schema },
      value: { title: 't' },
    });
    expect(missingGroup.note).toBe('some');
    // A required field with no value can be filled and saved.
    const missingRequired = fieldTree({
      document: { format: 'json', buildTimeFields: ['title'] },
      entry: { schema },
      value: {},
    });
    expect(missingRequired.note).toBe('some');
  });

  it('gives no note for a field the form does not show or cannot write', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        secret: { type: 'string', ui: { hidden: true } },
        constructor: { type: 'string' },
        hiddenGroup: {
          type: 'object',
          ui: { hidden: true },
          properties: { name: { type: 'string' } },
        },
      },
    };
    for (const path of ['secret', 'constructor', 'nope']) {
      const tree = fieldTree({
        document: { format: 'json', buildTimeFields: [path] },
        entry: { schema },
        value: {},
      });
      expect(tree.note).toBeUndefined();
    }
    // A hidden ancestor hides the field too, and a read-only document offers no write at all.
    expect(
      fieldTree({
        document: { format: 'json', buildTimeFields: ['hiddenGroup.name'] },
        entry: { schema },
        value: {},
      }).note,
    ).toBeUndefined();
    expect(
      fieldTree({
        document: {
          format: 'toml',
          editable: false,
          buildTimeFields: ['title'],
        },
        entry: { schema },
        value: {},
      }).note,
    ).toBeUndefined();
  });

  it('notes a child of the active union branch, not of a union with no block', () => {
    const schema = {
      type: 'object',
      properties: {
        choice: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { const: 'a' },
                title: { type: 'string' },
                secret: { type: 'string', ui: { hidden: true } },
              },
            },
            {
              type: 'object',
              properties: { kind: { const: 'b' }, count: { type: 'number' } },
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
    };
    const active = (value: unknown, path: string) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: [path] },
        entry: { schema },
        value,
      }).note;
    expect(active({ choice: { kind: 'a' } }, 'choice.title')).toBe('some');
    // The form shows the fields of the branch the value names, and only those.
    expect(active({ choice: { kind: 'a' } }, 'choice.secret')).toBeUndefined();
    expect(active({ choice: { kind: 'b' } }, 'choice.title')).toBeUndefined();
    expect(active({}, 'choice.title')).toBeUndefined();
  });

  it('selects the union branch the draft shows, not the saved value, and falls back to the tree value', () => {
    const schema = {
      type: 'object',
      properties: {
        choice: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { const: 'a' },
                title: { type: 'string' },
              },
            },
            {
              type: 'object',
              properties: { kind: { const: 'b' }, count: { type: 'number' } },
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
    };
    // The stored branch names no branch (the form turns it into a JSON control), while the draft shows branch a, whose
    // Title field the form offers: the note must follow the draft.
    const noteOf = (stored: unknown, draft: unknown) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: ['choice.title'] },
        entry: { schema },
        value: draft,
        saveValue: stored,
        shown: draft,
      }).note;
    expect(
      noteOf({ choice: { kind: 'legacy' } }, { choice: { kind: 'a' } }),
    ).toBe('some');
    // The draft names branch b, which has no Title field: the form shows no field to add.
    expect(
      noteOf({ choice: { kind: 'b' } }, { choice: { kind: 'b' } }),
    ).toBeUndefined();
    // With no separate shown value, the tree's own value selects the branch.
    expect(
      fieldTree({
        document: { format: 'json', buildTimeFields: ['choice.title'] },
        entry: { schema },
        value: { choice: { kind: 'a' } },
      }).note,
    ).toBe('some');
  });

  it('shows the documented limit: a key added inside a JSON control has a note once it has a value', () => {
    // The JSON control writes a whole object, which the field tree cannot walk: a key it does not hold yet has no note.
    const schema = {
      type: 'object',
      properties: { settings: { type: 'object' } },
    };
    const noteOf = (value: unknown) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: ['settings.title'] },
        entry: { schema },
        value,
      }).note;
    expect(noteOf({ settings: {} })).toBeUndefined();
    expect(noteOf({ settings: { title: 'x' } })).toBe('some');
  });

  it('shows the documented limit: a key added under Other fields has a note once it has a value', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const noteOf = (value: unknown) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: ['legacy.deep'] },
        entry: { schema },
        value,
      }).note;
    expect(noteOf({ title: 't', legacy: {} })).toBeUndefined();
    expect(noteOf({ title: 't', legacy: { deep: 1 } })).toBe('some');
  });

  it('shows the documented limit: a key added in the whole-file JSON fallback has a note once it has a value', () => {
    const noteOf = (value: unknown) =>
      fieldTree({
        document: { format: 'json', buildTimeFields: ['title'] },
        entry: undefined,
        value,
      }).note;
    // A document with no schema entry and no keys opens as one json field.
    expect(noteOf({})).toBeUndefined();
    expect(noteOf({ title: 'x' })).toBe('some');
  });

  it('gives the note for a required field that has a value, or one the tree does not know', () => {
    // The value is what Save compares, so a field with a value can fire even when the form cannot add it.
    const schema = {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' }, other: { type: 'string' } },
    };
    expect(
      fieldTree({
        document: { format: 'json', buildTimeFields: ['title'] },
        entry: { schema },
        value: { title: 't' },
      }).note,
    ).toBe('some');
    expect(
      fieldTree({
        document: { format: 'json', buildTimeFields: ['title'] },
        entry: { schema: { type: 'object', properties: {} } },
        value: { title: 't' },
      }).note,
    ).toBe('some');
  });

  it('gives no note for an absent field under a scalar or inside a list', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          properties: { name: { type: 'string' } },
        },
        items: { type: 'array', items: { type: 'object' } },
      },
    };
    for (const [path, value] of [
      ['settings.name', { settings: 'text' }],
      ['items.name', { items: [] }],
    ] as const) {
      const tree = fieldTree({
        document: { format: 'json', buildTimeFields: [path] },
        entry: { schema },
        value,
      });
      expect(tree.note).toBeUndefined();
    }
  });

  it('gives the note for an absent optional frontmatter field of a Markdown document', () => {
    // The tree's paths start below `data`; a listed path is Save's own, so it carries the `data.` prefix.
    const tree = fieldTree({
      document: { format: 'md', buildTimeFields: ['data.subtitle'] },
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
          },
        },
      },
      value: { title: 'T' },
      saveValue: { data: { title: 'T' }, body: 'Text' },
    });
    expect(tree.note).toBe('some');
  });

  it('edits an emptied number of a data document as json, since nothing there would refuse the empty text', () => {
    const { fields } = fieldTree({
      document: { format: 'json' },
      entry: undefined,
      value: { price: 3 },
      shown: { price: '' },
    });
    expect(fields.map(({ kind }) => kind)).toStrictEqual(['json']);
  });

  it('gives the note of a data document above the form, not to its inferred fields', () => {
    const listed = fieldTree({
      document: { format: 'json', buildTimeFields: ['site.base_url'] },
      entry: undefined,
      value: { site: { base_url: '/a' } },
    });
    expect(listed.note).toBe('some');
    expect(listed.fields.map((node) => [node.path, node.note])).toStrictEqual([
      ['site', undefined],
    ]);
  });

  it('gives a document with no build-time fields, or no value and no optional field to add, no note', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' }, site: { type: 'string' } },
    };
    expect(
      fieldTree({ document: { format: 'json' }, entry: { schema } }).note,
    ).toBeUndefined();
    expect(
      fieldTree({ document: { format: 'json' }, entry: undefined }).note,
    ).toBeUndefined();
    expect(
      fieldTree({
        document: { format: 'json', buildTimeFields: [] },
        entry: { schema },
      }).note,
    ).toBeUndefined();
    const missing = fieldTree({
      document: { format: 'json', buildTimeFields: ['nope'] },
      entry: { schema },
      value: { title: 't' },
    });
    expect(missing.note).toBeUndefined();
  });
});

/** A schema with one string field `title`. */
function titleSchema(): unknown {
  return { type: 'object', properties: { title: { type: 'string' } } };
}

describe('fieldTree: the body hint', () => {
  it.each(['shown', 'hidden'] as const)(
    'carries the %s hint of a Markdown collection',
    (hint) => {
      const tree = fieldTree({
        document: { format: 'md' },
        entry: { schema: titleSchema(), body: hint },
      });
      expect(tree.bodyHint).toBe(hint);
    },
  );

  it.each([
    ['an entry without a hint', { schema: titleSchema() }],
    ['a hint of another value', { schema: titleSchema(), body: 'maybe' }],
    ['no entry', undefined],
  ])('has no hint for %s', (_name, entry) => {
    const tree = fieldTree({ document: { format: 'mdx' }, entry });
    expect(tree).not.toHaveProperty('bodyHint');
  });

  it('has no hint for a document with no body, whatever the entry says', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: { schema: titleSchema(), body: 'hidden' },
    });
    expect(tree).not.toHaveProperty('bodyHint');
  });
});

describe('fieldTree: read-only documents', () => {
  it('gives a document of a read-only collection the reason "collection"', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: { schema: titleSchema(), readOnly: true },
    });
    expect(tree.readOnly).toBe('collection');
  });

  it('gives a document whose format is not written the reason "format"', () => {
    const tree = fieldTree({
      document: { format: 'toml', editable: false },
      entry: { schema: titleSchema() },
    });
    expect(tree.readOnly).toBe('format');
  });

  it('gives the collection reason first when both apply', () => {
    const tree = fieldTree({
      document: { format: 'json', editable: false },
      entry: { schema: titleSchema(), readOnly: true },
    });
    expect(tree.readOnly).toBe('collection');
  });

  it('gives an editable document no read-only reason at all', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: { schema: titleSchema(), readOnly: false },
    });
    expect({ ...tree, fields: tree.fields.map(unkeyed) }).toStrictEqual({
      fields: [
        { kind: 'string', path: 'title', label: 'Title', hidden: false },
      ],
    });
  });
});

describe('the sample bundle', () => {
  it('gives a node for every field of every editable sample document; the four data documents give json', async () => {
    const documents = JSON.parse(
      await readFile(path.join(FIXTURE, 'documents.json'), 'utf8'),
    ) as DocumentRecord[];
    const schemas = JSON.parse(
      await readFile(path.join(FIXTURE, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    const dataDocuments: string[] = [];
    const missing: string[] = [];
    const kinds = new Set<string>();
    for (const doc of documents) {
      if (doc.editable === false) continue;
      const collection = doc.key.split('/')[0] ?? '';
      const entry: CollectionEntry | undefined = Object.hasOwn(
        schemas,
        collection,
      )
        ? (schemas[collection] as CollectionEntry)
        : undefined;
      const tree = fieldTree({ document: doc, entry });
      if (entry?.schema === undefined) {
        dataDocuments.push(
          `${doc.key}: ${tree.fields.map((node) => node.kind).join(',')}`,
        );
        continue;
      }
      const have = new Set(allNodes(tree.fields).map((node) => node.path));
      for (const fieldPath of schemaPaths(entry.schema)) {
        if (!have.has(fieldPath)) missing.push(`${doc.key}: ${fieldPath}`);
      }
      for (const node of allNodes(tree.fields)) kinds.add(node.kind);
    }
    expect(dataDocuments).toStrictEqual([
      'data:src/config/config.json: json',
      'data:src/config/menu.json: json',
      'data:src/config/social.json: json',
      'data:src/config/theme.json: json',
    ]);
    expect(missing).toStrictEqual([]);
    // The kinds the sample uses, exactly. A kind the sample starts to use (enum, say) is added here with its field.
    expect(kinds).toStrictEqual(
      new Set([
        'string',
        'text',
        'date',
        'image',
        'reference',
        'number',
        'boolean',
        'list',
        'group',
        'union',
      ]),
    );
  });

  it('gives a Markdown or MDX body to each editable Markdown document, and notes the MDX one', async () => {
    const documents = JSON.parse(
      await readFile(path.join(FIXTURE, 'documents.json'), 'utf8'),
    ) as DocumentRecord[];
    const schemas = JSON.parse(
      await readFile(path.join(FIXTURE, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    const withoutBody: string[] = [];
    const previewed: string[] = [];
    const bodiesOfOthers: string[] = [];
    for (const doc of documents) {
      if (doc.editable === false) continue;
      const collection = doc.key.split('/')[0] ?? '';
      const tree = fieldTree({
        document: doc,
        entry: Object.hasOwn(schemas, collection)
          ? schemas[collection]
          : undefined,
      });
      if (doc.format === 'md' || doc.format === 'mdx') {
        if (tree.body?.kind !== 'markdown') withoutBody.push(doc.key);
        if (tree.body?.note === 'body-preview-after-publish')
          previewed.push(doc.key);
      } else if (tree.body !== undefined) {
        bodiesOfOthers.push(doc.key);
      }
    }
    expect(withoutBody).toStrictEqual([]);
    expect(previewed).toStrictEqual(['pages/elements']);
    expect(bodiesOfOthers).toStrictEqual([]);
  });

  it('reads the ui hints and the cms markers of the sample into their nodes', async () => {
    const schemas = JSON.parse(
      await readFile(path.join(FIXTURE, 'schema.json'), 'utf8'),
    ) as Record<string, unknown>;
    const blog = fieldTree({ document: { format: 'md' }, entry: schemas.blog });
    expect(at(blog, 'description')).toStrictEqual({
      kind: 'text',
      path: 'description',
      label: 'Description',
      hidden: false,
    });
    expect(at(blog, 'date')).toStrictEqual({
      kind: 'date',
      path: 'date',
      label: 'Date',
      hidden: false,
    });
    expect(at(blog, 'author')).toStrictEqual({
      kind: 'reference',
      path: 'author',
      label: 'Author',
      hidden: false,
      collection: 'authors',
    });
    const landing = fieldTree({
      document: { format: 'json' },
      entry: schemas.landing,
    });
    expect(at(landing, 'blocks[].title')?.label).toBe('Heading');
  });
});

describe('fieldTree: nullable fields', () => {
  it.each<[string, unknown, Partial<FieldNode>]>([
    [
      'an anyOf of a string and null',
      { anyOf: [{ type: 'string' }, { type: 'null' }] },
      { kind: 'string' },
    ],
    [
      'a oneOf with null first',
      { oneOf: [{ type: 'null' }, { type: 'number' }] },
      { kind: 'number' },
    ],
    [
      'a date with null in its type list',
      { type: ['string', 'null'], cms: 'date' },
      { kind: 'date' },
    ],
    [
      'an enum with null',
      { anyOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'null' }] },
      { kind: 'enum', options: ['a', 'b'] },
    ],
  ])('gives %s its kind, nullable', (_name, field, expected) => {
    expect(nodeOf(field)).toStrictEqual({
      path: 'x',
      label: 'X',
      hidden: false,
      nullable: true,
      ...expected,
    });
  });

  it('gives a nullable date the date-time flag of its format', () => {
    expect(
      nodeOf({
        anyOf: [
          { type: 'string', cms: 'date', format: 'date-time' },
          { type: 'null' },
        ],
      }),
    ).toStrictEqual({
      kind: 'date',
      dateTime: true,
      nullable: true,
      path: 'x',
      label: 'X',
      hidden: false,
    });
  });

  it('follows a $ref to a nullable schema in $defs, and the node keywords beside it win', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          $defs: { title: { type: 'string', ui: { label: 'Title' } } },
          properties: {
            x: { anyOf: [{ $ref: '#/$defs/title' }, { type: 'null' }] },
          },
        },
      },
    });
    expect(tree.fields.map(unkeyed)[0]).toStrictEqual({
      kind: 'string',
      nullable: true,
      path: 'x',
      label: 'Title',
      hidden: false,
    });
  });

  it('gives a union of two schemas that are not null, and a union of null twice, the json kind', () => {
    expect(
      nodeOf({ anyOf: [{ type: 'string' }, { type: 'number' }] }),
    ).toStrictEqual({ kind: 'json', path: 'x', label: 'X', hidden: false });
    expect(
      nodeOf({ anyOf: [{ type: 'null' }, { type: 'null' }] }),
    ).toStrictEqual({
      kind: 'json',
      path: 'x',
      label: 'X',
      hidden: false,
      textless: true,
    });
  });

  it('gives a field that is not nullable no nullable key at all', () => {
    expect(nodeOf({ type: 'string' })).toStrictEqual({
      kind: 'string',
      path: 'x',
      label: 'X',
      hidden: false,
    });
  });
});

describe('fieldTree: required fields, public images and date-time dates', () => {
  it('marks the fields the schema requires, and only those', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { title: { type: 'string' }, body: { type: 'string' } },
      required: ['title'],
    });
    expect(fields[0]).toStrictEqual({
      kind: 'string',
      path: 'title',
      label: 'Title',
      hidden: false,
      required: true,
    });
    expect(fields[1]).toStrictEqual({
      kind: 'string',
      path: 'body',
      label: 'Body',
      hidden: false,
    });
  });

  it('marks the fields of a nested group that the group requires', () => {
    const group = nodeOf({
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
    });
    expect(group).toStrictEqual({
      kind: 'group',
      path: 'x',
      label: 'X',
      hidden: false,
      fields: [
        {
          kind: 'string',
          path: 'x.a',
          label: 'A',
          hidden: false,
          required: true,
        },
      ],
    });
  });

  it('reads a required list that is not a list of names as no requirement', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { title: { type: 'string' } },
      required: 'title',
    });
    expect(fields[0]).toStrictEqual({
      kind: 'string',
      path: 'title',
      label: 'Title',
      hidden: false,
    });
  });

  it('gives a public-image string its flag, and a plain string none', () => {
    expect(
      nodeOf({ type: 'string', ui: { widget: 'public-image' } }),
    ).toStrictEqual({
      kind: 'string',
      publicImage: true,
      path: 'x',
      label: 'X',
      hidden: false,
    });
    expect(nodeOf({ type: 'string' })).not.toHaveProperty('publicImage');
  });

  it('gives a date-time date the dateTime flag, and a date-only one none', () => {
    expect(
      nodeOf({ type: 'string', cms: 'date', format: 'date-time' }),
    ).toStrictEqual({
      kind: 'date',
      dateTime: true,
      path: 'x',
      label: 'X',
      hidden: false,
    });
    expect(
      nodeOf({ type: 'string', cms: 'date', format: 'date' }),
    ).toStrictEqual({ kind: 'date', path: 'x', label: 'X', hidden: false });
  });
});

describe('fieldTree: values that do not fit their node', () => {
  it.each<[string, unknown, unknown]>([
    ['a string for a string', { type: 'string' }, 'a'],
    [
      'null for a nullable string',
      { anyOf: [{ type: 'string' }, { type: 'null' }] },
      null,
    ],
    ['a number for a number', { type: 'number' }, 3],
    ['a number not written yet', { type: 'number' }, ''],
    ['a boolean for a boolean', { type: 'boolean' }, false],
    ['an option for an enum', { type: 'string', enum: ['a', 'b'] }, 'b'],
    [
      'an array for a list',
      { type: 'array', items: { type: 'string' } },
      ['a'],
    ],
    ['an object for a group', { type: 'object', properties: {} }, {}],
    ['no value at all', { type: 'string' }, undefined],
  ])('keeps %s as its own kind', (_name, field, value) => {
    const node = fieldTree({
      document: { format: 'json' },
      entry: { schema: { type: 'object', properties: { x: field } } },
      value: { x: value },
    }).fields.map(unkeyed)[0];
    expect(node?.kind).toBe((nodeOf(field) as { kind: string }).kind);
    expect(node).not.toHaveProperty('note');
  });

  it.each<[string, unknown, unknown]>([
    ['a number for a string', { type: 'string' }, 3],
    ['null for a string that is not nullable', { type: 'string' }, null],
    ['a string for a number', { type: 'number' }, 'three'],
    ['a string for a boolean', { type: 'boolean' }, 'true'],
    ['an option that is not in the enum', { type: 'string', enum: ['a'] }, 'c'],
    ['a string for a list', { type: 'array', items: { type: 'string' } }, 'a'],
    ['a string for a group', { type: 'object', properties: {} }, 'a'],
  ])('gives json with a note for %s', (_name, field, value) => {
    const node = fieldTree({
      document: { format: 'json' },
      entry: { schema: { type: 'object', properties: { x: field } } },
      value: { x: value },
    }).fields.map(unkeyed)[0];
    expect(node).toStrictEqual({
      kind: 'json',
      path: 'x',
      label: 'X',
      hidden: false,
      note: 'value-mismatch',
    });
  });

  it('keeps the label, the hidden flag and the required flag of a mismatched field', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            x: { type: 'string', ui: { label: 'Name', hidden: true } },
          },
          required: ['x'],
        },
      },
      value: { x: 3 },
    });
    expect(tree.fields.map(unkeyed)[0]).toStrictEqual({
      kind: 'json',
      path: 'x',
      label: 'Name',
      hidden: true,
      required: true,
      note: 'value-mismatch',
    });
  });

  it('checks the fields of a group against the value under each key, and not the items of a list', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            g: {
              type: 'object',
              properties: { a: { type: 'string' } },
            },
            l: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      value: { g: { a: 3 }, l: ['a', 3] },
    });
    expect(at(tree, 'g.a')).toStrictEqual({
      kind: 'json',
      path: 'g.a',
      label: 'A',
      hidden: false,
      note: 'value-mismatch',
    });
    expect(at(tree, 'l')?.kind).toBe('list');
    expect(at(tree, 'l[]')?.kind).toBe('string');
  });

  it('gives the whole document json, without a note, when its value is not an object', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: { type: 'object', properties: { x: { type: 'string' } } },
      },
      value: 'not an object',
    });
    expect(tree.fields).toStrictEqual([
      { kind: 'json', path: '', label: 'Document', hidden: false },
    ]);
  });
});

describe('fieldTree: the raw key of each field', () => {
  it('names each field by its own key, dots and brackets included, and a list item by no key', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            'a.b': { type: 'string' },
            'c[0]': {
              type: 'object',
              properties: { 'd.e': { type: 'string' } },
            },
            l: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    });
    expect(tree.fields.map((node) => node.key)).toStrictEqual([
      'a.b',
      'c[0]',
      'l',
    ]);
    const [, group, list] = tree.fields;
    expect(
      group?.kind === 'group' ? group.fields.map((node) => node.key) : [],
    ).toStrictEqual(['d.e']);
    expect(
      list?.kind === 'list' ? list.item.key : 'a list item',
    ).toBeUndefined();
  });

  it('keeps the key of a field whose value does not fit its node', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { 'a.b': { type: 'string' } },
        },
      },
      value: { 'a.b': 3 },
    });
    expect(tree.fields[0]).toMatchObject({
      kind: 'json',
      key: 'a.b',
      note: 'value-mismatch',
    });
  });
});

describe('fieldTree: a hint on a nullable wrapper', () => {
  it('keeps the widget of the inner schema when the wrapper holds other hints', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            image: {
              anyOf: [
                { type: 'string', ui: { widget: 'public-image' } },
                { type: 'null' },
              ],
              ui: { label: 'Picture' },
            },
          },
        },
      },
    });
    expect(tree.fields[0]).toMatchObject({
      kind: 'string',
      label: 'Picture',
      nullable: true,
      publicImage: true,
    });
  });

  it('gives a nullable public image, when the hint sits on the wrapper as applyUiHints puts it', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            image: {
              anyOf: [{ type: 'string' }, { type: 'null' }],
              ui: { widget: 'public-image' },
            },
          },
        },
      },
    });
    expect(tree.fields[0]).toMatchObject({
      kind: 'string',
      nullable: true,
      publicImage: true,
    });
  });
});

describe('fieldTree: the ui of a $ref merges with the target in $defs', () => {
  it("keeps the target's widget when the referencing node sets only a label", () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            image: { $ref: '#/$defs/img', ui: { label: 'Picture' } },
          },
          $defs: {
            img: { type: 'string', ui: { widget: 'public-image' } },
          },
        },
      },
    });
    expect(tree.fields[0]).toMatchObject({
      kind: 'string',
      label: 'Picture',
      publicImage: true,
    });
  });

  it("lets the referencing node's own widget override the target's", () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            image: {
              $ref: '#/$defs/img',
              ui: { widget: 'public-image' },
            },
          },
          $defs: {
            img: { type: 'string', ui: { widget: 'textarea' } },
          },
        },
      },
    });
    expect(tree.fields[0]).toMatchObject({
      kind: 'string',
      publicImage: true,
    });
  });
});

describe('the limits of a number', () => {
  it('carries the limits that leave their own value out', () => {
    const [field] = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            weight: {
              type: 'number',
              exclusiveMinimum: 0,
              exclusiveMaximum: 10,
            },
          },
        },
      },
    }).fields;
    expect(field).toMatchObject({
      exclusiveMinimum: 0,
      exclusiveMaximum: 10,
    });
  });
});

describe('fieldTree: the label of the body', () => {
  const labelOf = (schema: unknown, bodyLabel?: string) =>
    fieldTree({
      document: { format: 'md' },
      entry: { schema },
      ...(bodyLabel === undefined ? {} : { bodyLabel }),
    }).body?.label;

  it('is Body when neither the site nor the caller names it', () => {
    expect(labelOf(titleSchema())).toBe('Body');
  });

  it("is the caller's label when the site gives none", () => {
    expect(labelOf(titleSchema(), 'Contenido')).toBe('Contenido');
    expect(
      labelOf({ ...(titleSchema() as Obj), cmsBodyLabel: 7 }, 'Contenido'),
    ).toBe('Contenido');
    expect(labelOf(undefined, 'Contenido')).toBe('Contenido');
  });

  it("is the site's label when it gives one", () => {
    const schema = { ...(titleSchema() as Obj), cmsBodyLabel: 'Article' };
    expect(labelOf(schema, 'Contenido')).toBe('Article');
    expect(labelOf(schema)).toBe('Article');
  });
});

describe('fieldTree: an item the schema labels itself', () => {
  const itemOf = (items: unknown, $defs: Obj = {}) => {
    const list = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { x: { type: 'array', title: 'Variants', items } },
          $defs,
        },
      },
    }).fields[0];
    if (list?.kind !== 'list') throw new Error('x is no list');
    return list.item;
  };

  it.each([
    ['a title', { type: 'object', title: 'Variant' }, {}],
    ['a ui label', { type: 'object', ui: { label: 'Variant' } }, {}],
    [
      'a title behind a $ref',
      { $ref: '#/$defs/v' },
      { v: { type: 'object', title: 'Variant' } },
    ],
    [
      'a title inside a nullable',
      { anyOf: [{ type: 'object', title: 'Variant' }, { type: 'null' }] },
      {},
    ],
  ])('is named with %s', (_name, items, $defs) => {
    expect(itemOf(items, $defs as Obj)).toMatchObject({
      label: 'Variant',
      named: true,
    });
  });

  it.each([
    ['no title', { type: 'object' }],
    ['a blank title', { type: 'object', title: ' ' }],
    ['a $ref to nothing', { $ref: '#/$defs/gone' }],
    ['items that are no schema', 'nothing'],
  ])("has the list's label and is not named with %s", (_name, items) => {
    const list = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { x: { type: 'array', title: 'Variants', items } },
        },
      },
    }).fields[0];
    expect(JSON.stringify(list)).not.toContain('"named"');
  });
});
