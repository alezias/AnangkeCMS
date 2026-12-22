import { z } from 'astro/zod';
import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { customIdFixedCollections, shapeSchemas } from './json-schema.ts';

describe('shapeSchemas', () => {
  it('exports a JSON Schema per collection and keeps the loader', () => {
    const out = shapeSchemas({
      pages: {
        loader: { kind: 'glob', pattern: '**/*.md', base: 'src/content/pages' },
        schema: z.object({ title: z.string() }),
      },
    });
    expect(out.pages!.loader).toEqual({
      kind: 'glob',
      pattern: '**/*.md',
      base: 'src/content/pages',
    });
    expect(out.pages!.schema).toMatchObject({
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    });
  });

  it('marks a read-only collection, and no other', () => {
    const none = { loader: undefined, schema: undefined };
    const out = shapeSchemas({ fixtures: none, posts: none }, ['fixtures']);
    expect(out).toStrictEqual({ fixtures: { readOnly: true }, posts: {} });
  });

  it('marks a fixed collection, and no other', () => {
    const none = { loader: undefined, schema: undefined };
    const out = shapeSchemas({ pages: none, posts: none }, undefined, [
      'pages',
    ]);
    expect(out).toStrictEqual({ pages: { fixed: true }, posts: {} });
  });

  it('marks a collection that is both read-only and fixed as read-only only', () => {
    const none = { loader: undefined, schema: undefined };
    const out = shapeSchemas({ pages: none }, ['pages'], ['pages']);
    expect(out).toStrictEqual({ pages: { readOnly: true } });
  });

  it('exports what an author writes: defaults are not required, transforms are ignored', () => {
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.object({
          n: z.string().default('x'),
          d: z.coerce.date(),
          t: z.string().transform((s) => s.length),
        }),
      },
    });
    const schema = out.c!.schema as {
      required?: string[];
      properties: Record<string, unknown>;
    };
    expect(schema.required).toEqual(['d', 't']);
    expect(schema.properties.t).toEqual({ type: 'string' });
  });

  it('keeps a collection without a schema, and reports a schema Zod cannot export', () => {
    const out = shapeSchemas({
      none: { loader: undefined, schema: undefined },
      bad: {
        loader: undefined,
        schema: { toString: () => 'x' } as unknown as z.ZodType,
      },
    });
    expect(out.none).toEqual({});
    expect(out.bad!.schema).toBeUndefined();
    expect(out.bad!.error).toEqual(expect.any(String));
  });

  it('reports a schema whose export throws a non-Error, as its text', () => {
    // A schema whose property reads throw a string: Zod's export throws it.
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw 'no zod';
        },
      },
    );
    const out = shapeSchemas({
      c: { loader: undefined, schema: hostile as unknown as z.ZodType },
    });
    expect(out.c!.schema).toBeUndefined();
    expect(out.c!.error).toBe('no zod');
  });
});

