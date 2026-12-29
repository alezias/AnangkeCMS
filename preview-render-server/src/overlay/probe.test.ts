import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { probeToken } from 'preview-protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  createProbe,
  isProbeMetadata,
  PROBE_OWN_TOKEN_CAP,
  PROBE_TOKEN_CAP,
  placeOf,
  probeResult,
  replaceData,
  replaceEntry,
} from './probe.ts';

/** A schema.json entry for a document with one field of every kind. */
const entry = {
  schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      note: { type: 'string', ui: { widget: 'textarea' } },
      link: { type: 'string' },
      imageUrl: { type: 'string', ui: { widget: 'public-image' } },
      md: { type: 'string', ui: { widget: 'markdown' } },
      cover: { type: 'string', cms: 'image' },
      price: { type: 'number' },
      ratio: { type: 'number' },
      draft: { type: 'boolean' },
      kind: { type: 'string', enum: ['a', 'b'] },
      author: { type: 'string', cms: 'reference', collection: 'authors' },
      since: { type: 'string', cms: 'date' },
      extra: { type: 'object' },
    },
  },
};

const IMAGE = {
  src: '/_image/cover.png',
  width: 100,
  height: 50,
  format: 'png',
};

const data = () => ({
  title: 'Hello',
  note: 'A note',
  link: '/contact',
  imageUrl: 'https://example.com/a.png',
  md: 'Some **markdown**',
  cover: IMAGE,
  price: 10,
  ratio: 3.14,
  draft: true,
  kind: 'a',
  author: { collection: 'authors', id: 'ana' },
  since: new Date('2025-01-01T00:00:00Z'),
  extra: { anything: 'here' },
});

const readEntry = (
  probe: ReturnType<typeof createProbe>,
  value: unknown,
  body: string | undefined,
) =>
  replaceEntry(probe, {
    data: value,
    body,
    entry,
    format: 'md',
    document: 'blog/a',
  });

describe('probeToken', () => {
  it.each([
    [1, 'xcms1x'],
    [10, 'xcmsax'],
    [35, 'xcmszx'],
    [36, 'xcms10x'],
  ])('encodes id %i as %s', (id, token) => {
    expect(probeToken(id)).toBe(token);
    expect(token).toMatch(/^xcms[0-9a-z]+x$/);
  });

  it('stays lowercase ASCII alphanumeric for every id up to the cap', () => {
    expect(probeToken(PROBE_TOKEN_CAP)).toBe(
      `xcms${PROBE_TOKEN_CAP.toString(36)}x`,
    );
    expect(probeToken(PROBE_TOKEN_CAP)).toMatch(/^xcms[0-9a-z]+x$/);
  });
});

