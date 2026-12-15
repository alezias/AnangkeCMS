import { PROBE_NUMBER_BASE, probeToken } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import {
  createProbe,
  isProbeMetadata,
  PROBE_TOKEN_CAP,
  probeResult,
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
      title: 'xcms1x Hello',
      note: 'xcms2x A note',
    });
  });

  it('appends the token as a fragment to a URL string, and prefixes a plain string', () => {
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
      label: 'xcms3x Plain',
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

  it('prefixes a markdown field with a token paragraph', () => {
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
    expect((result.data as { md: string }).md).toBe(
      'xcms1x\n\nSome **markdown**',
    );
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

  it('replaces an integer number with its id as digits, and leaves a fraction', () => {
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
    expect(result.data).toEqual({
      price: PROBE_NUMBER_BASE + 1,
      ratio: 3.14,
    });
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
    expect(out.title).toBe('xcms1x Hello');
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
      name: 'xcms1x Page',
      blocks: [
        { title: 'xcms2x A', count: PROBE_NUMBER_BASE + 3, extra: 'keep' },
        { title: 'xcms4x B', count: PROBE_NUMBER_BASE + 5 },
      ],
    });
    expect(probeResult(probe).tokens).toMatchObject({
      xcms1x: { document: 'landing/home', path: ['name'] },
      xcms2x: { document: 'landing/home', path: ['blocks', 0, 'title'] },
      xcms3x: { document: 'landing/home', path: ['blocks', 0, 'count'] },
      xcms4x: { document: 'landing/home', path: ['blocks', 1, 'title'] },
      xcms5x: { document: 'landing/home', path: ['blocks', 1, 'count'] },
    });
  });

  it('prefixes the body with a token paragraph, and leaves a document without a body alone', () => {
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
    expect(result.data).toEqual({ title: 'xcms1x Hello' });
    expect(result.body).toBe('xcms2x\n\nFirst paragraph.\n\nSecond.');
    expect(probeResult(probe).tokens.xcms2x).toEqual({
      document: 'blog/a',
      path: ['body'],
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
});