describe('shapeSchemas: dates and discriminated unions', () => {
  it('exports a z.date() as a string marked date, with no format', () => {
    const out = shapeSchemas({
      c: { loader: undefined, schema: z.object({ d: z.date() }) },
    });
    expect(out.c!.schema).toStrictEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { d: { type: 'string', cms: 'date' } },
      required: ['d'],
    });
  });

  it('exports a z.coerce.date() the same way', () => {
    const out = shapeSchemas({
      c: { loader: undefined, schema: z.object({ d: z.coerce.date() }) },
    });
    expect(out.c!.schema).toStrictEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { d: { type: 'string', cms: 'date' } },
      required: ['d'],
    });
  });

  it('marks a nullable date on its wrapper too, so the field still reads as a date', () => {
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.object({
          d: z.date().nullable(),
          e: z.coerce.date().nullable(),
          f: z.date().optional().nullable(),
        }),
      },
    });
    const props = (out.c!.schema as { properties: Record<string, unknown> })
      .properties;
    const nullableDate = {
      anyOf: [{ type: 'string', cms: 'date' }, { type: 'null' }],
      cms: 'date',
    };
    expect(props.d).toStrictEqual(nullableDate);
    expect(props.e).toStrictEqual(nullableDate);
    expect(props.f).toStrictEqual(nullableDate);
  });

  it('marks a discriminated union with its key, and each branch with its constant', () => {
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.object({
          blocks: z.array(
            z.discriminatedUnion('type', [
              z.object({ type: z.literal('a') }),
              z.object({ type: z.literal('b') }),
            ]),
          ),
        }),
      },
    });
    const union = (
      out.c!.schema as { properties: { blocks: { items: object } } }
    ).properties.blocks.items;
    expect(union).toMatchObject({ cmsDiscriminator: 'type' });
    expect(
      (union as { oneOf: Array<{ properties: object }> }).oneOf.map(
        (branch) => (branch.properties as { type: object }).type,
      ),
    ).toStrictEqual([
      { type: 'string', const: 'a' },
      { type: 'string', const: 'b' },
    ]);
  });

  it('gives a plain z.union no cmsDiscriminator, so cms stays a string', () => {
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.object({
          value: z.union([
            z.object({ kind: z.literal('a') }),
            z.object({ kind: z.literal('b') }),
          ]),
        }),
      },
    });
    const value = (out.c!.schema as { properties: { value: object } })
      .properties.value;
    expect(value).not.toHaveProperty('cmsDiscriminator');
    expect(Object.keys(value)).not.toContain('cmsDiscriminator');
    expect(value).not.toHaveProperty('cms');
  });

  it('marks a root discriminated union with its key, and the field tree reads its branch as the document', () => {
    const out = shapeSchemas({
      pages: {
        loader: undefined,
        schema: z.discriminatedUnion('template', [
          z.object({ template: z.literal('home'), title: z.string() }),
          z.object({ template: z.literal('about'), count: z.number() }),
        ]),
      },
    });
    const schema = out.pages!.schema as {
      cmsDiscriminator?: unknown;
      oneOf: Array<{ properties: Record<string, unknown> }>;
    };
    expect(schema.cmsDiscriminator).toBe('template');
    expect(
      schema.oneOf.map((branch) => branch.properties.template),
    ).toStrictEqual([
      { type: 'string', const: 'home' },
      { type: 'string', const: 'about' },
    ]);
    const tree = fieldTree({
      document: { format: 'json' },
      entry: out.pages,
      value: { template: 'about', count: 2 },
    });
    expect(tree.fields.map((node) => [node.path, node.hidden])).toStrictEqual([
      ['template', true],
      ['count', false],
    ]);
  });
});

describe('shapeSchemas: optional, nullable and default in nested fields and array items', () => {
  // Each case puts the field in a nested object and in the items of an array; both export the same object.
  const cases: Array<{ name: string; field: z.ZodType; exported: object }> = [
    {
      name: 'optional',
      field: z.string().optional(),
      exported: { type: 'object', properties: { note: { type: 'string' } } },
    },
    {
      name: 'nullable',
      field: z.string().nullable(),
      exported: {
        type: 'object',
        properties: { note: { type: ['string', 'null'] } },
        required: ['note'],
      },
    },
    {
      name: 'default',
      field: z.string().default('x'),
      exported: {
        type: 'object',
        properties: { note: { type: 'string', default: 'x' } },
      },
    },
  ];

  it.each(cases)(
    'keeps $name in a nested field and in an array item',
    ({ field, exported }) => {
      const out = shapeSchemas({
        c: {
          loader: undefined,
          schema: z.object({
            outer: z.object({ note: field }),
            list: z.array(z.object({ note: field })),
          }),
        },
      });
      const { properties } = out.c!.schema as {
        properties: { outer: object; list: { items: object } };
      };
      expect(properties.outer).toStrictEqual(exported);
      expect(properties.list.items).toStrictEqual(exported);
    },
  );
});

