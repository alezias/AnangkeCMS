import { describe, expect, it } from 'vitest';
import { type FieldNode, fieldTree, rootUnionOf } from './field-tree.ts';

/** The fields of an object schema in a json document. */
function fieldsOf(schema: unknown, value?: unknown): readonly FieldNode[] {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema },
    ...(value === undefined ? {} : { value }),
  }).fields;
}

/** The one field of an object schema with a single property `x`. */
function only(property: unknown, value?: unknown): FieldNode {
  const [node] = fieldsOf(
    { type: 'object', properties: { x: property } },
    value,
  );
  if (node === undefined) throw new Error('no field');
  return node;
}

describe('the label of a field', () => {
  it('is the ui label, before the schema title and the key', () => {
    const node = only({
      type: 'string',
      title: 'From the title',
      ui: { label: 'From the hint' },
    });
    expect(node.label).toBe('From the hint');
  });

  it('is the schema title when there is no ui label', () => {
    const node = only({ type: 'string', title: 'From the title' });
    expect(node.label).toBe('From the title');
  });

  it('is the key made readable when there is neither', () => {
    const [node] = fieldsOf({
      type: 'object',
      properties: { greetingTemplate: { type: 'string' } },
    });
    expect(node?.label).toBe('Greeting template');
  });

  it('is the key made readable when the title is blank or not text', () => {
    const labels = fieldsOf({
      type: 'object',
      properties: {
        blank: { type: 'string', title: '  ' },
        number: { type: 'string', title: 3 },
      },
    }).map((node) => node.label);
    expect(labels).toStrictEqual(['Blank', 'Number']);
  });

  it('is the key made readable when the node has a description and no title', () => {
    const [node] = fieldsOf({
      type: 'object',
      properties: {
        greetingTemplate: { type: 'string', description: 'Keep {store}.' },
      },
    });
    expect(node?.label).toBe('Greeting template');
    expect(node?.description).toBe('Keep {store}.');
  });

  it('is the ui label of a nullable field, set on the wrapper or on the inner schema, before a title', () => {
    const labels = fieldsOf({
      type: 'object',
      properties: {
        wrapper: {
          anyOf: [{ type: 'string', title: 'Inner title' }, { type: 'null' }],
          ui: { label: 'Hint' },
        },
        inner: {
          anyOf: [
            {
              type: 'string',
              title: 'Inner title',
              ui: { label: 'Inner hint' },
            },
            { type: 'null' },
          ],
        },
      },
    }).map((node) => node.label);
    expect(labels).toStrictEqual(['Hint', 'Inner hint']);
  });

  it('is the title of a nullable field, on the wrapper (a type list) or on the non-null schema', () => {
    const labels = fieldsOf({
      type: 'object',
      properties: {
        list: { type: ['string', 'null'], title: 'On the type list' },
        inner: {
          anyOf: [{ type: 'string', title: 'On the inner' }, { type: 'null' }],
        },
        both: {
          title: 'Wrapper wins',
          anyOf: [{ type: 'string', title: 'Inner' }, { type: 'null' }],
        },
      },
    }).map((node) => node.label);
    expect(labels).toStrictEqual([
      'On the type list',
      'On the inner',
      'Wrapper wins',
    ]);
  });

  it('is the title of the definition a $ref names, unless the node has its own', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          $defs: { link: { type: 'string', title: 'A link' } },
          properties: {
            plain: { $ref: '#/$defs/link' },
            own: { $ref: '#/$defs/link', title: 'Its own' },
          },
        },
      },
    });
    expect(tree.fields.map((node) => node.label)).toStrictEqual([
      'A link',
      'Its own',
    ]);
  });

  it('is the title written beside a $ref at the use site, not the title of the shared definition, also for a nullable use', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          $defs: {
            link: {
              type: 'string',
              title: 'Shared title',
              description: 'Shared help',
            },
          },
          properties: {
            plain: { $ref: '#/$defs/link' },
            use: {
              $ref: '#/$defs/link',
              title: 'Use title',
              description: 'Use help',
            },
            nullableUse: {
              anyOf: [
                {
                  $ref: '#/$defs/link',
                  title: 'Nullable use title',
                  description: 'Nullable use help',
                },
                { type: 'null' },
              ],
            },
          },
        },
      },
    });
    expect(
      tree.fields.map((node) => [node.label, node.description]),
    ).toStrictEqual([
      ['Shared title', 'Shared help'],
      ['Use title', 'Use help'],
      ['Nullable use title', 'Nullable use help'],
    ]);
  });

  it('is the title of a list item, else the label of its list', () => {
    const [titled, plain] = fieldsOf({
      type: 'object',
      properties: {
        titled: {
          type: 'array',
          title: 'Rows',
          items: { type: 'string', title: 'Row' },
        },
        plain: { type: 'array', title: 'Tags', items: { type: 'string' } },
      },
    });
    expect(titled?.kind === 'list' && titled.label).toBe('Rows');
    expect(titled?.kind === 'list' && titled.item.label).toBe('Row');
    expect(plain?.kind === 'list' && plain.item.label).toBe('Tags');
  });

  it('keeps the title keyword apart from a property named title', () => {
    const nodes = fieldsOf({
      type: 'object',
      title: 'Page',
      properties: {
        title: { type: 'string' },
        heading: { type: 'string', title: 'title' },
      },
    });
    expect(
      nodes.map((node) => [node.key, node.label, node.path]),
    ).toStrictEqual([
      ['title', 'Title', 'title'],
      ['heading', 'title', 'heading'],
    ]);
  });
});

