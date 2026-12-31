import { describe, expect, it, vi } from 'vitest';
import type { UiHint } from '../types.ts';
import type { CollectionSchema } from './json-schema.ts';
import { applyBodyHints, applyUiHints, applyVisibility } from './ui-hints.ts';

/** The messages of the warnings a call gives: one per hint that names no field, which is then not applied. */
const warned = (
  collections: Readonly<Record<string, CollectionSchema>>,
  hints: Readonly<Record<string, UiHint>>,
): string[] => {
  const warn = vi.fn();
  applyUiHints(collections, hints, warn);
  return warn.mock.calls.map(([message]) => message as string);
};

/** The warning for a hint key that names no field. */
const unmatched = (key: string) =>
  `ui hint "${key}" matches no field, so it is not applied`;

/** A blog collection with a title and a description, built per test. */
const blogOf = (): Record<string, CollectionSchema> => ({
  blog: {
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
      },
    },
  },
});

/** A landing collection whose `blocks` are a union on `type`: a banner with a title, and a text block without one. */
const landingOf = (): Record<string, CollectionSchema> => ({
  landing: {
    schema: {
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
              {
                type: 'object',
                properties: {
                  type: { type: 'string', const: 'text' },
                  body: { type: 'string' },
                },
              },
            ],
            cmsDiscriminator: 'type',
          },
        },
      },
    },
  },
});