describe('replaceEntry by kind', () => {
  it('replaces a string and a text with the token first, so truncation keeps it', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { title: 'Hello', note: 'A note' },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            note: { type: 'string', ui: { widget: 'textarea' } },
          },
        },
      },
      format: 'json',
      document: 'blog/a',
    });
    expect(result.data).toEqual({
      title: 'Hello xcms1x',
      note: 'A note xcms2x',
    });
  });

  it('appends the token as a fragment to a URL string, and suffixes a plain string', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { link: '/contact', url: 'https://example.com/x', label: 'Plain' },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            link: { type: 'string' },
            url: { type: 'string' },
            label: { type: 'string' },
          },
        },
      },
      format: 'json',
      document: 'blog/a',
    });
    expect(result.data).toEqual({
      link: '/contact#xcms1x',
      url: 'https://example.com/x#xcms2x',
      label: 'Plain xcms3x',
    });
  });

  it.each([
    ['a scheme', 'mailto:x@y.example'],
    ['a protocol-relative url', '//example.com/x'],
  ])('treats %s as a URL and appends the token', (_label, value) => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { field: value },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { field: { type: 'string' } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    expect((result.data as { field: string }).field).toBe(`${value}#xcms1x`);
  });

  const replaceString = (value: string) => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { field: value },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { field: { type: 'string' } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    return [
      (result.data as { field: string }).field,
      probeResult(probe).tokens.xcms1x?.kind,
    ];
  };

  it.each([
    'Mail: [address](mailto:x@y.example)',
    'Note: hello',
    '/start here',
    '[a](/x) and [b](/y)',
    '[a](/x) more',
  ])('takes %s for a text, not a link', (value) => {
    expect(replaceString(value)).toEqual([`${value} xcms1x`, 'string']);
  });

  it('puts the token of one Markdown link in its address', () => {
    expect(replaceString('[Our plans](/plans)')).toEqual([
      '[Our plans](/plans#xcms1x)',
      'link',
    ]);
  });

  it('inserts the token at the start of a markdown field, adding no element', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { md: 'Some **markdown**' },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { md: { type: 'string', ui: { widget: 'markdown' } } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    expect((result.data as { md: string }).md).toBe('xcms1x Some **markdown**');
  });

  it('tags an image metadata with the token on its src', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { cover: IMAGE },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { cover: { type: 'string', cms: 'image' } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    const cover = (result.data as { cover: unknown }).cover;
    expect(isProbeMetadata(cover)).toBe(true);
    expect((cover as { src: string }).src).toBe('/_image/cover.png#xcms1x');
  });

  it('tags an svg component on a copy that stays a component with its marks', () => {
    const factory = vi.fn((name: string) => `<svg data-for="${name}"/>`);
    const meta = {
      src: '/_astro/logo.svg',
      width: 4,
      height: 2,
      format: 'svg',
    };
    // As Astro makes one: the metadata and its own marks on the function, and a hidden toJSON that gives the metadata.
    const logo = Object.assign(
      (name: string) => factory(name),
      { isAstroComponentFactory: true, moduleId: 'logo' },
      meta,
    );
    Object.defineProperty(logo, 'toJSON', { value: () => meta });
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { cover: logo },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { cover: { type: 'string', cms: 'image' } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    const cover = (result.data as { cover: typeof logo }).cover;
    expect(cover).not.toBe(logo);
    expect(isProbeMetadata(cover)).toBe(true);
    expect(cover('header')).toBe('<svg data-for="header"/>');
    expect(Object.fromEntries(Object.entries(cover))).toStrictEqual({
      ...meta,
      src: '/_astro/logo.svg#xcms1x',
      isAstroComponentFactory: true,
      moduleId: 'logo',
    });
    expect(JSON.parse(JSON.stringify({ cover }))).toStrictEqual({
      cover: { ...meta, src: '/_astro/logo.svg#xcms1x' },
    });
    // As on the copy of an object, `src` can be written, and what is written is what is read.
    cover.src = '/_astro/other.svg';
    expect(JSON.parse(JSON.stringify(cover))).toStrictEqual({
      ...meta,
      src: '/_astro/other.svg',
    });
    // The imported value is the site's: it is not changed.
    expect(logo.src).toBe('/_astro/logo.svg');
    expect(meta.src).toBe('/_astro/logo.svg');
    expect(isProbeMetadata(logo)).toBe(false);
    expect(probe.entries.get('xcms1x')).toStrictEqual({
      document: 'a/b',
      path: ['cover'],
      kind: 'image',
    });
  });

  it('gives a component with no toJSON none', () => {
    const logo = Object.assign(() => '', { src: '/logo.svg' });
    const result = replaceEntry(createProbe(), {
      data: { cover: logo },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: { cover: { type: 'string', cms: 'image' } },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    expect('toJSON' in (result.data as { cover: object }).cover).toBe(false);
  });

  it('leaves an empty string field unmapped', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { title: '', note: 'Kept' },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            note: { type: 'string' },
          },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    expect(result.data).toEqual({ title: '', note: 'Kept xcms1x' });
    expect(probeResult(probe).tokens).toEqual({
      xcms1x: { document: 'a/b', path: ['note'], kind: 'string' },
    });
  });

  it('leaves integer and fractional numbers unmapped', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { price: 10, ratio: 3.14 },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            price: { type: 'number' },
            ratio: { type: 'number' },
          },
        },
      },
      format: 'json',
      document: 'a/b',
    });
    expect(result.data).toEqual({ price: 10, ratio: 3.14 });
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: false });
  });

  it('leaves an integer field of a list item unmapped and keeps the rendered order', () => {
    const probe = createProbe();
    const entrySchema = {
      schema: {
        type: 'object',
        properties: {
          cards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                rank: { type: 'number' },
              },
            },
          },
        },
      },
    };
    const live = {
      cards: [
        { title: 'Charlie', rank: 2 },
        { title: 'Alpha', rank: 3 },
        { title: 'Bravo', rank: 1 },
      ],
    };
    const result = replaceEntry(probe, {
      data: live,
      body: undefined,
      entry: entrySchema,
      format: 'json',
      document: 'a/b',
    });
    expect(result.data).toEqual({
      cards: [
        { title: 'Charlie xcms1x', rank: 2 },
        { title: 'Alpha xcms2x', rank: 3 },
        { title: 'Bravo xcms3x', rank: 1 },
      ],
    });
    expect(
      Object.values(probeResult(probe).tokens).some(
        (item) => item.path[2] === 'rank',
      ),
    ).toBe(false);
    const render = (data: typeof live) =>
      [...data.cards]
        .sort((a, b) => a.rank - b.rank)
        .map(
          (card) =>
            `<article><h2>${card.title}</h2><span>${card.rank}</span></article>`,
        )
        .join('');
    const tags = (html: string) =>
      [...html.matchAll(/<\/?([a-z0-9]+)/g)].map((match) => match[0]);
    expect(tags(render(result.data as typeof live))).toEqual(
      tags(render(live)),
    );
  });

  it('leaves boolean, enum, reference, date, json and non-integer numbers unchanged', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: data(),
      body: undefined,
      entry,
      format: 'json',
      document: 'blog/a',
    });
    const out = result.data as Record<string, unknown>;
    expect(out.draft).toBe(true);
    expect(out.kind).toBe('a');
    expect(out.author).toEqual({ collection: 'authors', id: 'ana' });
    expect(out.ratio).toBe(3.14);
    expect(out.extra).toEqual({ anything: 'here' });
    // The mappable fields of the same document did get tokens.
    expect(out.title).toBe('Hello xcms1x');
  });

  it('recurses into lists and groups, leaves "Other fields" and records paths', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: {
        name: 'Page',
        blocks: [
          { title: 'A', count: 1, extra: 'keep' },
          { title: 'B', count: 2 },
        ],
      },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            blocks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  count: { type: 'number' },
                },
              },
            },
          },
        },
      },
      format: 'json',
      document: 'landing/home',
    });
    expect(result.data).toEqual({
      name: 'Page xcms1x',
      blocks: [
        { title: 'A xcms2x', count: 1, extra: 'keep' },
        { title: 'B xcms3x', count: 2 },
      ],
    });
    expect(probeResult(probe).tokens).toMatchObject({
      xcms1x: { document: 'landing/home', path: ['name'] },
      xcms2x: { document: 'landing/home', path: ['blocks', 0, 'title'] },
      xcms3x: { document: 'landing/home', path: ['blocks', 1, 'title'] },
    });
    expect(probeResult(probe).tokens.xcms4x).toBeUndefined();
  });

  it('inserts the body token into the first paragraph, and leaves a document without a body alone', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: { title: 'Hello' },
      body: 'First paragraph.\n\nSecond.',
      entry: {
        schema: {
          type: 'object',
          properties: { title: { type: 'string' } },
        },
      },
      format: 'md',
      document: 'blog/a',
    });
    expect(result.data).toEqual({ title: 'Hello xcms1x' });
    expect(result.body).toBe('xcms2x First paragraph.\n\nSecond. xcms3x');
    expect(probeResult(probe).tokens.xcms2x).toEqual({
      document: 'blog/a',
      path: ['body'],
      kind: 'markdown',
    });
    expect(
      replaceEntry(probe, {
        data: { title: 'Hello' },
        body: undefined,
        entry,
        format: 'json',
        document: 'blog/a',
      }).body,
    ).toBeUndefined();
  });

  it.each(['md', 'mdx'] as const)(
    'keeps a %s frontmatter field named body apart from the Markdown body',
    (format) => {
      const probe = createProbe();
      const result = replaceEntry(probe, {
        data: { title: 'Post', body: 'Frontmatter body' },
        body: 'Rendered paragraph.',
        entry: {
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              body: { type: 'string' },
            },
          },
        },
        format,
        document: 'posts/a',
      });
      expect(result.data).toEqual({
        title: 'Post xcms1x',
        body: 'Frontmatter body xcms2x',
      });
      expect(result.body).toBe('xcms3x Rendered paragraph. xcms4x');
      expect(probeResult(probe).tokens).toMatchObject({
        xcms1x: {
          document: 'posts/a',
          path: ['data', 'title'],
          kind: 'string',
          frontmatter: true,
        },
        xcms2x: {
          document: 'posts/a',
          path: ['data', 'body'],
          kind: 'string',
          frontmatter: true,
        },
        xcms3x: { document: 'posts/a', path: ['body'], kind: 'markdown' },
      });
    },
  );

  it('keeps the path body for a body key of a JSON document', () => {
    const probe = createProbe();
    replaceEntry(probe, {
      data: { title: 'Page', body: 'JSON body' },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            body: { type: 'string' },
          },
        },
      },
      format: 'json',
      document: 'pages/a',
    });
    expect(probeResult(probe).tokens).toMatchObject({
      xcms1x: { document: 'pages/a', path: ['title'], kind: 'string' },
      xcms2x: { document: 'pages/a', path: ['body'], kind: 'string' },
    });
  });

  it('does not add an element to a Markdown body, and leaves an unmappable body unmarked', () => {
    const probedBody = (body: string) => {
      const probe = createProbe();
      const result = replaceEntry(probe, {
        data: {},
        body,
        entry: { schema: { type: 'object', properties: {} } },
        format: 'md',
        document: 'blog/a',
      });
      return { body: result.body ?? '', tokens: probeResult(probe).tokens };
    };
    expect(probedBody('Some text.').body).toBe('xcms1x Some text. xcms2x');
    // A JSX-only MDX body has no plain content line: no token, no mark.
    const jsx = probedBody('<Foo />\n<Bar>\n  <Baz />\n</Bar>');
    expect(jsx.body).toBe('<Foo />\n<Bar>\n  <Baz />\n</Bar>');
    expect(jsx.tokens).toEqual({});
    // A code-only Markdown body is a fence: it has no mappable line either.
    const code = probedBody('```js\nconst a = 1;\n```');
    expect(code.body).toBe('```js\nconst a = 1;\n```');
    expect(code.tokens).toEqual({});
    // A body that starts with a list says so, for the page to find the whole list.
    for (const list of ['- One\n\n- Two', '1. One', '* [ ] Task'])
      expect(probedBody(list).tokens.xcms1x, list).toHaveProperty('list', true);
    for (const other of ['# Title\n- One', '> - Quoted', '-5 degrees'])
      expect(probedBody(other).tokens.xcms1x, other).not.toHaveProperty('list');
  });

  it('records the kind of each token for validation on use', () => {
    const probe = createProbe();
    readEntry(probe, data(), 'Body.');
    const tokens = probeResult(probe).tokens;
    expect(tokens.xcms1x).toEqual({
      document: 'blog/a',
      path: ['data', 'title'],
      kind: 'string',
      frontmatter: true,
    });
    expect(tokens.xcms2x).toEqual({
      document: 'blog/a',
      path: ['data', 'note'],
      kind: 'string',
      frontmatter: true,
    });
    expect(tokens.xcms3x).toEqual({
      document: 'blog/a',
      path: ['data', 'link'],
      kind: 'link',
      frontmatter: true,
    });
    // A public-image string is an image: its src cannot be compared.
    expect(tokens.xcms4x).toEqual({
      document: 'blog/a',
      path: ['data', 'imageUrl'],
      kind: 'image',
      frontmatter: true,
    });
    expect(tokens.xcms5x).toEqual({
      document: 'blog/a',
      path: ['data', 'md'],
      kind: 'markdown',
      frontmatter: true,
    });
    expect(tokens.xcms6x).toEqual({
      document: 'blog/a',
      path: ['data', 'cover'],
      kind: 'image',
      frontmatter: true,
    });
    expect(tokens.xcms7x).toEqual({
      document: 'blog/a',
      path: ['body'],
      kind: 'markdown',
    });
    expect(
      Object.values(tokens).some((token) => token.path.includes('price')),
    ).toBe(false);
  });

  it('appends the token to a public-image URL string and keeps its image kind', () => {
    const probe = createProbe();
    const result = readEntry(
      probe,
      { imageUrl: 'https://example.com/a.png' },
      undefined,
    );
    expect((result.data as { imageUrl: string }).imageUrl).toBe(
      'https://example.com/a.png#xcms1x',
    );
    expect(probeResult(probe).tokens.xcms1x).toEqual({
      document: 'blog/a',
      path: ['data', 'imageUrl'],
      kind: 'image',
      frontmatter: true,
    });
  });

  it('replaces the fields of the matching union branch and keeps the discriminator', () => {
    const probe = createProbe();
    const unionSchema = {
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
                    type: { const: 'text' },
                    title: { type: 'string' },
                  },
                },
                {
                  type: 'object',
                  properties: {
                    type: { const: 'count' },
                    count: { type: 'number' },
                  },
                },
              ],
              cmsDiscriminator: 'type',
            },
          },
        },
      },
    };
    const result = replaceEntry(probe, {
      data: {
        blocks: [
          { type: 'text', title: 'A' },
          { type: 'count', count: 2 },
          { type: 'unknown', extra: 'keep' },
        ],
      },
      body: undefined,
      entry: unionSchema,
      format: 'json',
      document: 'page/a',
    });
    expect(result.data).toEqual({
      blocks: [
        { type: 'text', title: 'A xcms1x' },
        { type: 'count', count: 2 },
        { type: 'unknown', extra: 'keep' },
      ],
    });
    expect(probeResult(probe).tokens).toMatchObject({
      xcms1x: { path: ['blocks', 0, 'title'], kind: 'string' },
    });
    expect(probeResult(probe).tokens.xcms2x).toBeUndefined();
  });

  it('replaces the fields of the branch a root union names, as for a group root', () => {
    const probe = createProbe();
    const rootUnion = {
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
    const result = replaceEntry(probe, {
      data: { template: 'home', title: 'A' },
      body: undefined,
      entry: rootUnion,
      format: 'json',
      document: 'page/a',
    });
    expect(result.data).toStrictEqual({ template: 'home', title: 'A xcms1x' });
    expect(probeResult(probe).tokens).toStrictEqual({
      xcms1x: { path: ['title'], kind: 'string', document: 'page/a' },
    });
    // A value that names no branch is probed with no field at all.
    const unnamed = createProbe();
    expect(
      replaceEntry(unnamed, {
        data: { template: 'legacy', title: 'A' },
        body: undefined,
        entry: rootUnion,
        format: 'json',
        document: 'page/a',
      }).data,
    ).toStrictEqual({ template: 'legacy', title: 'A' });
    expect(probeResult(unnamed).tokens).toStrictEqual({});
  });

  it('leaves malformed values and fields of the wrong type unchanged', () => {
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: {
        title: 1,
        note: false,
        md: 2,
        cover: { width: 10 },
        price: 'ten',
        ratio: 1.5,
        list: 'not a list',
        group: [1, 2],
        union: 'not an object',
        secret: 'hidden',
      },
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            note: { type: 'string', ui: { widget: 'textarea' } },
            md: { type: 'string', ui: { widget: 'markdown' } },
            cover: { type: 'string', cms: 'image' },
            price: { type: 'number' },
            ratio: { type: 'number' },
            list: { type: 'array', items: { type: 'string' } },
            group: {
              type: 'object',
              properties: { title: { type: 'string' } },
            },
            union: {
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    type: { const: 'a' },
                    title: { type: 'string' },
                  },
                },
              ],
              cmsDiscriminator: 'type',
            },
            secret: { type: 'string', ui: { hidden: true } },
          },
        },
      },
      format: 'json',
      document: 'page/a',
    });
    expect(result.data).toEqual({
      title: 1,
      note: false,
      md: 2,
      cover: { width: 10 },
      price: 'ten',
      ratio: 1.5,
      list: 'not a list',
      group: [1, 2],
      union: 'not an object',
      secret: 'hidden',
    });
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: false });
    expect(
      replaceEntry(probe, {
        data: { cover: null },
        body: undefined,
        entry,
        format: 'json',
        document: 'page/a',
      }).data,
    ).toEqual({ cover: null });
  });

  it('leaves a non-object data value alone and records no tokens', () => {
    const probe = createProbe();
    expect(
      replaceEntry(probe, {
        data: ['raw', 1],
        body: undefined,
        entry,
        format: 'json',
        document: 'page/a',
      }),
    ).toEqual({ data: ['raw', 1], body: undefined });
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: false });
  });

  it('recognizes only tagged probe images', () => {
    expect(isProbeMetadata(null)).toBe(false);
    expect(isProbeMetadata('image')).toBe(false);
    expect(isProbeMetadata({ src: '/a.png' })).toBe(false);
  });
});