describe('the readable form of a key', () => {
  it.each([
    ['meta_title', 'Meta title'],
    ['meta-title', 'Meta title'],
    ['title', 'Title'],
    ['Meta_Title', 'Meta Title'],
    ['__id', 'Id'],
    ['greetingTemplate', 'Greeting template'],
    ['GreetingTemplate', 'Greeting template'],
    ['pageURL', 'Page URL'],
    ['URLPath', 'URL path'],
    ['pageURLPath', 'Page URL path'],
    ['XMLHttpRequest', 'XML http request'],
    ['item2Name', 'Item2 name'],
    ['item_2_name', 'Item 2 name'],
    ['item2', 'Item2'],
    ['h1', 'H1'],
    ['sha256', 'Sha256'],
    ['2fa', '2fa'],
    ['S3Bucket', 'S3 bucket'],
    ['h1Title', 'H1 title'],
    ['buttonLabel', 'Button label'],
    ['aStore', 'A store'],
    ['meta_titleCase', 'Meta title case'],
    ['a', 'A'],
    ['ID', 'ID'],
    ['id', 'Id'],
    ['título', 'Título'],
    ['añoNuevo', 'Año nuevo'],
    ['', ''],
  ])('reads %s as "%s"', (key, label) => {
    const [node] = fieldsOf({ type: 'object', properties: { [key]: {} } });
    expect(node?.label).toBe(label);
  });

  it('reads the keys of an inferred document the same way', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: undefined,
      value: { greetingTemplate: 'Hi', page_URL: 'x' },
    });
    expect(tree.fields.map((node) => node.label)).toStrictEqual([
      'Greeting template',
      'Page URL',
    ]);
  });
});

describe('the description of a field', () => {
  it('is the schema description, and absent when there is none', () => {
    const [described, bare] = fieldsOf({
      type: 'object',
      properties: {
        described: { type: 'string', description: 'Keep {qty} as it is.' },
        bare: { type: 'string' },
      },
    });
    expect(described?.description).toBe('Keep {qty} as it is.');
    expect(bare).toBeDefined();
    expect(bare !== undefined && 'description' in bare).toBe(false);
  });

  it('is absent when it is blank or not text', () => {
    const nodes = fieldsOf({
      type: 'object',
      properties: {
        blank: { type: 'string', description: ' \n ' },
        number: { type: 'string', description: 4 },
      },
    });
    expect(nodes.map((node) => 'description' in node)).toStrictEqual([
      false,
      false,
    ]);
  });

  it('is kept whole, with its line breaks', () => {
    const node = only({ type: 'string', description: 'One.\n\nTwo {a}.' });
    expect(node.description).toBe('One.\n\nTwo {a}.');
  });

  it('is read at every kind of node: a group, a list, a list item, a nullable field, a $ref', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          $defs: {
            link: { type: 'string', description: 'From the definition' },
          },
          properties: {
            group: {
              type: 'object',
              description: 'Group note',
              properties: { inner: { type: 'string', description: 'Inner' } },
            },
            list: {
              type: 'array',
              description: 'List note',
              items: { type: 'string', description: 'Item note' },
            },
            maybe: {
              anyOf: [
                { type: 'string', description: 'On the inner' },
                { type: 'null' },
              ],
            },
            typed: { type: ['string', 'null'], description: 'On the wrapper' },
            ref: { $ref: '#/$defs/link' },
            refOwn: { $ref: '#/$defs/link', description: 'Its own' },
          },
        },
      },
    });
    const [group, list, maybe, typed, ref, refOwn] = tree.fields;
    expect(group?.description).toBe('Group note');
    expect(group?.kind === 'group' && group.fields[0]?.description).toBe(
      'Inner',
    );
    expect(list?.description).toBe('List note');
    expect(list?.kind === 'list' && list.item.description).toBe('Item note');
    expect(maybe?.description).toBe('On the inner');
    expect(typed?.description).toBe('On the wrapper');
    expect(ref?.description).toBe('From the definition');
    expect(refOwn?.description).toBe('Its own');
  });

  it('prefers a nullable wrapper description to the inner one', () => {
    const node = only({
      description: 'Wrapper',
      anyOf: [{ type: 'string', description: 'Inner' }, { type: 'null' }],
    });
    expect(node.description).toBe('Wrapper');
  });

  it('stays on a field whose value does not fit it, which is then json', () => {
    const node = only(
      { type: 'number', description: 'How many', title: 'Count' },
      { x: 'text' },
    );
    expect(node.kind).toBe('json');
    expect(node.description).toBe('How many');
    expect(node.label).toBe('Count');
  });

  it('is not set on a json fallback that has no schema node', () => {
    const [node] = fieldsOf({ type: 'object', properties: { x: null } });
    expect(node !== undefined && 'description' in node).toBe(false);
  });
});