describe('applyUiHints', () => {
  it('copies each hint as ui onto the field it names', () => {
    const hints: Record<string, UiHint> = {
      'blog.title': { label: 'Title', widget: 'text' },
      'blog.description': { widget: 'textarea', hidden: false },
    };
    expect(applyUiHints(blogOf(), hints)).toStrictEqual({
      blog: {
        schema: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              ui: { label: 'Title', widget: 'text' },
            },
            description: {
              type: 'string',
              ui: { widget: 'textarea', hidden: false },
            },
          },
        },
      },
    });
  });

  it('copies a hint onto the items of an array with [], and onto a field inside them', () => {
    const schemas: Record<string, CollectionSchema> = {
      landing: {
        schema: {
          type: 'object',
          properties: {
            tags: {
              type: 'array',
              items: { type: 'string' },
            },
            links: {
              type: 'array',
              items: {
                type: 'object',
                properties: { url: { type: 'string' } },
              },
            },
          },
        },
      },
    };
    expect(
      applyUiHints(schemas, {
        'landing.tags[]': { widget: 'text' },
        'landing.links[].url': { label: 'Link' },
      }),
    ).toStrictEqual({
      landing: {
        schema: {
          type: 'object',
          properties: {
            tags: {
              type: 'array',
              items: { type: 'string', ui: { widget: 'text' } },
            },
            links: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  url: { type: 'string', ui: { label: 'Link' } },
                },
              },
            },
          },
        },
      },
    });
  });

  it('applies a path through a union to every branch that has the field, and no other', () => {
    expect(
      applyUiHints(landingOf(), {
        'landing.blocks[].title': { label: 'Heading' },
      }),
    ).toStrictEqual({
      landing: {
        schema: {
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
                      title: { type: 'string', ui: { label: 'Heading' } },
                    },
                  },
                  {
                    type: 'object',
                    properties: {
                      type: { type: 'string', const: 'text' },
                      body: { type: 'string' },
                    },
                  },
                ],
                cmsDiscriminator: 'type',
              },
            },
          },
        },
      },
    });
  });

  it('applies a hint on a root union field to the one branch that has the field', () => {
    const pages = {
      schema: {
        oneOf: [
          {
            type: 'object',
            properties: {
              template: { type: 'string', const: 'home' },
              title: { type: 'string' },
            },
          },
          {
            type: 'object',
            properties: {
              template: { type: 'string', const: 'about' },
              body: { type: 'string' },
            },
          },
        ],
        cmsDiscriminator: 'template',
      },
    };
    expect(
      applyUiHints({ pages }, { 'pages.title': { label: 'Heading' } }),
    ).toStrictEqual({
      pages: {
        schema: {
          oneOf: [
            {
              type: 'object',
              properties: {
                template: { type: 'string', const: 'home' },
                title: { type: 'string', ui: { label: 'Heading' } },
              },
            },
            {
              type: 'object',
              properties: {
                template: { type: 'string', const: 'about' },
                body: { type: 'string' },
              },
            },
          ],
          cmsDiscriminator: 'template',
        },
      },
    });
  });

  it('copies a hint onto a union itself when the path ends at it', () => {
    const out = applyUiHints(landingOf(), {
      'landing.blocks[]': { label: 'Block' },
    });
    const items = (
      out.landing!.schema as {
        properties: { blocks: { items: { ui?: unknown; oneOf: unknown[] } } };
      }
    ).properties.blocks.items;
    expect(items.ui).toStrictEqual({ label: 'Block' });
    expect(items.oneOf).toHaveLength(2);
  });

  it('leaves the collections it was given unchanged', () => {
    const before = blogOf();
    applyUiHints(before, { 'blog.title': { label: 'Title' } });
    expect(before).toStrictEqual(blogOf());
  });

  it('returns the collections as they were when there are no hints', () => {
    expect(applyUiHints(blogOf(), {})).toStrictEqual(blogOf());
  });

  it.each([
    ['a collection that does not exist', 'nope.title'],
    ['a field that does not exist', 'blog.missing'],
    ['a nested field that does not exist', 'blog.title.deeper'],
    ['a path with [] on a field that is not an array', 'blog.title[]'],
    ['a key with no path', 'blog'],
    ['a key with an empty collection', '.title'],
    ['a key with an empty path', 'blog.'],
    ['a path with an empty segment', 'blog..title'],
    ['a [] with no name before it', 'blog.[]'],
  ])(
    'warns with the key, and applies nothing, for a hint that names %s',
    (_name, key) => {
      expect(warned(blogOf(), { [key]: { label: 'x' } })).toStrictEqual([
        unmatched(key),
      ]);
      expect(
        applyUiHints(blogOf(), { [key]: { label: 'x' } }, () => {}),
      ).toStrictEqual(blogOf());
    },
  );

  it.each([
    ['constructor', 'blog.constructor'],
    ['__proto__', 'blog.__proto__'],
    ['toString', 'blog.toString'],
    ['hasOwnProperty', 'blog.hasOwnProperty'],
    ['a collection named constructor', 'constructor.title'],
    ['a collection named __proto__', '__proto__.title'],
  ])('does not match %s through the prototype', (_name, key) => {
    expect(warned(blogOf(), { [key]: { label: 'x' } })).toStrictEqual([
      unmatched(key),
    ]);
  });

  it('warns for a collection that has no schema (a loader alone)', () => {
    expect(
      warned(
        { blog: { loader: { kind: 'glob', pattern: '*.md' } } },
        { 'blog.title': { label: 'x' } },
      ),
    ).toStrictEqual([unmatched('blog.title')]);
  });

  it('names the export error, not "matches no field", when the collection schema did not export', () => {
    expect(() =>
      applyUiHints(
        { blog: { error: 'Zod cannot export it' } },
        { 'blog.title': { label: 'x' } },
      ),
    ).toThrow(
      new Error(
        'ui hint "blog.title" cannot be checked: the schema of "blog" did not export (Zod cannot export it)',
      ),
    );
  });

  it('does not follow a $ref to a field below it, so a path through one warns', () => {
    const schemas: Record<string, CollectionSchema> = {
      blog: {
        schema: {
          type: 'object',
          properties: { author: { $ref: '#/$defs/author' } },
          $defs: {
            author: {
              type: 'object',
              properties: { name: { type: 'string' } },
            },
          },
        },
      },
    };
    expect(
      warned(schemas, { 'blog.author.name': { label: 'x' } }),
    ).toStrictEqual([unmatched('blog.author.name')]);
  });

  it('copies a hint onto a $ref field itself', () => {
    const schemas: Record<string, CollectionSchema> = {
      blog: {
        schema: {
          type: 'object',
          properties: { author: { $ref: '#/$defs/author' } },
          $defs: { author: { type: 'object', properties: {} } },
        },
      },
    };
    expect(
      applyUiHints(schemas, { 'blog.author': { label: 'Writer' } }),
    ).toStrictEqual({
      blog: {
        schema: {
          type: 'object',
          properties: {
            author: { $ref: '#/$defs/author', ui: { label: 'Writer' } },
          },
          $defs: { author: { type: 'object', properties: {} } },
        },
      },
    });
  });

  it('applies a path through anyOf to every branch that has the field, as through oneOf', () => {
    const schemas: Record<string, CollectionSchema> = {
      blog: {
        schema: {
          type: 'object',
          properties: {
            author: {
              anyOf: [
                { type: 'object', properties: { name: { type: 'string' } } },
                { type: 'object', properties: { url: { type: 'string' } } },
              ],
            },
          },
        },
      },
    };
    expect(
      warned(schemas, { 'blog.author.name': { label: 'Name' } }),
    ).toStrictEqual([unmatched('blog.author.name')]);
  });

  it('leaves a union branch that is not an object as it is', () => {
    const schemas: Record<string, CollectionSchema> = {
      landing: {
        schema: {
          type: 'object',
          properties: {
            blocks: {
              type: 'array',
              items: {
                oneOf: [
                  true,
                  null,
                  { type: 'object', properties: { title: { type: 'string' } } },
                ],
                cmsDiscriminator: 'type',
              },
            },
          },
        },
      },
    };
    expect(
      applyUiHints(schemas, { 'landing.blocks[].title': { label: 'Heading' } }),
    ).toStrictEqual({
      landing: {
        schema: {
          type: 'object',
          properties: {
            blocks: {
              type: 'array',
              items: {
                oneOf: [
                  true,
                  null,
                  {
                    type: 'object',
                    properties: {
                      title: { type: 'string', ui: { label: 'Heading' } },
                    },
                  },
                ],
                cmsDiscriminator: 'type',
              },
            },
          },
        },
      },
    });
  });

  it('fails for a path through array items that have no such field', () => {
    const schemas: Record<string, CollectionSchema> = {
      landing: {
        schema: {
          type: 'object',
          properties: {
            tags: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    };
    expect(
      warned(schemas, { 'landing.tags[].label': { label: 'x' } }),
    ).toStrictEqual([unmatched('landing.tags[].label')]);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an array', ['string']],
  ])(
    'does not take a property whose schema is %s as a field',
    (_name, value) => {
      const schemas: Record<string, CollectionSchema> = {
        blog: { schema: { type: 'object', properties: { title: value } } },
      };
      expect(warned(schemas, { 'blog.title': { label: 'x' } })).toStrictEqual([
        unmatched('blog.title'),
      ]);
    },
  );

  it('does not take a tuple (an array of items) as the items of []', () => {
    const schemas: Record<string, CollectionSchema> = {
      landing: {
        schema: {
          type: 'object',
          properties: {
            tags: { type: 'array', items: [{ type: 'string' }] },
          },
        },
      },
    };
    expect(warned(schemas, { 'landing.tags[]': { label: 'x' } })).toStrictEqual(
      [unmatched('landing.tags[]')],
    );
  });

  it('does not match a key with an empty collection to a collection named ""', () => {
    const schemas: Record<string, CollectionSchema> = {
      '': {
        schema: { type: 'object', properties: { title: { type: 'string' } } },
      },
    };
    expect(warned(schemas, { '.title': { label: 'x' } })).toStrictEqual([
      unmatched('.title'),
    ]);
  });

  it('does not match an empty path to a property named ""', () => {
    const schemas: Record<string, CollectionSchema> = {
      blog: {
        schema: { type: 'object', properties: { '': { type: 'string' } } },
      },
    };
    expect(warned(schemas, { 'blog.': { label: 'x' } })).toStrictEqual([
      unmatched('blog.'),
    ]);
  });

  it('does not apply a hint inside a union without a cmsDiscriminator, and warns with its key', () => {
    const schemas: Record<string, CollectionSchema> = {
      landing: {
        schema: {
          type: 'object',
          properties: {
            blocks: {
              type: 'array',
              items: {
                oneOf: [
                  {
                    type: 'object',
                    properties: { title: { type: 'string' } },
                  },
                ],
              },
            },
          },
        },
      },
    };
    const hints = { 'landing.blocks[].title': { label: 'Heading' } };
    expect(warned(schemas, hints)).toStrictEqual([
      unmatched('landing.blocks[].title'),
    ]);
    expect(applyUiHints(schemas, hints, () => {})).toStrictEqual(schemas);
  });

  it('applies a hint through a nullable object: the field tree reads its one schema', () => {
    const schemas: Record<string, CollectionSchema> = {
      blog: {
        schema: {
          type: 'object',
          properties: {
            author: {
              anyOf: [
                {
                  type: 'object',
                  properties: { name: { type: 'string' } },
                },
                { type: 'null' },
              ],
            },
          },
        },
      },
    };
    expect(
      applyUiHints(schemas, { 'blog.author.name': { label: 'Writer' } }, () => {
        throw new Error('no warning expected');
      }),
    ).toMatchObject({
      blog: {
        schema: {
          properties: {
            author: {
              anyOf: [
                {
                  properties: { name: { ui: { label: 'Writer' } } },
                },
                { type: 'null' },
              ],
            },
          },
        },
      },
    });
  });
});

describe('applyBodyHints', () => {
  it('copies each hint onto its collection entry and leaves the others and the input as they are', () => {
    const collections = {
      ...blogOf(),
      pages: { loader: { kind: 'glob' as const, pattern: '*.md' } },
    };
    const warn = vi.fn();
    const result = applyBodyHints(collections, { pages: 'hidden' }, warn);
    expect(result).toStrictEqual({
      blog: blogOf().blog,
      pages: { loader: { kind: 'glob', pattern: '*.md' }, body: 'hidden' },
    });
    expect(collections.pages).not.toHaveProperty('body');
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps a hint of "shown" as it is', () => {
    expect(applyBodyHints(blogOf(), { blog: 'shown' }).blog?.body).toBe(
      'shown',
    );
  });

  it.each(['nope', '__proto__', 'constructor', 'toString'])(
    'warns with the name, and builds on, for "%s", which is no collection',
    (name) => {
      const warn = vi.fn();
      const hints = JSON.parse(JSON.stringify({ [name]: 'hidden' })) as Record<
        string,
        'hidden'
      >;
      const result = applyBodyHints(blogOf(), hints, warn);
      expect(warn.mock.calls).toStrictEqual([
        [`body hint "${name}" matches no collection, so it is not applied`],
      ]);
      expect(result).toStrictEqual(blogOf());
    },
  );
});

describe('applyVisibility', () => {
  const collections = (): Record<string, CollectionSchema> => ({
    posts: {
      schema: {
        type: 'object',
        properties: { live: { type: 'boolean' }, title: { type: 'string' } },
      },
    },
  });

  it.each(['always', 'none', { field: 'live', hiddenWhen: false }] as const)(
    'copies the entry %j onto its collection',
    (value) => {
      const warn = vi.fn();
      const before = collections();
      const result = applyVisibility(before, { posts: value }, warn);
      expect(result.posts).toStrictEqual({
        ...collections().posts,
        visibility: value,
      });
      expect(before).toStrictEqual(collections());
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['pages', 'none', 'matches no collection'],
    ['constructor', 'none', 'matches no collection'],
    ['posts', 'never', "is not 'always', 'none' or { field, hiddenWhen }"],
    [
      'posts',
      { field: 'title', hiddenWhen: true },
      'names "title", which is not a top-level boolean field',
    ],
    [
      'posts',
      { field: 'gone', hiddenWhen: true },
      'names "gone", which is not a top-level boolean field',
    ],
  ])('warns about %s: %j and applies nothing', (name, value, why) => {
    const warn = vi.fn();
    const result = applyVisibility(
      collections(),
      Object.fromEntries([[name, value as 'none']]),
      warn,
    );
    expect(result).toStrictEqual(collections());
    expect(warn.mock.calls).toStrictEqual([
      [`visibility "${name}" ${why}, so it is not applied`],
    ]);
  });
});

describe('applyUiHints: the label of the Markdown body', () => {
  const posts = (): Record<string, CollectionSchema> => ({
    posts: {
      schema: { type: 'object', properties: { title: { type: 'string' } } },
    },
  });

  it('puts the label of <collection>.body on the schema', () => {
    const warn = vi.fn();
    const applied = applyUiHints(
      posts(),
      { 'posts.body': { label: 'Article', widget: 'textarea' } },
      warn,
    );
    expect(applied.posts?.schema).toStrictEqual({
      type: 'object',
      properties: { title: { type: 'string' } },
      cmsBodyLabel: 'Article',
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('labels the field, not the body, when the schema has a field body', () => {
    const applied = applyUiHints(
      {
        posts: {
          schema: { type: 'object', properties: { body: { type: 'string' } } },
        },
      },
      { 'posts.body': { label: 'Article' } },
    );
    expect(applied.posts?.schema).toStrictEqual({
      type: 'object',
      properties: { body: { type: 'string', ui: { label: 'Article' } } },
    });
  });

  it.each([
    ['posts.body', { hidden: true }],
    ['posts.body.text', { label: 'Article' }],
    ['posts.body[]', { label: 'Article' }],
    ['posts.bodies', { label: 'Article' }],
  ] as const)('warns for %s with %o and applies nothing', (key, hint) => {
    const warn = vi.fn();
    expect(applyUiHints(posts(), { [key]: hint }, warn)).toStrictEqual(posts());
    expect(warn).toHaveBeenCalledWith(
      `ui hint "${key}" matches no field, so it is not applied`,
    );
  });
});