/** `body` as the probe renders it, and the tokens in it. */
const probedMarkdownBody = (body: string) => {
  const probe = createProbe();
  const result = replaceEntry(probe, {
    data: {},
    body,
    entry: { schema: { type: 'object', properties: {} } },
    format: 'md',
    document: 'blog/a',
  });
  return { body: result.body ?? '', tokens: probeResult(probe).tokens };
};

describe('the body token in Markdown', () => {
  // These are about the token at the start: the mark of the end is taken out, and has tests of its own.
  const probedBody = (body: string) => {
    const probed = probedMarkdownBody(body);
    return Object.entries(probed.tokens).reduce(
      (text, [token, { end }]) => (end ? text.replace(` ${token}`, '') : text),
      probed.body,
    );
  };

  it.each([
    ['a paragraph', 'Some text.\n\nMore.', 'xcms1x Some text.\n\nMore.'],
    ['a heading', '## A heading\n\nText.', '## xcms1x A heading\n\nText.'],
    ['a six-hash heading', '###### Deep', '###### xcms1x Deep'],
    ['an ordered list', '1. first\n2. second', '1. xcms1x first\n2. second'],
    ['a paren ordered list', '1) first', '1) xcms1x first'],
    ['a quote', '> A quote\n\nText.', '> xcms1x A quote\n\nText.'],
    ['a quote without a space', '>Quote', '>xcms1x Quote'],
    ['a bullet list', '- item', '- xcms1x item'],
    ['a star bullet list', '* item', '* xcms1x item'],
    ['a plus bullet list', '+ item', '+ xcms1x item'],
    ['a task box', '- [ ] task', '- [ ] xcms1x task'],
    ['a checked task box', '* [x] task', '* [x] xcms1x task'],
    ['an uppercase task box', '+ [X] task', '+ [X] xcms1x task'],
    ['a nested quote list', '> - item', '> - xcms1x item'],
    ['a nested quote ordered list', '> 1. item', '> 1. xcms1x item'],
    ['a table cell', '| cell |', '| xcms1x cell |'],
  ])('puts the token after the markers of %s', (_label, body, expected) => {
    expect(probedBody(body)).toBe(expected);
  });

  it('keeps CRLF line endings and puts the token on a marker-only line', () => {
    expect(probedBody('Some text.\r\n\r\nMore.')).toBe(
      'xcms1x Some text.\r\n\r\nMore.',
    );
    expect(probedBody('## ')).toBe('## xcms1x');
  });

  it('skips blank lines and whitespace-only lines', () => {
    expect(probedBody('\n\nText.')).toBe('\n\nxcms1x Text.');
    expect(probedBody('   \n\t\nText.')).toBe('   \n\t\nxcms1x Text.');
  });

  it('skips a fenced code block', () => {
    expect(probedBody('```js\nconst a = 1;\n```\n\nText.')).toBe(
      '```js\nconst a = 1;\n```\n\nxcms1x Text.',
    );
  });

  it.each([
    ['tilde fence', '~~~\ncode\n~~~\nText.', '~~~\ncode\n~~~\nxcms1x Text.'],
    [
      'indented fence',
      '  ```\ncode\n  ```\nText.',
      '  ```\ncode\n  ```\nxcms1x Text.',
    ],
    [
      'a shorter closer does not close',
      '````\ncode\n```\nstill code\n````\nText.',
      '````\ncode\n```\nstill code\n````\nxcms1x Text.',
    ],
    [
      'a different fence character does not close',
      '```\ncode\n~~~\nstill\n```\nText.',
      '```\ncode\n~~~\nstill\n```\nxcms1x Text.',
    ],
  ])('skips a fenced block with %s', (_label, body, expected) => {
    expect(probedBody(body)).toBe(expected);
  });

  it('skips a table delimiter row', () => {
    expect(probedBody('| --- | --- |\n\nText.')).toBe(
      '| --- | --- |\n\nxcms1x Text.',
    );
  });

  it('does not skip a table line that is not a delimiter row', () => {
    expect(probedBody('| - x\nText.')).toBe('| - xcms1x x\nText.');
  });

  it('skips indented code', () => {
    expect(probedBody('    const code = 1;\n\nText.')).toBe(
      '    const code = 1;\n\nxcms1x Text.',
    );
    expect(probedBody('\tconst code = 1;\n\nText.')).toBe(
      '\tconst code = 1;\n\nxcms1x Text.',
    );
  });

  it('skips an MDX import and puts the token in the heading after it', () => {
    expect(probedBody("import Foo from './Foo'\n\n## Heading\n\nText.")).toBe(
      "import Foo from './Foo'\n\n## xcms1x Heading\n\nText.",
    );
    expect(probedBody('export const x = 1\n\nText.')).toBe(
      'export const x = 1\n\nxcms1x Text.',
    );
    expect(probedBody('important words\n\nText.')).toBe(
      'xcms1x important words\n\nText.',
    );
  });

  it('skips JSX and HTML lines', () => {
    expect(probedBody('<div>html</div>\n\nText.')).toBe(
      '<div>html</div>\n\nxcms1x Text.',
    );
    expect(probedBody('  <Foo />\n\nText.')).toBe('  <Foo />\n\nxcms1x Text.');
  });

  it('keeps frontmatter data out of the body token', () => {
    const probe = createProbe();
    const result = readEntry(probe, { title: 'In front' }, 'Body text.');
    expect(result.data).toEqual({ title: 'In front xcms1x' });
    expect(result.body).toBe('xcms2x Body text. xcms3x');
  });

  it.each([
    ['an empty body', ''],
    ['only blank lines', '\n  \n'],
    [
      'only skipped lines',
      "import X from './X'\nexport const a = 1\n<script />\n```\ncode\n```\n| --- |\n    code",
    ],
    ['an unclosed fence', '```\ncode'],
  ])('allocates no body token for %s', (_label, body) => {
    const probe = createProbe();
    const result = readEntry(probe, {}, body);
    expect(result.body).toBe(body);
    expect(probeResult(probe).tokens).toEqual({});
    expect(probeResult(probe).capped).toBe(false);
  });

  const tagsOf = (html: string) =>
    [...html.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((match) => match[1]);

  it.each([
    ['a paragraph', 'A paragraph.\n\nSecond.', /<p>xcms\d+x /],
    ['a heading', '## A heading\n\nText.', /<h2[^>]*>xcms\d+x /],
    ['an ordered list', '1. first\n2. second', /<li>xcms\d+x /],
    ['a quote', '> A quote\n\nText.', /<p>xcms\d+x /],
  ])(
    'renders %s with the same element tree as the live body and the token in its element',
    async (_label, body, tokenElement) => {
      const processor = await createMarkdownProcessor({
        syntaxHighlight: false,
      });
      const live = (await processor.render(body, { frontmatter: {} })).code;
      const probeHtml = (
        await processor.render(probedBody(body), { frontmatter: {} })
      ).code;
      expect(tagsOf(probeHtml)).toEqual(tagsOf(live));
      expect(probeHtml).toMatch(tokenElement);
    },
  );
});

describe('the mark of the end of a body', () => {
  /** The line that takes the mark, or nothing, and what it says follows. */
  const marked = (body: string) => {
    const probed = probedMarkdownBody(body);
    const end = Object.entries(probed.tokens).find(([, entry]) => entry.end);
    if (!end) return undefined;
    const [token, entry] = end;
    const line = probed.body.split(/\r?\n/).find((one) => one.includes(token));
    return [line?.replace(/xcms\w+?x ?/g, '').trim(), entry.end];
  };

  it.each([
    ['one line', 'Some text.', 'Some text.'],
    ['two paragraphs', 'One.\n\nTwo.', 'Two.'],
    ['a line that goes on', 'One\ntwo', 'two'],
    ['a heading', 'One.\n\n## Two', '## Two'],
    ['a list', 'One.\n\n- two\n- three', '- three'],
    ['a quote', 'One.\n\n> two', '> two'],
    ['a link reference', 'See [it][a].\n\n[a]: /url', 'See [it][a].'],
    ['its title below', 'Text.\n\n[a]: /url\n  "Title"', 'Text.'],
    ['its address below', 'Text.\n\n[a]:\n/url', 'Text.'],
    ['a heading with a line under it', 'Text.\n\nTitle\n---', 'Title'],
    ['a heading with a line under it in a quote', '> Title\n> ---', '> Title'],
    ['such a heading in a nested quote', '> > Title\n> > ===', '> > Title'],
    ['such a heading in a list', '- Title\n  ---', '- Title'],
    ['a second paragraph of a list item', '- a\n\n    more', 'more'],
    ['a nested item behind four spaces', '- a\n    - b', '- b'],
    ['a nested item behind a tab', '- a\n\t- b', '- b'],
    ['a task that looks like an item', '- [ ] - b', '- [ ] - b'],
    ['a comment', 'Text.\n\n<!-- note -->', 'Text.'],
    ['a long comment', 'Text.\n\n<!--\nnote\n-->', 'Text.'],
    ['a directive', ':::note\nHeld.\n:::', 'Held.'],
  ])('is last, after %s', (_label, body, line) => {
    expect(marked(body)).toStrictEqual([line, 'last']);
  });

  it.each([
    ['a fence', '```\ncode\n```'],
    ['indented code', '    code'],
    ['HTML', '<div>\nheld\n</div>'],
    ['HTML with blank lines', '<pre>\n\nraw\n\n</pre>'],
    ['a table', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['a table without edges', 'a | b\n--|--\n1 | 2'],
    ['a table row alone', '| 1 | 2 |'],
    ['a rule', '***'],
    ['display maths', '$$\nx\n$$'],
    ['an import', "import A from './a'"],
    ['an export over lines', 'export const a = {\n  b: 1,\n}'],
    ['a component', '<Box\n  a="1"\n/>'],
    ['an expression', '{/*\nnote\n*/}'],
    ['a footnote', '[^1]: Foot.'],
    ['a footnote over paragraphs', '[^1]: Foot\n\n    more\nand more'],
    ['a line under a footnote', '[^1]: Foot\nand more'],
    ['a closed heading', '## Two ##'],
    ['the first line of a notice', '> [!NOTE]'],
    ['an open tag', 'Some <span'],
    ['an open link', 'Some [link]('],
    ['an open expression', 'Some {a'],
    ['a line break', 'Broken\\\n    here'],
    ['a rule in a quote', '> ---'],
    ['a rule of stars in a quote', '> ***'],
    ['a rule in a nested quote', '> > ___'],
    ['a rule in a list', '- ---'],
    ['a rule of stars in a list', '1. ***'],
    ['a rule in a quote in a list', '- > ---'],
    ['code in a quote', '>     code'],
    ['a closed heading in a quote', '> ## Two ##'],
    ['the title of a definition in a quote', '> [a]: /url\n> "Title"'],
    ['a definition in a list', '- [a]: /url'],
    ['a comment in a list', '- <!-- note -->'],
    ['a table in a list', '- | a |\n  |---|\n  | 1 |'],
    ['an export with blank lines', 'export const a = {\n  b: 1,\n\n  c: 2,\n}'],
    [
      'an export with a comparison and a bracket in a string',
      'export const a = {\n  b: 1 > 0,\n\n  c: "}",\n}',
    ],
    ['a function with blank lines', 'export function f() {\n\n  return 1\n}'],
    ['a template string with blank lines', 'export const a = `b\n\nc`'],
    ['an import with blank lines', "import {\n  a,\n\n  b,\n} from './a'"],
    ['an expression with blank lines', '{\n\n  a\n\n}'],
    ['a comment of MDX with blank lines', '{/* a\n\n}\n\nb */}'],
    [
      'a component with blank lines',
      '<Box a={{\n  b: 1 > 0,\n\n  c: 2,\n}} />',
    ],
    ['a component with a blank line in its tag', '<Box\n  a="1"\n\n/>'],
  ])('is before %s, which shows more', (_label, after) => {
    expect(marked(`Text.\n\n${after}`)).toStrictEqual(['Text.', 'more']);
  });

  it.each([
    ['a rule further in', '- a\n    - > ---', '- a'],
    [
      'a fence in a nested list',
      '- a\n    - ```\n      code\n      ```',
      '- a',
    ],
    ['dashes after a line that goes on in a quote', '> a\nb\n---', 'b'],
    ['a rule in an item under a heading', 'a\n- ---', 'a'],
  ])('shows more after %s', (_label, body, line) => {
    expect(marked(body)).toStrictEqual([line, 'more']);
  });

  it('takes a row of dashes under a line of a list for a rule', () => {
    expect(marked('- one\ntwo\n---')).toStrictEqual(['two', 'more']);
  });

  it('leaves out the line that turns out to be the head of a table', () => {
    expect(marked('Text.\n\na | b\n--|--')).toStrictEqual(['Text.', 'more']);
  });

  it.each([
    ['a picture', '![A boat](/a.png)'],
    ['a link', '[The quay](/quay_(east))'],
    ['a link by name', '[The quay][q]\n\n[q]: /quay'],
    ['a name alone', '[quay]'],
    ['a picture that is a link', '[![A boat](/a.png)](/quay)'],
    ['several pictures', '![A](/a.png) ![B](/b.png)'],
    ['pictures on their own lines', '![A](/a.png)\n![B](/b.png)'],
    ['an address in angles', '<https://example.com/a>'],
    ['a bare address', 'https://example.com/a?b=1'],
    ['an address without its scheme', 'www.example.com'],
    ['a mail address', 'ana@example.com'],
    ['a link in a list', '- [The quay](/quay)'],
    ['a link in a quote', '> [The quay](/quay)'],
    ['a link as a heading', '## [The quay](/quay)'],
  ])('is before %s alone, which shows more', (_label, after) => {
    expect(marked(`Text.\n\n${after}`)).toStrictEqual(['Text.', 'more']);
  });

  it.each([
    ['a link with words', 'See [the quay](/quay).'],
    ['words with an address', 'https://example.com tonight'],
    ['two pictures and a word', '![A](/a.png) and ![B](/b.png)'],
  ])('is last in %s', (_label, body) => {
    expect(marked(body)).toStrictEqual([body, 'last']);
  });

  it('is read in little time from a line of many brackets that stay open', () => {
    const body = `Text.\n\n[see ${'![a](b)'.repeat(200)} and`;
    expect(marked(body)?.[1]).toBe('last');
  });

  it.each([
    ['a table', '| a |\n|---|\n| b |'],
    ['footnotes alone', '[^1]: Foot.'],
    ['a picture alone', '![A boat](/a.png)'],
  ])('is not made for %s', (_label, body) => {
    expect(marked(body)).toBeUndefined();
  });

  it('is a token of the body that is no place of it, after the line', () => {
    const { body, tokens } = probedMarkdownBody('One.\r\n\r\nTwo.');
    expect(body).toBe('xcms1x One.\r\n\r\nTwo. xcms2x');
    expect(tokens.xcms2x).toStrictEqual({
      document: 'blog/a',
      path: ['body'],
      kind: 'markdown',
      end: 'last',
    });
  });

  it.each([['md'], ['mdx']] as const)(
    'says that a %s body starts with a quote',
    (format) => {
      const probe = createProbe();
      replaceEntry(probe, {
        data: {},
        body: '> One.\n>\n> Two.',
        entry: undefined,
        format,
        document: 'blog/a',
        named: true,
      });
      expect(probeResult(probe).tokens.xcms1x?.quote).toBe(true);
      expect(probeResult(probe).tokens.xcms2x).not.toHaveProperty('quote');
    },
  );

  it('takes no place of a field under the cap', () => {
    const probe = createProbe();
    // Room for the two bodies and no more.
    probe.next = PROBE_TOKEN_CAP - 1;
    for (const document of ['blog/a', 'blog/b'])
      replaceEntry(probe, {
        data: {},
        body: 'Text.',
        entry: undefined,
        format: 'md',
        document,
      });
    expect(probeResult(probe).capped).toBe(false);
    expect(probe.endTokens).toBe(2);
  });

  it('is not made by a probe that records', () => {
    const probe = createProbe({ record: true });
    replaceEntry(probe, {
      data: {},
      body: 'Text.',
      entry: undefined,
      format: 'md',
      document: 'blog/a',
      named: true,
    });
    expect(probe.endTokens).toBe(0);
  });

  it.each([
    ['a list, a fence and a quote', '- one\n- two\n\n```\na\n```\n\n> three'],
    ['a table and a line break', '| a |\n|---|\n| b |\n\nBroken  \nline'],
    ['a heading with a line under it', 'Title\n===\n\n[a]: /url'],
    ['a rule in a quote', '> Quote\n>\n> ---'],
    ['a rule of stars in a quote', '> Quote\n>\n> ***'],
    ['a heading with a line under it in a quote', '> Title\n> ---'],
    ['a rule in a list', '- a\n- ---'],
    ['rules at every depth', '> - a\n>\n>   ---\n> - > ***\n\n1. ___'],
    ['nested items behind spaces and a tab', '- a\n    - b\n\t\t- c'],
  ])('leaves %s as the elements they are', async (_label, body) => {
    const processor = await createMarkdownProcessor({ syntaxHighlight: false });
    const tagsOf = async (markdown: string) =>
      [
        ...(
          await processor.render(markdown, { frontmatter: {} })
        ).code.matchAll(/<\/?[a-z][\w-]*/g),
      ].map(String);
    expect(await tagsOf(probedMarkdownBody(body).body)).toStrictEqual(
      await tagsOf(body),
    );
  });

  it('changes no element with any line that cannot take it, in quotes and lists at any depth', async () => {
    const processor = await createMarkdownProcessor({ syntaxHighlight: false });
    const render = async (markdown: string) =>
      (await processor.render(markdown, { frontmatter: {} })).code
        .replace(/ id="[^"]*"/g, '')
        .replace(/\s+/g, ' ');
    const lines = [
      '---',
      '***',
      '___',
      'Title\n---',
      'Title\n===',
      'Title\n-',
      '## Two ##',
      '```\ncode\n```',
      '    code',
      '| a |\n|---|\n| 1 |',
      'a | b\n--|--\n1 | 2',
      '<div>\nheld\n</div>',
      '<!--\nnote\n-->',
      '[r]: /url\n"Title"',
      '[r]:\n/url',
      '[^1]: Foot.',
      '![a](/a.png)',
      '[t](/u)',
      '[!NOTE]\nHeld.',
      'Broken\\\n    here',
      '$$\nx\n$$',
      '[link](\n/url)',
    ];
    const inside = (first: string, rest: string) => (body: string) =>
      body
        .split('\n')
        .map((line, i) => (i ? rest : first) + line)
        .join('\n');
    const quote = inside('> ', '> ');
    const item = inside('- ', '  ');
    const nested = [
      quote,
      item,
      inside('1. ', '   '),
      inside('- [ ] ', '  '),
      inside('- a\n    - ', '      '),
      inside('- a\n\t- ', '\t  '),
      inside('- a\n\n  ', '  '),
      inside('> a\n>\n> ', '> '),
    ];
    const containers = [
      (body: string) => body,
      ...nested,
      ...nested.flatMap((outer) =>
        [quote, item].map((held) => (body: string) => outer(held(body))),
      ),
    ];
    const changed: string[] = [];
    for (const wrap of containers)
      for (const line of lines) {
        const body = `Text.\n\n${wrap(line)}`;
        const probed = probedMarkdownBody(body).body;
        const [live, marks] = [await render(body), await render(probed)];
        if (
          live !==
          marks.replace(/ ?xcms\w+?x ?/g, (token) =>
            token.startsWith(' ') && token.endsWith(' ') ? ' ' : '',
          )
        )
          changed.push(body);
      }
    expect(changed).toStrictEqual([]);
  }, 60_000);
});

describe('the token cap', () => {
  it('stops at the cap and marks the probe capped', () => {
    const properties: Record<string, unknown> = {};
    const input: Record<string, unknown> = {};
    for (let i = 0; i < PROBE_TOKEN_CAP + 1; i++) {
      properties[`f${i}`] = { type: 'string' };
      input[`f${i}`] = `value ${i}`;
    }
    const probe = createProbe();
    const result = replaceEntry(probe, {
      data: input,
      body: undefined,
      entry: { schema: { type: 'object', properties } },
      format: 'json',
      document: 'a/b',
    });
    const answer = probeResult(probe);
    expect(answer.capped).toBe(true);
    expect(Object.keys(answer.tokens)).toHaveLength(PROBE_TOKEN_CAP);
    // The field past the cap is left unchanged.
    expect(
      (result.data as Record<string, unknown>)[`f${PROBE_TOKEN_CAP}`],
    ).toBe(`value ${PROBE_TOKEN_CAP}`);
  });

  it('leaves every kind, the markdown body and the image untouched past the cap', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP + 1;
    const result = readEntry(
      probe,
      {
        title: 'Hello',
        md: 'Some text',
        cover: IMAGE,
        price: 10,
      },
      'Body text.',
    );
    expect(result.data).toEqual({
      title: 'Hello',
      md: 'Some text',
      cover: IMAGE,
      price: 10,
    });
    expect(isProbeMetadata((result.data as { cover: unknown }).cover)).toBe(
      false,
    );
    expect(result.body).toBe('Body text.');
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: true });
  });

  it.each([
    [0, 'xcms1x'],
    [PROBE_TOKEN_CAP, `xcms${(PROBE_TOKEN_CAP + 1).toString(36)}x`],
  ])(
    'numbers its markers after %i, and counts the cap from there',
    (after, first) => {
      const probe = createProbe({ after });
      expect(readEntry(probe, { title: 'First' }, undefined).data).toEqual({
        title: `First ${first}`,
      });
      probe.next = after + PROBE_TOKEN_CAP;
      readEntry(probe, { title: 'Last' }, undefined);
      expect(probeResult(probe).capped).toBe(false);
      readEntry(probe, { title: 'Past' }, undefined);
      expect(probeResult(probe).capped).toBe(true);
    },
  );

  /** A probe whose cap is already full. */
  const full = (shown?: (document: string) => boolean) => {
    const probe = createProbe(shown ? { shown } : {});
    probe.next = PROBE_TOKEN_CAP + 1;
    return probe;
  };
  const read = (
    probe: ReturnType<typeof createProbe>,
    document: string,
    named?: boolean,
    fields = 1,
  ) => {
    const keys = Array.from({ length: fields }, (_, i) => `f${i}`);
    return replaceEntry(probe, {
      data: Object.fromEntries(keys.map((key) => [key, 'Text'])),
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: Object.fromEntries(
            keys.map((key) => [key, { type: 'string' }]),
          ),
        },
      },
      format: 'json',
      document,
      ...(named === undefined ? {} : { named }),
    });
  };
  const marked = (probe: ReturnType<typeof createProbe>) =>
    Object.values(probeResult(probe).tokens).map((token) => token.document);

  it('marks, past the cap, the entry the address shows and the ones read by name, and no other', () => {
    const probe = full((document) => document === 'blog/shown');
    read(probe, 'blog/other');
    read(probe, 'blog/shown');
    read(probe, 'blog/named', true);
    read(probe, 'blog/unnamed', false);
    expect(marked(probe)).toStrictEqual(['blog/shown', 'blog/named']);
    expect(probeResult(probe).capped).toBe(true);
    expect([...probe.short]).toStrictEqual(['blog/other', 'blog/unnamed']);
  });

  it('marks the body of such an entry past the cap too', () => {
    const probe = full();
    const result = replaceEntry(probe, {
      data: {},
      body: 'Text',
      entry: undefined,
      format: 'md',
      document: 'blog/a',
      named: true,
    });
    const id = (n: number) => `xcms${(PROBE_TOKEN_CAP + n).toString(36)}x`;
    expect(result.body).toBe(`${id(1)} Text ${id(2)}`);
    expect(probeResult(probe).capped).toBe(false);
  });

  it('has a limit of its own for them', () => {
    const probe = full();
    read(probe, 'blog/a', true, PROBE_OWN_TOKEN_CAP);
    expect(probeResult(probe).capped).toBe(false);
    read(probe, 'blog/b', true);
    expect(probeResult(probe).capped).toBe(true);
    expect(marked(probe)).toHaveLength(PROBE_OWN_TOKEN_CAP);
    expect([...probe.short]).toStrictEqual(['blog/b']);
  });

  it('counts none of the limit of its own before the cap', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP;
    read(probe, 'blog/a', true, 3);
    expect(marked(probe)).toHaveLength(3);
    expect(probe.ownTokens).toBe(2);
  });

  it('does not count the tokens of data files', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP + 1;
    probe.dataTokens = 1;
    const token = `xcms${(PROBE_TOKEN_CAP + 1).toString(36)}x`;
    expect(readEntry(probe, { title: 'Last' }, undefined).data).toEqual({
      title: `Last ${token}`,
    });
    expect(probeResult(probe).capped).toBe(false);
    readEntry(probe, { title: 'Past' }, undefined);
    expect(probeResult(probe).capped).toBe(true);
  });

  it('still allocates the last token at the cap and marks only the next one', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP;
    const first = readEntry(probe, { title: 'Last' }, undefined);
    expect(first.data).toEqual({
      title: `Last xcms${PROBE_TOKEN_CAP.toString(36)}x`,
    });
    expect(probeResult(probe).capped).toBe(false);
    const past = readEntry(probe, { title: 'Past' }, undefined);
    expect(past.data).toEqual({ title: 'Past' });
    expect(probeResult(probe).capped).toBe(true);
  });

  it('marks the entries of a 1,000-entry collection until the cap, and none after it', () => {
    const fields = ['title', 'description', 'author', 'tags', 'date', 'note'];
    const properties = Object.fromEntries(
      fields.map((field) => [field, { type: 'string' }]),
    );
    const probe = createProbe();
    for (let i = 1; i <= 1000; i++) {
      const data = Object.fromEntries(
        fields.map((field) => [field, `${field} ${i}`]),
      );
      replaceEntry(probe, {
        data,
        body: undefined,
        entry: { schema: { type: 'object', properties } },
        format: 'json',
        document: `blog/post-${i}`,
      });
    }
    const answer = probeResult(probe);
    // 6 fields a post: 833 posts take 4,998 tokens, and the next post's first two fill the cap.
    expect(answer.capped).toBe(true);
    expect(Object.keys(answer.tokens)).toHaveLength(PROBE_TOKEN_CAP);
    const documents = Object.values(answer.tokens).map(
      (token) => token.document,
    );
    expect(new Set(documents).size).toBe(834);
    expect(documents.filter((key) => key === 'blog/post-834')).toHaveLength(2);
    expect(documents).not.toContain('blog/post-835');
  });
});

