import { describe, expect, it } from 'vitest';
import { parseEnvelope } from './envelope.ts';

const message = (body: unknown) => {
  const result = parseEnvelope(body);
  return result.ok ? undefined : result.message;
};
const entry = {
  url: '/__preview-media/0123456789abcdef.png',
  width: 10,
  height: 20,
  format: 'png',
};

describe('parseEnvelope', () => {
  it('accepts documents alone, and documents with media', () => {
    expect(parseEnvelope({ documents: {} })).toEqual({
      ok: true,
      documents: {},
      media: {},
    });
    expect(
      parseEnvelope({ documents: { 'a/b': null }, media: { 'x.png': entry } }),
    ).toEqual({
      ok: true,
      documents: { 'a/b': null },
      media: { 'x.png': entry },
    });
  });

  it('accepts a probe flag and a base, and leaves them out when absent', () => {
    expect(
      parseEnvelope({ documents: {}, probe: true, base: '/docs/' }),
    ).toEqual({
      ok: true,
      documents: {},
      media: {},
      probe: true,
      base: '/docs/',
    });
    expect(parseEnvelope({ documents: {} })).toEqual({
      ok: true,
      documents: {},
      media: {},
    });
  });

  it.each([
    ['true', true],
    ['an empty object', {}],
    ['no JSON tokens', { json: false }],
    ['exclusions', { exclude: { 'a/b': [['title'], ['tags', 0]] } }],
    [
      'a document key named __proto__',
      { exclude: JSON.parse('{"__proto__":[["x"]]}') },
    ],
  ])('carries probe options through: %s', (_name, probe) => {
    const result = parseEnvelope({ documents: {}, probe });
    expect(result).toEqual({ ok: true, documents: {}, media: {}, probe });
  });

  it('keeps an excluded __proto__ document as an own key', () => {
    const result = parseEnvelope(
      JSON.parse('{"documents":{},"probe":{"exclude":{"__proto__":[["x"]]}}}'),
    );
    const probe = result.ok ? result.probe : undefined;
    expect(
      typeof probe === 'object' ? Object.keys(probe.exclude ?? {}) : [],
    ).toEqual(['__proto__']);
  });

  it.each([
    ['false', false],
    ['a string', 'yes'],
    ['null', null],
    ['a list', []],
    ['json true', { json: true }],
    ['exclude as a list', { exclude: [] }],
    ['exclude null', { exclude: null }],
    ['a document that is not a list', { exclude: { 'a/b': 'title' } }],
    ['a path that is not a list', { exclude: { 'a/b': ['title'] } }],
    ['a path part that is not a key', { exclude: { 'a/b': [[null]] } }],
    ['an unknown option', { json: false, other: 1 }],
  ])('refuses a probe that is %s', (_name, probe) => {
    expect(message({ documents: {}, probe })).toBe(
      '"probe" must be true or probe options',
    );
  });

  it('carries the kept names through', () => {
    expect(parseEnvelope({ documents: {}, kept: ['post'] })).toEqual({
      ok: true,
      documents: {},
      media: {},
      kept: ['post'],
    });
  });

  it.each([
    ['a string', 'post'],
    ['an object', {}],
    ['null', null],
    ['a list with a number', ['post', 1]],
    ['a list with null', [null]],
  ])('refuses kept names that are %s', (_name, kept) => {
    expect(message({ documents: {}, kept })).toBe(
      '"kept" must be a list of strings',
    );
  });

  it('carries the document of the address book through', () => {
    const booked = { route: '/[slug]', document: 'blog/a', rule: 'props' };
    expect(parseEnvelope({ documents: {}, booked })).toStrictEqual({
      ok: true,
      documents: {},
      media: {},
      booked,
    });
  });

  it.each([
    ['a string', 'blog/a'],
    ['null', null],
    ['without a route', { document: 'blog/a', rule: 'props' }],
    ['without a document', { route: '/', rule: 'props' }],
    ['with a rule there is none of', { route: '/', document: 'a', rule: 'x' }],
  ])('refuses a document of the address book that is %s', (_name, booked) => {
    expect(message({ documents: {}, booked })).toBe(
      '"booked" must be a route, a document and its rule',
    );
  });

  it('names the part that failed', () => {
    expect(message('text')).toMatch(/JSON object/);
    expect(message([])).toMatch(/JSON object/);
    expect(message({})).toMatch(/"documents" must be an object/);
    expect(message({ documents: [] })).toMatch(/"documents" must be an object/);
    expect(message({ documents: null })).toMatch(
      /"documents" must be an object/,
    );
    expect(message({ documents: {}, media: [] })).toMatch(
      /"media" must be an object/,
    );
    expect(message({ documents: {}, media: { 'x.png': 'no' } })).toMatch(
      /"media" entry "x.png" must be an object/,
    );
  });

  it.each([
    ['url is not a string', { url: 5 }, /"url" must be a string/],
    ['url is empty', { url: '' }, /"url" must be a string/],
    ['width is zero', { width: 0 }, /"width" must be a positive integer/],
    [
      'width is fractional',
      { width: 1.5 },
      /"width" must be a positive integer/,
    ],
    [
      'height is negative',
      { height: -2 },
      /"height" must be a positive integer/,
    ],
    ['format is unknown', { format: 'bmp' }, /"format" must be one of/],
    ['format is missing', { format: undefined }, /"format" must be one of/],
  ])('a media entry whose %s is refused', (_name, change, pattern) => {
    expect(
      message({ documents: {}, media: { 'x.png': { ...entry, ...change } } }),
    ).toMatch(pattern);
  });
});