describe('shapeSchemas: the title and the description of a field', () => {
  /** The words of one field, as a site writes them with `.meta()`. */
  const words = (name: string) => ({
    title: `Title of ${name}`,
    description: `Help for ${name}`,
  });

  it('keeps both at every depth, and the form reads them: a field, a group, a list item, a nullable or optional field, a block of each type', () => {
    const hero = z
      .object({
        type: z.literal('hero'),
        buttonLabel: z.string().meta(words('hero button')),
      })
      .meta(words('hero block'));
    const cta = z
      .object({
        type: z.literal('cta'),
        buttonLabel: z.string().optional().meta(words('cta button')),
      })
      .meta(words('cta block'));
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.object({
          plain: z.string().meta(words('plain')),
          group: z
            .object({ inner: z.string().meta(words('inner')) })
            .meta(words('group')),
          tags: z.array(z.string().meta(words('tag'))).meta(words('tags')),
          blocks: z.array(z.discriminatedUnion('type', [hero, cta])),
          nullable: z.string().nullable().meta(words('nullable')),
          nullableInner: z.string().meta(words('nullable inner')).nullable(),
          optional: z.string().meta(words('optional')).optional(),
        }),
      },
    });
    const tree = fieldTree({
      document: { format: 'json' },
      entry: out.c,
    });
    const text = (node: { label: string; description?: string } | undefined) =>
      node === undefined ? undefined : [node.label, node.description];
    const [plain, group, tags, blocks, nullable, nullableInner, optional] =
      tree.fields;
    expect(text(plain)).toStrictEqual(['Title of plain', 'Help for plain']);
    expect(text(group)).toStrictEqual(['Title of group', 'Help for group']);
    expect(
      text(group?.kind === 'group' ? group.fields[0] : undefined),
    ).toStrictEqual(['Title of inner', 'Help for inner']);
    expect(text(tags)).toStrictEqual(['Title of tags', 'Help for tags']);
    expect(text(tags?.kind === 'list' ? tags.item : undefined)).toStrictEqual([
      'Title of tag',
      'Help for tag',
    ]);
    expect(text(nullable)).toStrictEqual([
      'Title of nullable',
      'Help for nullable',
    ]);
    expect(text(nullableInner)).toStrictEqual([
      'Title of nullable inner',
      'Help for nullable inner',
    ]);
    expect(text(optional)).toStrictEqual([
      'Title of optional',
      'Help for optional',
    ]);
    const item = blocks?.kind === 'list' ? blocks.item : undefined;
    if (item?.kind !== 'union') throw new Error('not a union');
    expect(
      item.branches.map((branch) => [
        branch.description,
        text(branch.fields.find((field) => field.key === 'buttonLabel')),
      ]),
    ).toStrictEqual([
      ['Help for hero block', ['Title of hero button', 'Help for hero button']],
      ['Help for cta block', ['Title of cta button', 'Help for cta button']],
    ]);
  });

  it('keeps the description of the branches of a root union', () => {
    const out = shapeSchemas({
      c: {
        loader: undefined,
        schema: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('a') }).meta(words('a')),
          z.object({ kind: z.literal('b') }).meta(words('b')),
        ]),
      },
    });
    const tree = fieldTree({
      document: { format: 'json' },
      entry: out.c,
      value: { kind: 'b' },
    });
    expect(tree.description).toBe('Help for b');
  });
});

describe('customIdFixedCollections', () => {
  const glob = (customId?: true) => ({
    loader: {
      kind: 'glob' as const,
      pattern: '**/*.json',
      ...(customId === undefined ? {} : { customId }),
    },
    schema: undefined,
  });
  const collections = {
    people: glob(true),
    pages: glob(),
    team: glob(true),
    notes: {
      loader: {
        kind: 'file' as const,
        pattern: 'notes.json',
        customId: true as const,
      },
      schema: undefined,
    },
    bare: { loader: undefined, schema: undefined },
  };

  it('lists the fixed collections with custom ids, once each, in the order of the collections', () => {
    expect(
      customIdFixedCollections(collections, ['team', 'people', 'team']),
    ).toEqual(['people', 'team']);
  });

  it.each([
    ['a glob without custom ids', 'pages'],
    ['a file() collection', 'notes'],
    ['a collection without a loader', 'bare'],
    ['a name the build lacks', 'nope'],
    ['a key named __proto__', '__proto__'],
    ['a key named constructor', 'constructor'],
  ])('skips %s', (_what, name) => {
    expect(customIdFixedCollections(collections, [name])).toEqual([]);
  });

  it('skips a collection that is already read-only', () => {
    expect(
      customIdFixedCollections(collections, ['people', 'team'], ['people']),
    ).toEqual(['team']);
  });

  it('is empty when no collection is fixed', () => {
    expect(customIdFixedCollections(collections)).toEqual([]);
  });
});