describe('the documents that fields name', () => {
  const read = (
    probe: ReturnType<typeof createProbe>,
    value: unknown,
    options: {
      format?: 'md' | 'json';
      named?: boolean;
      document?: string;
    } = {},
  ) =>
    replaceEntry(probe, {
      data: value,
      body: undefined,
      entry: {
        schema: {
          type: 'object',
          properties: {
            author: { type: 'string', cms: 'reference', collection: 'authors' },
            related: {
              type: 'array',
              items: { type: 'string', cms: 'reference', collection: 'blog' },
            },
          },
        },
      },
      format: options.format ?? 'json',
      document: options.document ?? 'blog/a',
      ...(options.named && { named: true }),
    });

  it('names each with its key, from an id and from the object the schema makes of it', () => {
    const probe = createProbe();
    const value = {
      author: { collection: 'authors', id: 'ana' },
      related: ['b', { collection: 'blog', id: 'c' }],
    };
    expect(read(probe, value).data).toEqual(value);
    expect(probeResult(probe).references).toEqual([
      { document: 'blog/a', path: ['author'], target: 'authors/ana' },
      { document: 'blog/a', path: ['related', 0], target: 'blog/b' },
      { document: 'blog/a', path: ['related', 1], target: 'blog/c' },
    ]);
  });

  it('starts the path of a frontmatter field with data', () => {
    const probe = createProbe();
    read(probe, { author: 'ana' }, { format: 'md' });
    expect(probeResult(probe).references).toEqual([
      { document: 'blog/a', path: ['data', 'author'], target: 'authors/ana' },
    ]);
  });

  it.each([
    ['an empty id', ''],
    ['no value', undefined],
    ['no id', {}],
    ['a number', 4],
  ])('names none for %s, and leaves the list out', (_, author) => {
    const probe = createProbe();
    read(probe, { author });
    expect(probeResult(probe)).not.toHaveProperty('references');
  });

  it('names, past the cap, only those of an entry that the page reads by name', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP + 1;
    probe.capped = true;
    read(probe, { author: 'ana' }, { document: 'blog/other' });
    read(probe, { author: 'ana' }, { document: 'blog/named', named: true });
    expect(
      probeResult(probe).references?.map(({ document }) => document),
    ).toEqual(['blog/named']);
  });
});

