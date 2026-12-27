// @ts-nocheck
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { jsonCodec } from './json.ts';
import { CodecError } from './types.ts';

// Copies of three of the sample site's JSON files (config, testimonials, a landing page).
const FIXTURES = fileURLToPath(
  new URL('../../test/fixtures/json/', import.meta.url),
);
const FIXTURE_NAMES = ['config.json', 'testimonials.json', 'home-v2.json'];

async function fixture(name: string): Promise<string> {
  return readFile(join(FIXTURES, name), 'utf8');
}

// The CodecError that `run` throws. Fails the test if it returns, or throws anything else.
function codecErrorOf(run: () => unknown): CodecError {
  try {
    run();
  } catch (error) {
    if (error instanceof CodecError) return error;
    throw error;
  }
  throw new Error('expected the call to throw');
}

describe('jsonCodec.parse', () => {
  it('reads a document into plain values', () => {
    expect(jsonCodec.parse('{"a":[1,"x",null,true,{"b":-0.5e2}]}')).toEqual({
      a: [1, 'x', null, true, { b: -50 }],
    });
  });

  it('keeps __proto__ as an own key and leaves Object.prototype alone', () => {
    const value = jsonCodec.parse(
      '{"__proto__": {"polluted": true}}',
    ) as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(value, '__proto__')?.value).toEqual({
      polluted: true,
    });
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it.each(FIXTURE_NAMES)('reads the sample file %s', async (name) => {
    const value = jsonCodec.parse(await fixture(name));
    expect(value).toEqual(JSON.parse(await fixture(name)));
  });

  it.each([
    [
      'a trailing comma',
      '{\n  "a": 1,\n}',
      'Invalid JSON at line 3, column 1: PropertyNameExpected',
      3,
      1,
    ],
    [
      'a comment',
      '{\n  // note\n  "a": 1\n}',
      'Invalid JSON at line 2, column 3: InvalidCommentToken',
      2,
      3,
    ],
    [
      'single quotes',
      "{'a': 1}",
      'Invalid JSON at line 1, column 2: InvalidSymbol',
      1,
      2,
    ],
    ['empty text', '', 'Invalid JSON at line 1, column 1: ValueExpected', 1, 1],
    [
      'a missing comma',
      '[1 2]',
      'Invalid JSON at line 1, column 4: CommaExpected',
      1,
      4,
    ],
    [
      'a missing comma on a later line',
      '{\n  "a": 1\n  "b": 2\n}',
      'Invalid JSON at line 3, column 3: CommaExpected',
      3,
      3,
    ],
  ])(
    'refuses %s with a CodecError that names the position',
    (_label, text, message, line, column) => {
      const error = codecErrorOf(() => jsonCodec.parse(text));
      expect({
        message: error.message,
        format: error.format,
        line: error.line,
        column: error.column,
      }).toEqual({
        message,
        format: 'json',
        line,
        column,
      });
    },
  );
});

// Cases the mutation run found untested: unchanged bytes, root shape changes, undefined values, the
// indent unit and line ending of a file, and the error for a value that is not JSON.
describe('jsonCodec.write: mutation survivors', () => {
  it('keeps the bytes of an unchanged value, such as 1.50 or an escape, when a sibling changes', () => {
    expect(jsonCodec.write('{"a": 1.50, "b": 2}\n', { a: 1.5, b: 3 })).toBe(
      '{"a": 1.50, "b": 3}\n',
    );
    expect(
      jsonCodec.write('{"a": "\\u0041", "b": 2}\n', { a: 'A', b: 3 }),
    ).toBe('{"a": "\\u0041", "b": 3}\n');
  });

  it('keeps the leading whitespace of an unchanged root scalar', () => {
    expect(jsonCodec.write('  42\n', 42)).toBe('  42\n');
  });

  it('replaces a root object with an array as a whole document, LF', () => {
    expect(jsonCodec.write('{"a": 1}\n', [1])).toBe('[\n  1\n]\n');
  });

  it('replaces a root object with an array as a whole document, CRLF and no final newline', () => {
    expect(jsonCodec.write('{\r\n    "a": 1\r\n}', [1])).toBe(
      '[\r\n    1\r\n]',
    );
  });

  it('removes a key whose value is undefined, and does not add an absent one', () => {
    expect(jsonCodec.write('{"a": 1, "b": 2}\n', { a: 1, b: undefined })).toBe(
      '{"a": 1}\n',
    );
    expect(jsonCodec.write('{"a": 1}\n', { a: 1, c: undefined })).toBe(
      '{"a": 1}\n',
    );
  });

  it('uses LF for the lines it adds to a file that has no line ending', () => {
    expect(jsonCodec.write('{}', { a: 1, b: 2 })).toBe(
      '{\n  "a": 1,\n  "b": 2\n}',
    );
  });

  it('writes a replaced root of a one-line file with LF lines', () => {
    expect(jsonCodec.write('{"a": 1}', [1])).toBe('[\n  1\n]');
  });

  it('writes a replaced root of a mixed-ending file with the first line break', () => {
    expect(jsonCodec.write('{\n  "a": 1,\r\n  "b": 2\r\n}\n', [1])).toBe(
      '[\n  1\n]\n',
    );
  });

  it('takes the line ending of the first line break for the lines it adds', () => {
    expect(
      jsonCodec.write('{\n  "a": 1,\r\n  "b": 2\r\n}\n', { a: 1, b: 2, c: 3 }),
    ).toBe('{\n  "a": 1,\r\n  "b": 2,\n  "c": 3\r\n}\n');
  });

  it('indents with tabs when the first whitespace in the file is not the indent', () => {
    expect(
      jsonCodec.write('{"x": 1,\n\t"a": 1\n}\n', { x: 1, a: 1, b: 2 }),
    ).toBe('{"x": 1,\n\t"a": 1,\n\t"b": 2\n}\n');
  });

  it('keeps a space-then-tab indent unit as it is, without turning it into tabs', () => {
    expect(jsonCodec.write('{\n \t"a": 1\n}\n', { a: 1, b: 2 })).toBe(
      '{\n \t"a": 1,\n \t"b": 2\n}\n',
    );
  });

  it('refuses a root value that cannot be JSON, with the json format', () => {
    const error = codecErrorOf(() => jsonCodec.write('{"a": 1}\n', () => 1));
    expect(error.message).toBe('Value cannot be written as JSON');
    expect(error.format).toBe('json');
  });
});

describe('jsonCodec.write', () => {
  it.each(FIXTURE_NAMES)(
    'returns the original text when the value is unchanged (%s)',
    async (name) => {
      const text = await fixture(name);
      expect(jsonCodec.write(text, jsonCodec.parse(text))).toBe(text);
    },
  );

  it('returns the original text when only the key order differs', () => {
    const text = '{\n  "a": 1,\n  "b": 2\n}\n';
    expect(
      jsonCodec.write(
        text,
        Object.fromEntries([
          ['b', 2],
          ['a', 1],
        ]),
      ),
    ).toBe(text);
  });

  it('keeps the place of a changed key that the new value holds last, as one removed and typed again is', () => {
    const text = '{\n  "title": "A",\n  "b": 2\n}\n';
    const value = Object.fromEntries([
      ['b', 2],
      ['title', 'B'],
    ]);
    expect(jsonCodec.write(text, value)).toBe(
      '{\n  "title": "B",\n  "b": 2\n}\n',
    );
  });

  it('returns the original text for an unchanged root scalar', () => {
    expect(jsonCodec.write('5\n', 5)).toBe('5\n');
  });

  it('changes one scalar and leaves every other byte of config.json', async () => {
    const text = await fixture('config.json');
    const value = jsonCodec.parse(text) as { site: { title: string } };
    value.site.title = 'Renamed';
    expect(jsonCodec.write(text, value)).toBe(
      text.replace('"Bigspring Light Astro"', '"Renamed"'),
    );
  });

  it('replaces a scalar that changes type', async () => {
    const text = await fixture('config.json');
    const value = jsonCodec.parse(text) as {
      settings: { pagination: unknown };
    };
    value.settings.pagination = 'four';
    expect(jsonCodec.write(text, value)).toBe(
      text.replace('"pagination": 4', '"pagination": "four"'),
    );
  });

  it('adds a key last in an object of testimonials.json', async () => {
    const text = await fixture('testimonials.json');
    const value = jsonCodec.parse(text) as Record<string, unknown>[];
    value[0] = { ...value[0], featured: true };
    expect(jsonCodec.write(text, value)).toBe(
      text.replace(
        '"avatar": "../assets/authors/ana-torres.png"\n',
        '"avatar": "../assets/authors/ana-torres.png",\n    "featured": true\n',
      ),
    );
  });

  it('removes the last key of an object in config.json', async () => {
    const text = await fixture('config.json');
    const value = jsonCodec.parse(text) as { params: Record<string, unknown> };
    delete value.params.copyright;
    expect(jsonCodec.write(text, value)).toBe(
      text.replace(
        ',\n    "copyright": "Designed and Developed By [Themefisher](https://themefisher.com/)"',
        '',
      ),
    );
  });

  it('removes items from the tail of an array', () => {
    expect(jsonCodec.write('[\n  1,\n  2,\n  3\n]\n', [1, 2])).toBe(
      '[\n  1,\n  2\n]\n',
    );
  });

  it('writes each item of a reordered array by index', () => {
    expect(jsonCodec.write('[\n  1,\n  2,\n  3\n]\n', [3, 2, 1])).toBe(
      '[\n  3,\n  2,\n  1\n]\n',
    );
  });

  it('round-trips a reordered array of testimonials.json', async () => {
    const text = await fixture('testimonials.json');
    const reversed = (jsonCodec.parse(text) as unknown[]).toReversed();
    expect(jsonCodec.parse(jsonCodec.write(text, reversed))).toEqual(reversed);
  });

  it('appends items when an array grows', () => {
    expect(jsonCodec.write('[\n  1\n]\n', [1, 2, { n: 1 }])).toBe(
      '[\n  1,\n  2,\n  {\n    "n": 1\n  }\n]\n',
    );
  });

  it('replaces a nested node whose type changes', () => {
    expect(
      jsonCodec.write('{\n  "a": {\n    "b": 1\n  }\n}\n', { a: [1] }),
    ).toBe('{\n  "a": [\n    1\n  ]\n}\n');
  });

  it('writes a new key into an empty object', () => {
    expect(jsonCodec.write('{}\n', { a: 1 })).toBe('{\n  "a": 1\n}\n');
  });

  it('keeps __proto__ as a key when it is set or added', () => {
    expect(
      jsonCodec.write(
        '{\n  "__proto__": 1\n}\n',
        Object.fromEntries([['__proto__', 2]]),
      ),
    ).toBe('{\n  "__proto__": 2\n}\n');
    const added = jsonCodec.write(
      '{\n  "a": 1\n}\n',
      Object.fromEntries([
        ['a', 1],
        ['__proto__', 'x'],
      ]),
    );
    expect(added).toBe('{\n  "a": 1,\n  "__proto__": "x"\n}\n');
    expect(Object.getPrototypeOf(jsonCodec.parse(added))).toBe(
      Object.prototype,
    );
  });

  it('keeps tabs when the file indents with tabs', () => {
    expect(jsonCodec.write('{\n\t"a": 1\n}\n', { a: 1, b: [1] })).toBe(
      '{\n\t"a": 1,\n\t"b": [\n\t\t1\n\t]\n}\n',
    );
  });

  it('keeps 4 spaces when the file indents with 4 spaces', () => {
    expect(jsonCodec.write('{\n    "a": 1\n}\n', { a: 1, b: [1] })).toBe(
      '{\n    "a": 1,\n    "b": [\n        1\n    ]\n}\n',
    );
  });

  it('keeps CRLF line endings', () => {
    expect(jsonCodec.write('{\r\n  "a": 1\r\n}\r\n', { a: 1, b: 2 })).toBe(
      '{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n',
    );
  });

  it('keeps a missing final newline', () => {
    expect(jsonCodec.write('{\n  "a": 1\n}', { a: 1, b: 2 })).toBe(
      '{\n  "a": 1,\n  "b": 2\n}',
    );
  });

  it('writes a new file with 2 spaces and a final newline', () => {
    expect(jsonCodec.write('', { a: [1] })).toBe(
      '{\n  "a": [\n    1\n  ]\n}\n',
    );
  });

  it('treats whitespace-only text as a new file', () => {
    expect(jsonCodec.write('  \n', { a: 1 })).toBe('{\n  "a": 1\n}\n');
  });

  it('replaces the whole document when the root changes type', () => {
    expect(jsonCodec.write('{\n  "a": 1\n}\n', [1, 2])).toBe(
      '[\n  1,\n  2\n]\n',
    );
  });

  it('keeps CRLF and a missing final newline on a root replacement', () => {
    expect(jsonCodec.write('{\r\n  "a": 1\r\n}\r\n', [1, 2])).toBe(
      '[\r\n  1,\r\n  2\r\n]\r\n',
    );
    expect(jsonCodec.write('[1]', 5)).toBe('5');
  });

  it('refuses a value that cannot be JSON', () => {
    const notJson = 'Value cannot be written as JSON';
    expect(codecErrorOf(() => jsonCodec.write('{}\n', undefined)).message).toBe(
      notJson,
    );
    expect(
      codecErrorOf(() => jsonCodec.write('[1]\n', [1, undefined])).message,
    ).toBe(notJson);
  });

  it('refuses a function, symbol or bigint at any depth with a CodecError, not a TypeError', () => {
    const original = '{\n  "k": 1\n}\n';
    const notJson = 'Value cannot be written as JSON';
    const refused = [
      { k: () => 1 },
      { k: 1, x: { a: () => 1 } },
      { k: 1, x: [() => 1] },
      { k: 1, x: [1, () => 1] },
      { k: 1, x: { a: 1, b: () => 1 } },
      { k: 1, x: Symbol('s') },
      { k: 1, x: 1n },
    ];
    for (const value of refused) {
      const error = codecErrorOf(() => jsonCodec.write(original, value));
      expect({ message: error.message, format: error.format }).toEqual({
        message: notJson,
        format: 'json',
      });
    }
  });

  it('replaces a root with a new one under the first line break, not the CRLF at the end', () => {
    expect(jsonCodec.write('{\n\t"k": 1\n}\r\n', [])).toBe('[]\n');
    expect(jsonCodec.write('{\n\t"k": 1\n}\r\n', [null, 'x'])).toBe(
      '[\n\tnull,\n\t"x"\n]\n',
    );
  });

  it('accepts a null nested in a value, and writes it', () => {
    expect(jsonCodec.write('{\n  "k": 1\n}\n', { k: 1, x: null })).toBe(
      '{\n  "k": 1,\n  "x": null\n}\n',
    );
  });

  it('still drops a nested undefined as an absent key', () => {
    expect(
      jsonCodec.write('{\n  "k": 1\n}\n', { k: 1, x: { a: undefined } }),
    ).toBe('{\n  "k": 1,\n  "x": {}\n}\n');
  });

  it('refuses an original that is not JSON, with its position', () => {
    const error = codecErrorOf(() => jsonCodec.write('{ // x\n}', {}));
    expect({
      message: error.message,
      line: error.line,
      column: error.column,
    }).toEqual({
      message: 'Invalid JSON at line 1, column 3: InvalidCommentToken',
      line: 1,
      column: 3,
    });
  });
});

// The data documents of the sample site (copied to test/fixtures/data-config, as Stryker's sandbox leaves the sample out) open as typed forms. A form that changes nothing writes the same value, and
// the codec then keeps every byte of the file; an edit of one value changes that value's line only.
describe('jsonCodec.write: the sample site data documents', () => {
  const CONFIG = fileURLToPath(
    new URL('../../test/fixtures/data-config/', import.meta.url),
  );
  const read = (name) => readFile(join(CONFIG, name), 'utf8');

  it.each(['config.json', 'menu.json', 'social.json', 'theme.json'])(
    'writes %s byte for byte when its value is unchanged',
    async (name) => {
      const text = await read(name);
      expect(jsonCodec.write(text, jsonCodec.parse(text))).toBe(text);
    },
  );

  it('changes one line when one nested menu item changes', async () => {
    const text = await read('menu.json');
    const value = jsonCodec.parse(text);
    value.footer[0].menu[1].text = 'Start here';
    const written = jsonCodec.write(text, value);
    expect(written).toBe(text.replace('"Quick Start"', '"Start here"'));
  });

  it('adds an item to a menu, and removes it again, with no other change', async () => {
    const text = await read('menu.json');
    const value = jsonCodec.parse(text);
    value.main.push({ name: '', url: '' });
    const added = jsonCodec.write(text, value);
    expect(jsonCodec.parse(added).main).toHaveLength(7);
    expect(
      added.replace(/,\n {4}\{\n {6}"name": "",\n {6}"url": ""\n {4}\}/, ''),
    ).toBe(text);
    value.main.pop();
    expect(jsonCodec.write(added, value)).toBe(text);
  });
});

describe('jsonCodec: a key the value does not name', () => {
  it('keeps the key and its value when another key of the file is written', () => {
    const text = '{\n  "name": "Ana",\n  "legacy": { "since": 2019 }\n}\n';
    const value = {
      ...(jsonCodec.parse(text) as Record<string, unknown>),
      name: 'Anna',
    };
    const written = jsonCodec.write(text, value);
    expect(written).toBe(
      '{\n  "name": "Anna",\n  "legacy": { "since": 2019 }\n}\n',
    );
    expect(jsonCodec.parse(written)).toStrictEqual({
      name: 'Anna',
      legacy: { since: 2019 },
    });
  });
});

// Removing array items and keys in many layouts, and adding them. An array diff goes by index, so every
// shrink removes the tail.
describe('jsonCodec.write: removing and adding', () => {
  // What goes after an opening bracket, between two items and before a closing bracket.
  const LAYOUTS = [
    ['compact', '', ',', ''],
    ['one line', '', ', ', ''],
    ['one line, padded', ' ', ', ', ' '],
    ['one line, spaces before commas', ' ', ' , ', '  '],
    ['one item per line', '\n', ',\n', '\n'],
    ['indented', '\n  ', ',\n  ', '\n'],
    ['all items on a line of their own', '\n  ', ', ', '\n'],
    ['leading commas', '\n  ', '\n  , ', '\n'],
    ['brackets beside items', '', ',\n ', ''],
    ['blank lines', '\n\n  ', ',\n\n  ', '\n\n'],
    ['tabs', '\n\t\t', ',\n\t\t', '\n\t'],
    ['CRLF', '\r\n  ', ',\r\n  ', '\r\n'],
    ['CRLF, one line inside', '\r\n\t', ', ', '\r\n'],
  ];

  function render(value, layout) {
    const [, open, separator, close] = layout;
    const wrap = (start, parts, end) =>
      parts.length === 0
        ? start + end
        : start + open + parts.join(separator) + close + end;
    if (Array.isArray(value))
      return wrap(
        '[',
        value.map((item) => render(item, layout)),
        ']',
      );
    if (typeof value === 'object' && value !== null)
      return wrap(
        '{',
        Object.entries(value).map(
          ([key, item]) => `${JSON.stringify(key)}: ${render(item, layout)}`,
        ),
        '}',
      );
    return JSON.stringify(value);
  }

  // Every order-keeping subset of `items`, itself included.
  const subsets = (items) =>
    items.reduce(
      (all, item) => all.concat(all.map((kept) => [...kept, item])),
      [[]],
    );

  // Every value that differs from `value` by items removed from one array, at any depth.
  function removals(value) {
    if (Array.isArray(value))
      return [
        ...subsets(value).filter((kept) => kept.length < value.length),
        ...value.flatMap((item, index) =>
          removals(item).map((next) => value.with(index, next)),
        ),
      ];
    if (typeof value === 'object' && value !== null)
      return [
        ...subsets(Object.entries(value))
          .filter((kept) => kept.length < Object.keys(value).length)
          .map((kept) => Object.fromEntries(kept)),
        ...Object.entries(value).flatMap(([key, item]) =>
          removals(item).map((next) => ({ ...value, [key]: next })),
        ),
      ];
    return [];
  }

  const DOCUMENTS = () => [
    ['a list', ['a', 'b],"}', '\\"q\\', 4]],
    ['a list under a key', { tags: ['a', 'b', 'c'], z: ']' }],
    ['a list of objects', { main: [{ name: 'A' }, { name: '},' }, {}] }],
    ['nested lists', [[1, 2], [3, 4, 5], []]],
    ['lists in entries', [{ id: 'a', t: [true, null] }, { id: 'b' }]],
  ];

  it.each(LAYOUTS)('writes every removal (%s)', (...layout) => {
    for (const [name, value] of DOCUMENTS()) {
      for (const eol of ['', '\n']) {
        const original = render(value, layout) + eol;
        for (const next of removals(value)) {
          const written = jsonCodec.write(original, next);
          const context = `${name}: ${JSON.stringify(next)}`;
          expect(jsonCodec.parse(written), context).toStrictEqual(next);
          expect(written, context).toBe(render(next, layout) + eol);
        }
      }
    }
  });

  // Every value that differs from `value` by one member added to a list or object of two or more,
  // at any depth: the separator is then read from the file.
  function additions(value) {
    if (typeof value !== 'object' || value === null) return [];
    const own = Object.keys(value).length < 2 ? [] : [0];
    if (Array.isArray(value))
      return [
        ...own.map(() => [...value, 'new']),
        ...value.flatMap((item, index) =>
          additions(item).map((next) => value.with(index, next)),
        ),
      ];
    return [
      ...own.map(() => ({ ...value, added: 'new' })),
      ...Object.entries(value).flatMap(([key, item]) =>
        additions(item).map((next) => ({ ...value, [key]: next })),
      ),
    ];
  }

  it.each(LAYOUTS)('writes every addition (%s)', (...layout) => {
    for (const [name, value] of DOCUMENTS()) {
      for (const eol of ['', '\n']) {
        const original = render(value, layout) + eol;
        for (const next of additions(value)) {
          const context = `${name}: ${JSON.stringify(next)}`;
          expect(jsonCodec.write(original, next), context).toBe(
            render(next, layout) + eol,
          );
        }
      }
    }
  });

  // [original, new value, written text]: what a single member, an empty container and a new list or
  // object get.
  it.each([
    ['{"a": 1}', { a: 1, b: 2 }, '{"a": 1, "b": 2}'],
    ['{"a":1}', { a: 1, b: [1, 2] }, '{"a":1,"b":[1,2]}'],
    ['[1]', [1, 2], '[1, 2]'],
    ['{"a":[1]}', { a: [1, 2] }, '{"a":[1,2]}'],
    [
      '{ "a": 1 }',
      { a: 1, b: { c: [], d: {} } },
      '{ "a": 1, "b": { "c": [], "d": {} } }',
    ],
    ['[{"a": 1}]', [{ a: 1 }, { b: 2, c: 3 }], '[{"a": 1}, {"b": 2, "c": 3}]'],
    ['{"a" : 1}', { a: 1, b: null }, '{"a" : 1, "b" : null}'],
    ['{"a": 1}', { b: 2 }, '{"b": 2}'],
    ['{\n  "a": 1\n}', { b: 2 }, '{\n  "b": 2\n}'],
    ['{"t": []}', { t: ['a'] }, '{"t": ["a"]}'],
    ['{\n  "t": []\n}', { t: ['a'] }, '{\n  "t": [\n    "a"\n  ]\n}'],
    ['{\n\t"o": {\n\t}\n}', { o: { k: 1 } }, '{\n\t"o": {\n\t\t"k": 1\n\t}\n}'],
    [
      '{\n  "a": {"x": [1]},\n  "b": 2\n}',
      { a: { x: [1] } },
      '{\n  "a": {"x": [1]}\n}',
    ],
    [
      '{\n  "a": {"x": 1},\n  "b": 2\n}',
      { a: { x: 1 }, b: 2, c: 3 },
      '{\n  "a": {"x": 1},\n  "b": 2,\n  "c": 3\n}',
    ],
    [
      '[\n  {"id": "a"}\n]',
      [{ id: 'a' }, { id: 'b' }],
      '[\n  {"id": "a"},\n  {\n    "id": "b"\n  }\n]',
    ],
    ['[{\n  "x": 1\n}]', [{ x: 1 }, 2], '[{\n  "x": 1\n},\n2]'],
    ['{"a": [1, 2], "b": 1}', { a: { c: 1 }, b: 1 }, '{"a": {"c": 1}, "b": 1}'],
    ['{\n  "a": [1]\n}', { a: { c: 1 } }, '{\n  "a": {"c": 1}\n}'],
    ['{"a": 1, "b": 2}', { a: [3], b: 2 }, '{"a": [3], "b": 2}'],
    // Strings that start with a colon do not make a file minified.
    [
      '{"sel": ":root", "b": [1]}',
      { sel: ':root', b: [1, 2] },
      '{"sel": ":root", "b": [1, 2]}',
    ],
    ['["a", ":b"]', ['a', ':b', 'c'], '["a", ":b", "c"]'],
  ])(
    'writes %j as asked, on one line where it was',
    (original, value, expected) => {
      expect(jsonCodec.write(original, value)).toBe(expected);
    },
  );

  it.each([
    [
      '{\n  "tags": ["a", "b", "c"]\n}\n',
      { tags: ['a', 'b'] },
      '{\n  "tags": ["a", "b"]\n}\n',
    ],
    [
      '{\n  "tags": ["a", "b", "c"]\n}\n',
      { tags: ['b', 'c'] },
      '{\n  "tags": ["b", "c"]\n}\n',
    ],
    [
      '{\n  "main": [{ "name": "A" }, { "name": "B" }]\n}\n',
      { main: [{ name: 'A' }] },
      '{\n  "main": [{ "name": "A" }]\n}\n',
    ],
    ['[{"id":"a"},{"id":"b"}]', [{ id: 'b' }], '[{"id":"b"}]'],
    ['[1, 2]', [1], '[1]'],
    ['{"a": 1.50, "t": [ 1 ]}', { a: 1.5, t: [] }, '{"a": 1.50, "t": []}'],
  ])('keeps the lines of %j', (original, value, expected) => {
    expect(jsonCodec.write(original, value)).toBe(expected);
  });

  // First, middle, last and only item of a list and of an object, inside one-line parents.
  it.each(['first', 'middle', 'last', 'only'])(
    'removes the %s item or key inside one-line arrays and objects',
    (place) => {
      const all = place === 'only' ? ['a'] : ['a', 'b', 'c'];
      const at = { first: 0, middle: 1, last: 2, only: 0 }[place];
      const kept = all.toSpliced(at, 1);
      const list = (items) => items;
      const object = (items) =>
        Object.fromEntries(items.map((key) => [key, key]));
      for (const shape of [list, object]) {
        const wrap = (items) => ({ o: { in: [[shape(items)], 'z'] }, z: 1 });
        const written = jsonCodec.write(JSON.stringify(wrap(all)), wrap(kept));
        expect(jsonCodec.parse(written)).toStrictEqual(wrap(kept));
      }
    },
  );

  it('refuses a byte-order mark, as JSON.parse does', () => {
    const run = () => jsonCodec.write('\uFEFF[1, 2]', [1]);
    expect(codecErrorOf(run).message).toBe(
      'Invalid JSON at line 1, column 1: InvalidSymbol',
    );
  });
});

describe('jsonCodec.write: the read-back check', () => {
  it.each([
    [
      'an edit that goes to the first of two keys',
      '{"a": 1, "a": 2}',
      { a: 3 },
    ],
    [
      'an edit that jsonc-parser refuses',
      '{"a": 1, "a": {"b": 1}}',
      { a: { b: 2 } },
    ],
    [
      'a removal where the first key is no array',
      '{"a": 1, "a": [1, 2]}',
      { a: [1] },
    ],
    [
      'a removal where the first key is missing the array',
      '{"a": {}, "a": {"t": [1, 2]}}',
      { a: { t: [1] } },
    ],
    [
      'a removal where the first key is an empty array',
      '{"a": [], "a": [1]}',
      { a: [] },
    ],
  ])('refuses %s', (_label, original, value) => {
    const error = codecErrorOf(() => jsonCodec.write(original, value));
    expect({ message: error.message, format: error.format }).toEqual({
      message:
        'Value cannot be written as JSON: the edited file does not read back as given',
      format: 'json',
    });
  });

  it('accepts what JSON writes differently: -0, NaN and __proto__', () => {
    expect(jsonCodec.write('[-0, 1]', [-0, 2])).toBe('[-0, 2]');
    expect(jsonCodec.write('[0, 1]', [-0, 2])).toBe('[0, 2]');
    expect(jsonCodec.write('[1]', [Number.NaN])).toBe('[null]');
    expect(
      jsonCodec.write(
        '{"__proto__": [1, 2]}',
        Object.fromEntries([['__proto__', [1]]]),
      ),
    ).toBe('{"__proto__": [1]}');
  });
});