describe('parseEnvelope: media refs that are names of Object.prototype', () => {
  it('keeps __proto__ as an ordinary key and does not change the prototype of the map', () => {
    const body = JSON.parse(
      `{"documents": {}, "media": {"__proto__": ${JSON.stringify(entry)}, "constructor": ${JSON.stringify(entry)}}}`,
    );
    const result = parseEnvelope(body);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.media).sort()).toEqual([
      '__proto__',
      'constructor',
    ]);
    expect(Object.getPrototypeOf(result.media)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).url).toBeUndefined();
    expect((result.media as Record<string, unknown>).url).toBeUndefined();
  });
});

describe('parseEnvelope: "files"', () => {
  it('keeps the texts by document, a hostile key too, and drops the rest', () => {
    const files = JSON.parse('{"__proto__":"a/b.md","notes/a":1}');
    const parsed = parseEnvelope({ documents: {}, files });
    expect(parsed).toStrictEqual({
      ok: true,
      documents: {},
      media: {},
      files: JSON.parse('{"__proto__":"a/b.md"}'),
    });
  });

  it('refuses files that are no object', () => {
    expect(parseEnvelope({ documents: {}, files: [] })).toStrictEqual({
      ok: false,
      message: '"files" must be an object',
    });
  });
});

describe('parseEnvelope: "only"', () => {
  it('keeps the field paths by document, a hostile key too', () => {
    const only = JSON.parse('{"__proto__":[["a",0]],"notes/a":[]}');
    const parsed = parseEnvelope({ documents: {}, shows: true, only });
    expect(parsed).toStrictEqual({
      ok: true,
      documents: {},
      media: {},
      shows: true,
      only,
    });
    expect(Object.keys((parsed as { only: object }).only)).toStrictEqual([
      '__proto__',
      'notes/a',
    ]);
  });

  it.each([true, [], { 'notes/a': ['title'] }, { 'notes/a': [[null]] }])(
    'refuses %j',
    (only) => {
      expect(parseEnvelope({ documents: {}, only })).toStrictEqual({
        ok: false,
        message: '"only" must list field paths by document',
      });
    },
  );
});

describe('parseEnvelope: "shows"', () => {
  it('takes true', () => {
    expect(parseEnvelope({ documents: {}, shows: true })).toStrictEqual({
      ok: true,
      documents: {},
      media: {},
      shows: true,
    });
  });

  it.each([false, 'markers', 1])('refuses %j', (shows) => {
    expect(parseEnvelope({ documents: {}, shows })).toStrictEqual({
      ok: false,
      message: '"shows" must be true',
    });
  });
});