describe('the list items with an id', () => {
  const read = (
    probe: ReturnType<typeof createProbe>,
    value: unknown,
    options: { document?: string; named?: boolean } = {},
  ) => {
    const sizes = {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, note: { type: 'string' } },
      },
    };
    const rooms = {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, sizes },
      },
    };
    return replaceEntry(probe, {
      data: value,
      body: undefined,
      entry: { schema: { type: 'object', properties: { rooms } } },
      format: 'json',
      document: options.document ?? 'blog/a',
      ...(options.named && { named: true }),
    });
  };

  it('are named with their path, the outer ones first', () => {
    const probe = createProbe();
    read(probe, {
      rooms: [
        { id: 'north', sizes: [{ note: 'x' }, { id: 7 }] },
        { id: '', sizes: [] },
        'text',
        null,
        { id: true },
        Object.create({ id: 'inherited' }),
      ],
    });
    expect(probeResult(probe).items).toEqual([
      { document: 'blog/a', path: ['rooms', 0], id: 'north' },
      { document: 'blog/a', path: ['rooms', 0, 'sizes', 1], id: '7' },
    ]);
  });

  it('are left out of the answer when there is none', () => {
    const probe = createProbe();
    read(probe, { rooms: [{ sizes: [] }] });
    expect(probeResult(probe)).not.toHaveProperty('items');
  });

  it('are, past the cap, only those of an entry that the page reads by name', () => {
    const probe = createProbe();
    probe.next = PROBE_TOKEN_CAP + 1;
    probe.capped = true;
    read(probe, { rooms: [{ id: 'a' }] }, { document: 'blog/other' });
    read(
      probe,
      { rooms: [{ id: 'a' }] },
      { document: 'blog/named', named: true },
    );
    expect(probeResult(probe).items?.map(({ document }) => document)).toEqual([
      'blog/named',
    ]);
  });
});