/** An object schema of one block type: the discriminator and two fields that other types name too. */
function branchOf(
  type: string,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  return {
    type: 'object',
    properties: { type: { type: 'string', const: type }, ...extra },
    required: ['type'],
  };
}

describe('the text of the fields of a union branch', () => {
  const hero = {
    ...branchOf('hero', {
      buttonLabel: {
        type: 'string',
        title: 'Hero button',
        description: 'The text on the banner button.',
      },
      text: { type: 'string', description: 'Banner text' },
    }),
    description: 'A large banner.',
  };
  const cta = {
    ...branchOf('cta', {
      buttonLabel: {
        type: 'string',
        title: 'Closing button',
        description: 'The text on the last button.',
      },
      text: { type: 'string' },
    }),
    description: 'A closing call to action.',
  };
  const union = { oneOf: [hero, cta], cmsDiscriminator: 'type' };

  it('gives each branch its own title, description and fields when two branches name a field alike', () => {
    const [node] = fieldsOf({ type: 'object', properties: { x: union } });
    if (node?.kind !== 'union') throw new Error('not a union');
    const [first, second] = node.branches;
    expect(first?.description).toBe('A large banner.');
    expect(second?.description).toBe('A closing call to action.');
    const named = (fields: readonly FieldNode[] | undefined, key: string) =>
      fields?.find((field) => field.key === key);
    expect(named(first?.fields, 'buttonLabel')).toMatchObject({
      path: 'x.buttonLabel',
      label: 'Hero button',
      description: 'The text on the banner button.',
    });
    expect(named(second?.fields, 'buttonLabel')).toMatchObject({
      path: 'x.buttonLabel',
      label: 'Closing button',
      description: 'The text on the last button.',
    });
    // A field the other branch describes is not described here, and keeps its readable key.
    expect(named(first?.fields, 'text')).toMatchObject({
      label: 'Text',
      description: 'Banner text',
    });
    const plain = named(second?.fields, 'text');
    expect(plain?.label).toBe('Text');
    expect(plain !== undefined && 'description' in plain).toBe(false);
  });

  it('leaves a branch with no description, or a blank one, without the key', () => {
    const [node] = fieldsOf({
      type: 'object',
      properties: {
        x: {
          oneOf: [
            branchOf('a', {}),
            { ...branchOf('b', {}), description: '  ' },
          ],
          cmsDiscriminator: 'type',
        },
      },
    });
    if (node?.kind !== 'union') throw new Error('not a union');
    expect(
      node.branches.map((branch) => 'description' in branch),
    ).toStrictEqual([false, false]);
  });

  it('gives the item of a list of blocks its own branch texts, and the union its own description', () => {
    const [list] = fieldsOf({
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: { ...union, description: 'A block of the page.' },
        },
      },
    });
    const item = list?.kind === 'list' ? list.item : undefined;
    if (item?.kind !== 'union') throw new Error('not a union');
    expect(item.description).toBe('A block of the page.');
    expect(item.branches.map((branch) => branch.description)).toStrictEqual([
      'A large banner.',
      'A closing call to action.',
    ]);
  });

  it('shows the description of the branch a root union names, and none when no branch is named', () => {
    const entry = { schema: union };
    const hero$ = fieldTree({
      document: { format: 'json' },
      entry,
      value: { type: 'hero' },
    });
    const cta$ = fieldTree({
      document: { format: 'json' },
      entry,
      value: { type: 'cta' },
    });
    const none = fieldTree({
      document: { format: 'json' },
      entry,
      value: { type: 'other' },
    });
    expect(hero$.description).toBe('A large banner.');
    expect(cta$.description).toBe('A closing call to action.');
    expect('description' in none).toBe(false);
    expect(
      hero$.fields.find((field) => field.key === 'buttonLabel')?.label,
    ).toBe('Hero button');
    expect(
      cta$.fields.find((field) => field.key === 'buttonLabel')?.label,
    ).toBe('Closing button');
    expect(rootUnionOf(entry)?.branches[1]?.description).toBe(
      'A closing call to action.',
    );
  });

  it('has no description for a root that is not a union, whatever its own schema says', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          description: 'The whole page',
          properties: { a: { type: 'string' } },
        },
      },
    });
    expect('description' in tree).toBe(false);
  });
});