describe('excluded fields', () => {
  it('gives no token to an excluded field of an entry, and names it as skipped', () => {
    const probe = createProbe({
      exclude: { 'blog/a': [['data', 'title'], ['body']] },
    });
    const out = readEntry(probe, data(), 'Words');
    expect(out.data).toMatchObject({ title: 'Hello' });
    expect(out.body).toBe('Words');
    const result = probeResult(probe);
    expect(result.skipped).toEqual({
      'blog/a': [['data', 'title'], ['body']],
    });
    expect(
      Object.values(result.tokens).map((entry) => entry.path),
    ).toContainEqual(['data', 'note']);
  });

  it('excludes one item of a data file, and no field of another document', () => {
    const probe = createProbe({
      exclude: {
        'data:src/config/social.json': [['main', 1, 'icon']],
        'data:src/config/other.json': [['main', 0, 'icon']],
      },
    });
    const value = { main: [{ icon: 'FaA' }, { icon: 'FaB' }] };
    expect(
      replaceData(probe, {
        document: 'data:src/config/social.json',
        built: value,
        shown: value,
      }),
    ).toEqual({ main: [{ icon: 'FaA xcms1x' }, { icon: 'FaB' }] });
    expect(probeResult(probe).skipped).toEqual({
      'data:src/config/social.json': [['main', 1, 'icon']],
    });
    expect(probe.dataTokens).toBe(1);
  });
});

describe('excluded places', () => {
  it.each([
    ['walks/a', ['symbol'], '["walks",["symbol"]]'],
    [
      'walks/2026/a',
      ['data', 'stops', 3, 'symbol'],
      '["walks",["data","stops",null,"symbol"]]',
    ],
    ['walks/a', ['grid', 0, 1], '["walks",["grid",null,null]]'],
    ['walks/a', ['codes', '0'], '["walks",["codes","0"]]'],
    [
      'data:src/data/guide.json',
      ['stops', 0],
      '["data:src/data/guide.json",["stops",null]]',
    ],
  ])('places %s %j as %s', (document, path, place) => {
    expect(placeOf(document, path)).toBe(place);
  });

  it('gives no token to any item of a list at an excluded place, and names each as skipped', () => {
    const probe = createProbe({
      excludedPlaces: new Set([
        placeOf('data:src/config/social.json', ['main', 5, 'icon']),
      ]),
    });
    const value = {
      main: [{ icon: 'FaA' }, { icon: 'FaB' }],
      more: [{ icon: 'FaC' }],
    };
    expect(
      replaceData(probe, {
        document: 'data:src/config/social.json',
        built: value,
        shown: value,
      }),
    ).toEqual({
      main: [{ icon: 'FaA' }, { icon: 'FaB' }],
      more: [{ icon: 'FaC xcms1x' }],
    });
    expect(probeResult(probe).skipped).toEqual({
      'data:src/config/social.json': [
        ['main', 0, 'icon'],
        ['main', 1, 'icon'],
      ],
    });
    expect(probe.dataTokens).toBe(1);
  });
});

describe('picture paths of data files', () => {
  const DOCUMENT = 'data:src/data/place.json';
  const PLACE = {
    name: 'Walled garden',
    emblem: '/leaf.svg',
    size: '40px',
    gate: { seal: 'seals/gate.PNG' },
  };
  const fields = [
    { document: DOCUMENT, path: ['emblem'], value: '/leaf.svg' },
    { document: DOCUMENT, path: ['gate', 'seal'], value: 'seals/gate.PNG' },
  ];
  const marked = (setup: Parameters<typeof createProbe>[0]) => {
    const probe = createProbe(setup);
    replaceData(probe, { document: DOCUMENT, built: PLACE, shown: PLACE });
    return probeResult(probe);
  };

  it('names each with its value, and gives it no token', () => {
    const result = marked({});
    expect(result.pictures).toStrictEqual({ fields });
    expect(Object.values(result.tokens).map(({ path }) => path)).toEqual([
      ['name'],
    ]);
  });

  it.each([
    ['a probe without data tokens', { json: false }],
    ['an excluded field', { exclude: { [DOCUMENT]: [['emblem']] } }],
    ['a field build code reads', { buildTimeFields: { [DOCUMENT]: ['*'] } }],
  ])('names them for %s too', (_label, setup) => {
    expect(marked(setup).pictures).toStrictEqual({ fields });
  });

  it('gives the base when the site is not at the root', () => {
    expect(marked({ base: '/docs' }).pictures).toStrictEqual({
      base: '/docs',
      fields,
    });
    expect(marked({ base: '/' }).pictures).toStrictEqual({ fields });
  });

  it.each([
    [2000, 1],
    [2001, 0],
  ])('names a value of %i characters %i times', (length, times) => {
    const probe = createProbe();
    const value = 'data:image/png;base64,'.padEnd(length, 'A');
    const file = { emblem: value };
    replaceData(probe, { document: DOCUMENT, built: file, shown: file });
    expect(probeResult(probe).pictures?.fields ?? []).toHaveLength(times);
    expect(probeResult(probe).skipped).toEqual({ [DOCUMENT]: [['emblem']] });
  });

  it('names the value of the draft', () => {
    const probe = createProbe();
    replaceData(probe, {
      document: DOCUMENT,
      built: PLACE,
      shown: { ...PLACE, emblem: '/fern.svg' },
    });
    expect(probeResult(probe).pictures?.fields[0]?.value).toBe('/fern.svg');
  });

  it('says nothing for a probe that only records, or a file without pictures', () => {
    expect(marked({ record: true })).not.toHaveProperty('pictures');
    const probe = createProbe({ base: '/docs' });
    const plain = { name: 'Walled garden' };
    replaceData(probe, { document: DOCUMENT, built: plain, shown: plain });
    expect(probeResult(probe)).not.toHaveProperty('pictures');
  });
});
